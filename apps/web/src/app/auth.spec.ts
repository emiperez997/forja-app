import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { App } from './app';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth-interceptor';

describe('ingreso y registro', () => {
  let http: HttpTestingController;
  let root: HTMLElement;
  let settle: () => Promise<void>;

  beforeEach(() => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function open(url: string) {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter(routes),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(App);
    root = fixture.nativeElement;
    settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await TestBed.inject(Router).navigateByUrl(url);
    await settle();
  }

  async function fill(email: string, password: string) {
    for (const [type, value] of Object.entries({ email, password })) {
      const input = root.querySelector<HTMLInputElement>(`input[type=${type}]`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('blur'));
    }
    await settle();
  }

  const submit = () => root.querySelector<HTMLButtonElement>('button[type=submit]')!;

  async function failWith(status: number) {
    submit().click();
    const req = http.expectOne((r) => r.method === 'POST');
    if (status === 0) req.error(new ProgressEvent('error'));
    else req.flush({}, { status, statusText: 'Error' });
    await settle();
  }

  it.each([
    ['ana@test.com', '1234567', 'Mínimo 8 caracteres'],
    // 37 caracteres, pero 74 bytes
    ['ana@test.com', 'ñ'.repeat(37), 'demasiado larga'],
    // cuatro caracteres, aunque en JS midan ocho
    ['ana@test.com', '😀'.repeat(4), 'Mínimo 8 caracteres'],
    ['ana@casa', '12345678', 'Ingresá un email válido'],
  ])('el registro no acepta %s / %s', async (email, password, message) => {
    await open('/register');
    await fill(email, password);
    expect(root.textContent).toContain(message);
    expect(submit().disabled).toBe(true);
  });

  it('una dirección que no existe lleva al inicio, y sin sesión al ingreso', async () => {
    await open('/no-existe/nada');
    expect(TestBed.inject(Router).url).toBe('/login');
    expect(root.querySelector('input[type=password]')).not.toBeNull();
  });

  it('una dirección que no existe lleva al inicio si hay sesión', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'x.e30.x', setItem() {}, removeItem() {} });
    await open('/no-existe');
    expect(TestBed.inject(Router).url).toBe('/');
    expect(root.querySelector('app-tree')).not.toBeNull();
  });

  it('el registro acepta 8 caracteres', async () => {
    await open('/register');
    await fill('ana@test.com', '12345678');
    expect(submit().disabled).toBe(false);
  });

  it('un error no pasa del ingreso al registro ni al revés', async () => {
    await open('/login');
    await fill('ana@test.com', '12345678');
    await failWith(401);
    root.querySelector<HTMLElement>('a[href="/register"]')!.click();
    await settle();
    expect(root.textContent).toContain('Crear cuenta');
    expect(root.textContent).not.toContain('Email o contraseña incorrectos');

    await fill('ana@test.com', '12345678');
    await failWith(409);
    root.querySelector<HTMLElement>('a[href="/login"]')!.click();
    await settle();
    expect(root.textContent).toContain('Ingresar');
    expect(root.textContent).not.toContain('ya está registrado');
  });

  it('para ingresar alcanza con una contraseña vieja más corta', async () => {
    await open('/login');
    await fill('ana@casa', '123456');
    expect(submit().disabled).toBe(false);
    await fill('ana@casa', '');
    expect(root.textContent).toContain('Ingresá tu contraseña');
  });

  it.each([
    ['/register', 409, 'Ese email ya está registrado'],
    ['/register', 429, 'Demasiados intentos'],
    ['/login', 429, 'Demasiados intentos'],
    ['/login', 401, 'Email o contraseña incorrectos'],
    ['/login', 0, 'No hay conexión'],
    ['/login', 500, 'Ocurrió un error'],
  ] as const)('en %s un %s se explica', async (url, status, message) => {
    await open(url);
    await fill('ana@test.com', '12345678');
    await failWith(status);
    expect(root.textContent).toContain(message);
    expect(submit().disabled).toBe(false); // se puede volver a probar
  });
});
