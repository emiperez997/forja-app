import { Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, tap, throwError } from 'rxjs';
import { environment } from '../../environments/environment';
import { NodesService } from './nodes.service';
import { SelectionService } from './selection.service';
import { AutosaveService } from './autosave.service';
import { ConfirmService } from './confirm.service';
import { ContextMenuService } from './context-menu.service';
import { ModalService } from './modal.service';

const TOKEN_KEY = 'forja_token';

const AUTH_ERRORS: Partial<Record<number, string>> = {
  0: 'No hay conexión con el servidor.',
  400: 'Revisá el email y la contraseña: el servidor no los aceptó.',
  401: 'Email o contraseña incorrectos',
  409: 'Ese email ya está registrado',
  429: 'Demasiados intentos. Esperá unos minutos y volvé a probar.',
};

/** El id de usuario viene en el JWT. Solo se usa para saber de quién es un borrador. */
function userIdOf(token: string): string {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).sub ?? token;
  } catch {
    return token;
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  token = signal<string | null>(localStorage.getItem(TOKEN_KEY));
  loading = signal(false);
  /** Está esperando que se guarde lo último para poder salir. */
  loggingOut = signal(false);
  errorMessage = signal<string | null>(null);

  constructor(
    private http: HttpClient,
    private router: Router,
    private nodesService: NodesService,
    private selectionService: SelectionService,
    private autosave: AutosaveService,
    private confirmService: ConfirmService,
    private modalService: ModalService,
    private contextMenu: ContextMenuService,
  ) {
    const token = this.token();
    if (token) this.autosave.startSession(userIdOf(token));
  }

  /** Para que un error no quede a la vista al pasar del ingreso al registro. */
  clearError() {
    this.errorMessage.set(null);
  }

  login(email: string, password: string) {
    this.loading.set(true);
    this.errorMessage.set(null);

    return this.http
      .post<{ accessToken: string }>(`${environment.apiUrl}/api/auth/login`, { email, password })
      .pipe(
        tap((res) => {
          this.setToken(res.accessToken);
          this.loading.set(false);
          this.router.navigate(['/']);
        }),
        catchError((err) => {
          this.loading.set(false);
          this.errorMessage.set(AUTH_ERRORS[err.status] ?? 'Ocurrió un error, intentá de nuevo');
          return throwError(() => err);
        }),
      );
  }

  register(email: string, password: string, name?: string) {
    this.loading.set(true);
    this.errorMessage.set(null);

    return this.http
      .post<{ accessToken: string }>(`${environment.apiUrl}/api/auth/register`, {
        email,
        password,
        name,
      })
      .pipe(
        tap((res) => {
          this.setToken(res.accessToken);
          this.loading.set(false);
          this.router.navigate(['/']);
        }),
        catchError((err) => {
          this.loading.set(false);
          this.errorMessage.set(AUTH_ERRORS[err.status] ?? 'Ocurrió un error, intentá de nuevo');
          return throwError(() => err);
        }),
      );
  }

  private setToken(token: string) {
    localStorage.setItem(TOKEN_KEY, token);
    this.token.set(token);
    this.autosave.startSession(userIdOf(token));
  }

  /** Primero guarda lo pendiente, que necesita el token, y después cierra la sesión. */
  async logout() {
    if (this.loggingOut()) return;
    const token = this.token();
    this.loggingOut.set(true);
    const saved = await this.autosave.saveAll();
    this.loggingOut.set(false);
    if (this.token() !== token) return; // mientras tanto ya se cerró

    if (saved) {
      this.endSession();
      return;
    }
    this.confirmService.open({
      title: 'Hay cambios sin guardar',
      message: 'No pudimos guardar lo último que escribiste. Si salís ahora, se pierde.',
      confirmLabel: 'Salir igual',
      danger: true,
      onConfirm: () => {
        // solo vale para la sesión en la que se preguntó
        if (this.token() === token) this.endSession();
      },
    });
  }

  /**
   * El servidor rechazó `token`. Lo que faltaba guardar queda en memoria y se
   * guarda si la misma cuenta vuelve a ingresar en esta pestaña.
   */
  expireSession(token: string) {
    if (this.token() !== token) return; // respuesta tardía de una sesión anterior
    this.autosave.suspend();
    this.errorMessage.set(
      this.autosave.hasUnsaved()
        ? 'Tu sesión venció. Quedaron cambios sin guardar: volvé a ingresar con la misma cuenta, sin cerrar esta pestaña, y los guardamos.'
        : 'Tu sesión venció. Volvé a ingresar.',
    );
    this.clearSession();
  }

  private endSession() {
    this.autosave.endSession();
    this.errorMessage.set(null);
    this.clearSession();
  }

  private clearSession() {
    localStorage.removeItem(TOKEN_KEY);
    this.token.set(null);
    this.nodesService.clear();
    this.selectionService.clear();
    this.confirmService.close();
    this.modalService.close();
    this.contextMenu.close();
    this.router.navigate(['/login']);
  }

  isLoggedIn() {
    return !!this.token();
  }
}
