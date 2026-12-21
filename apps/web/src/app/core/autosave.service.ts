import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { timeout } from 'rxjs';
import { NodesService } from './nodes.service';
import { NodeItem } from './models/node.model';
import { NoticeService } from './notice.service';
import { storable } from './storable';

const DEBOUNCE_MS = 800;
const REQUEST_TIMEOUT_MS = 60_000;
const UNTITLED = 'Sin título';

/** Lo que se autoguarda. Solo están los campos que cambiaron. */
export type NodeChanges = Partial<Pick<NodeItem, 'title' | 'content'>>;

/** Cambios que el servidor todavía no confirmó. */
interface Draft {
  owner: string;
  changes: NodeChanges;
  state: 'pending' | 'saving' | 'error';
  error?: string;
  /** El servidor respondió que ya no existe: reintentar no sirve. */
  gone?: boolean;
  /** El contenido que el servidor rechazó por tamaño, para no insistir con el mismo. */
  oversized?: unknown;
}

function isOversized({ changes, oversized }: Draft): boolean {
  return 'content' in changes && !!oversized && changes.content === oversized;
}

/** Los cambios de `changes` que no son los de `sent`. */
function changesSince(changes: NodeChanges, sent: NodeChanges): NodeChanges {
  const left: NodeChanges = {};
  if ('title' in changes && changes.title !== sent.title) left.title = changes.title;
  if ('content' in changes && changes.content !== sent.content) left.content = changes.content;
  return left;
}

export type SaveStatus = Draft['state'] | 'saved' | 'idle';

/**
 * Autoguardado del título y el contenido de las notas (y del nombre de las carpetas).
 *
 * - Cada cambio queda atado al id de su nota, sin importar cuál esté abierta.
 * - Título y contenido son campos independientes del mismo borrador: se manda solo
 *   lo que cambió, y confirmar uno no descarta un cambio posterior del otro.
 * - Por nota hay un solo pedido en vuelo: el siguiente sale cuando termina el
 *   anterior, así uno viejo nunca pisa a uno más nuevo.
 * - Un borrador vive en memoria hasta que el servidor lo confirma. Si la sesión
 *   vence queda en pausa, y se guarda cuando vuelve a entrar la misma persona.
 */
@Injectable({ providedIn: 'root' })
export class AutosaveService {
  private nodesService = inject(NodesService);
  private notices = inject(NoticeService);

  private drafts = signal<ReadonlyMap<string, Draft>>(new Map());
  private lastSavedId = signal<string | null>(null);
  private owner = signal<string | null>(null);
  private active = false;

  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Pedidos en vuelo: id de la nota y dueño del cambio. */
  private inFlight = new Map<string, string>();
  /** Notas que se están rescatando en una nueva: id de la original y dueño. */
  private creating = new Map<string, string>();
  private settledCallbacks: (() => void)[] = [];

  /** Lo que esta cuenta no pudo guardar. */
  failures = computed(() =>
    [...this.drafts()]
      .filter(([, draft]) => draft.owner === this.owner() && draft.state === 'error')
      .map(([id, draft]) => ({
        id,
        title: draft.changes.title ?? this.nodesService.byId(id)?.title,
        error: draft.error!,
        gone: !!draft.gone,
        hasContent: 'content' in draft.changes,
      })),
  );

  statusOf(id: string): SaveStatus {
    return this.drafts().get(id)?.state ?? (this.lastSavedId() === id ? 'saved' : 'idle');
  }

  /** Lo último que se escribió en la nota, esté guardado o no. */
  contentOf(node: { id: string; content: unknown }): unknown {
    const changes = this.drafts().get(node.id)?.changes;
    return changes && 'content' in changes ? changes.content : node.content;
  }

  /** El último título que se le puso, esté guardado o no. */
  titleOf(node: { id: string; title: string }): string {
    return this.drafts().get(node.id)?.changes.title ?? node.title;
  }

  /** Si la cuenta actual tiene algo sin guardar. */
  hasUnsaved(): boolean {
    return [...this.drafts().values()].some((draft) => draft.owner === this.owner());
  }

  /** Si se perdería algo al cerrar la pestaña, sea de la cuenta que sea. */
  hasAnyUnsaved(): boolean {
    return this.drafts().size > 0;
  }

  edit(id: string, changes: NodeChanges) {
    const owner = this.owner();
    if (!owner) return;
    const previous = this.drafts().get(id);
    this.setDraft(id, {
      owner,
      changes: { ...previous?.changes, ...changes },
      state: 'pending',
      oversized: previous?.oversized,
    });
    this.cancelTimer(id);
    if (this.active) {
      this.timers.set(
        id,
        setTimeout(() => this.save(id), DEBOUNCE_MS),
      );
    }
  }

  /** Un título vacío no se podría ver ni clickear en el árbol: queda "Sin título". */
  editTitle(node: { id: string; title: string }, value: string) {
    const title = storable(value).trim() || UNTITLED;
    if (title !== this.titleOf(node)) this.edit(node.id, { title });
  }

  rename(node: { id: string; title: string }, title: string) {
    this.editTitle(node, title);
    this.flush(node.id);
  }

  /** Guarda ya lo que esté esperando el debounce. */
  flush(id?: string) {
    const pending = id ? [id] : [...this.timers.keys()];
    pending.filter((key) => this.timers.has(key)).forEach((key) => this.save(key));
  }

  /** Vuelve a intentar los guardados que fallaron. */
  retry() {
    this.failures()
      .filter(({ gone }) => !gone)
      .forEach(({ id }) => this.save(id));
  }

  /** Intenta guardar todo y espera. Devuelve si no quedó nada sin guardar. */
  async saveAll(): Promise<boolean> {
    this.flush();
    this.retry();
    if (!this.isSettled()) {
      await new Promise<void>((resolve) => this.settledCallbacks.push(resolve));
    }
    return !this.hasUnsaved();
  }

  discard(id: string) {
    this.cancelTimer(id);
    this.setDraft(id, null);
  }

  /**
   * Rescata en una nota nueva los cambios de una que ya no existe en el servidor.
   * Mientras se crea, el borrador original no se manda y acumula lo que se siga
   * escribiendo; cuando la nueva existe, pasa a ser suyo, aunque en el medio haya
   * vencido la sesión.
   */
  saveAsNew(id: string, onCreated: (node: NodeItem) => void) {
    const draft = this.drafts().get(id);
    if (!draft || this.creating.has(id)) return;
    const { owner, error } = draft;
    // puede haber títulos viejos vacíos, y la API no los acepta
    const lastTitle = draft.changes.title ?? this.nodesService.byId(id)?.title;
    const title = lastTitle?.trim() || UNTITLED;
    this.creating.set(id, owner);
    this.setDraft(id, { ...draft, state: 'saving' });

    this.nodesService
      .createNote(title)
      .pipe(timeout(REQUEST_TIMEOUT_MS))
      .subscribe({
        next: (created) => {
          this.creating.delete(id);
          const current = this.drafts().get(id);
          if (current) {
            this.setDraft(created.id, { ...current, state: 'pending' });
            if (this.active && owner === this.owner()) {
              this.nodesService.add(created);
              onCreated(created);
            }
            this.discard(id);
            this.save(created.id);
          }
          this.notifyIfSettled();
        },
        error: (err: unknown) => {
          this.creating.delete(id);
          this.cancelTimer(id);
          const current = this.drafts().get(id);
          if (current) this.setDraft(id, { ...current, state: 'error', error, gone: true });
          const isExpired = err instanceof HttpErrorResponse && err.status === 401;
          if (!isExpired) this.notices.show('No se pudo crear la nota.');
          this.notifyIfSettled();
        },
      });
  }

  // --- sesión ---

  startSession(userId: string) {
    this.owner.set(userId);
    this.active = true;
    // retoma lo que quedó pendiente si la sesión anterior venció
    [...this.drafts().keys()].forEach((id) => this.save(id));
  }

  /** La sesión venció: deja los borradores en memoria hasta el próximo ingreso. */
  suspend() {
    this.active = false;
    [...this.timers.keys()].forEach((id) => this.cancelTimer(id));
    this.notifyIfSettled();
  }

  /** Salida voluntaria: descarta lo que quede de esta cuenta. */
  endSession() {
    this.suspend();
    const owner = this.owner();
    [...this.drafts()]
      .filter(([, draft]) => draft.owner === owner)
      .forEach(([id]) => this.setDraft(id, null));
    this.owner.set(null);
  }

  // --- interno ---

  private save(id: string) {
    this.cancelTimer(id);
    const draft = this.drafts().get(id);
    if (!draft || !this.active || draft.owner !== this.owner()) return;
    // cuando termine el pedido actual, o se cree la nota nueva, sale este
    if (this.inFlight.has(id) || this.creating.has(id)) return;

    const { changes, owner, oversized } = draft;
    // el contenido rechazado por tamaño no tiene que trabar al título
    const sent = 'title' in changes && isOversized(draft) ? { title: changes.title } : changes;
    this.inFlight.set(id, owner);
    this.setDraft(id, { owner, changes, state: 'saving', oversized });

    this.nodesService
      .saveChanges(id, sent)
      .pipe(timeout(REQUEST_TIMEOUT_MS))
      .subscribe({
        next: (saved) => {
          if (this.active && owner === this.owner()) this.nodesService.applySaved(saved, sent);
          this.onSaved(id, sent);
          this.finish(id);
        },
        error: (err: unknown) => {
          const status = err instanceof HttpErrorResponse ? err.status : 0;
          // un 401 no es una falla del guardado: queda para la próxima sesión
          if (this.active && status !== 401) this.onFailed(id, sent, status);
          this.finish(id);
        },
      });
  }

  private onSaved(id: string, sent: NodeChanges) {
    const current = this.drafts().get(id);
    if (!current) return;
    const left = { ...current, changes: changesSince(current.changes, sent) };
    if (Object.keys(left.changes).length === 0) {
      this.setDraft(id, null);
      this.lastSavedId.set(id);
    } else if (!('title' in left.changes) && isOversized(left)) {
      this.setDraft(id, { ...left, state: 'error', error: this.describe(413) });
    } else {
      this.setDraft(id, left);
    }
  }

  private onFailed(id: string, sent: NodeChanges, status: number) {
    const current = this.drafts().get(id);
    if (!current) return;
    const left = changesSince(current.changes, sent);
    const isRetryUseful =
      'title' in left || ('content' in left && left.content !== current.oversized);
    if (isRetryUseful) return; // hubo cambios durante el pedido: finish() los manda

    if (status === 413 && 'content' in sent) {
      const rejected = { ...current, oversized: sent.content };
      // si viajaba con el título, finish() lo manda solo
      this.setDraft(
        id,
        'title' in sent ? rejected : { ...rejected, state: 'error', error: this.describe(413) },
      );
      return;
    }
    this.setDraft(id, {
      ...current,
      state: 'error',
      error: this.describe(status),
      gone: status === 404,
    });
  }

  private finish(id: string) {
    this.inFlight.delete(id);
    const draft = this.drafts().get(id);
    // hubo cambios durante el pedido; si no tienen un debounce corriendo, ya les toca
    if (draft && draft.state !== 'error' && !this.timers.has(id)) this.save(id);
    this.notifyIfSettled();
  }

  private describe(status: number): string {
    if (status === 0) return 'No hay conexión con el servidor.';
    if (status === 413) return 'Supera el máximo de 5 MB.';
    if (status === 404) return 'Ya no existe en el servidor.';
    return 'Ocurrió un error en el servidor.';
  }

  private setDraft(id: string, draft: Draft | null) {
    this.drafts.update((current) => {
      const next = new Map(current);
      if (draft) next.set(id, draft);
      else next.delete(id);
      return next;
    });
  }

  private cancelTimer(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }

  private isSettled() {
    const owner = this.owner();
    const isSaving = [...this.inFlight.values(), ...this.creating.values()].includes(owner!);
    return !this.active || (this.timers.size === 0 && !isSaving);
  }

  private notifyIfSettled() {
    if (!this.isSettled()) return;
    this.settledCallbacks.splice(0).forEach((resolve) => resolve());
  }
}
