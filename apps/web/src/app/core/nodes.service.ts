import { Injectable, signal, computed, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, Subscription } from 'rxjs';
import { NodeItem, TrashItem, TreeNode } from './models/node.model';
import { NoticeService } from './notice.service';
import { storable } from './storable';
import { environment } from '../../environments/environment';

const NODES_URL = `${environment.apiUrl}/api/nodes`;

@Injectable({ providedIn: 'root' })
export class NodesService {
  private http = inject(HttpClient);
  private notices = inject(NoticeService);

  private flatNodes = signal<NodeItem[]>([]);
  private nodesById = computed(() => new Map(this.flatNodes().map((n) => [n.id, n])));

  tree = computed(() => this.buildTree(this.flatNodes()));
  trashNodes = signal<TrashItem[]>([]);

  // de la búsqueda guardamos solo los ids: los datos salen siempre de flatNodes
  private searchIds = signal<string[] | null>(null);
  searchResults = computed(
    () =>
      this.searchIds()
        ?.map((id) => this.byId(id))
        .filter((n) => !!n) ?? null,
  );

  private loadRequest?: Subscription;
  private trashRequest?: Subscription;
  private searchRequest?: Subscription;
  /** Cambia al cerrar sesión, para ignorar respuestas de la cuenta anterior. */
  private session = 0;
  private loaded = false;

  /**
   * Altas y bajas numeradas en orden. Una lista que se pidió antes de una de ellas
   * puede llegar después: así se sabe qué no estaba al tanto de haber cambiado.
   */
  private changeCount = 0;
  private added = new Map<string, number>();
  private removed = new Map<string, number>();

  byId(id: string): NodeItem | undefined {
    return this.nodesById().get(id);
  }

  load() {
    this.loadRequest?.unsubscribe();
    const requestedAt = this.changeCount;
    this.loadRequest = this.run(
      this.http.get<NodeItem[]>(NODES_URL),
      'No se pudieron cargar tus notas.',
      (nodes) => {
        const incoming = this.reconcile(nodes, requestedAt);
        const ids = new Set(incoming.map((n) => n.id));
        const addedMeanwhile = this.flatNodes().filter(
          (n) => !ids.has(n.id) && (this.added.get(n.id) ?? 0) > requestedAt,
        );
        this.flatNodes.set([...incoming, ...addedMeanwhile]);
        this.loaded = true;
      },
    );
  }

  loadTrash() {
    this.trashRequest?.unsubscribe();
    this.trashRequest = this.run(
      this.http.get<TrashItem[]>(`${NODES_URL}/trash/list`),
      'No se pudo cargar la papelera.',
      (nodes) => this.trashNodes.set(nodes),
    );
  }

  search(query: string) {
    this.searchRequest?.unsubscribe();
    const requestedAt = this.changeCount;
    if (!query.trim()) {
      this.searchIds.set(null);
      return;
    }
    this.searchRequest = this.run(
      this.http.get<NodeItem[]>(`${NODES_URL}/search/query`, {
        params: { q: storable(query) },
      }),
      'No se pudo buscar.',
      (results) => {
        const found = this.reconcile(results, requestedAt);
        found.forEach((n) => this.add(n));
        this.searchIds.set(found.map((n) => n.id));
      },
    );
  }

  create(type: 'folder' | 'note', title: string, parentId?: string) {
    this.run(
      this.http.post<NodeItem>(NODES_URL, { type, title: storable(title), parentId }),
      type === 'folder' ? 'No se pudo crear la carpeta.' : 'No se pudo crear la nota.',
      (node) => this.add(node),
    );
  }

  /** Solo el pedido, para que AutosaveService rescate cambios en una nota nueva. */
  createNote(title: string): Observable<NodeItem> {
    return this.http.post<NodeItem>(NODES_URL, { type: 'note', title: storable(title) });
  }

  /** Solo el pedido: cuándo guardar y qué hacer si falla lo decide AutosaveService. */
  saveChanges(id: string, changes: Partial<NodeItem>): Observable<NodeItem> {
    return this.http.patch<NodeItem>(`${NODES_URL}/${id}`, storable(changes));
  }

  /** Refleja un guardado de título o contenido que el servidor ya confirmó. */
  applySaved(saved: NodeItem, changes: Partial<NodeItem>) {
    if (this.byId(saved.id)) {
      this.patchLocal(saved.id, { ...changes, updatedAt: saved.updatedAt });
    } else if (!this.loaded) {
      // el árbol todavía no cargó: queda para compararla con lo que llegue
      this.upsert({ ...saved, ...changes });
    }
  }

  /** Una carpeta no puede ir adentro de sí misma ni de algo que contiene. */
  canMove(id: string, parentId: string | null): boolean {
    const node = this.byId(id);
    if (!node || node.parentId === parentId) return false;
    return parentId === null || !this.withDescendants(id).has(parentId);
  }

  move(id: string, parentId: string | null) {
    if (!this.canMove(id, parentId)) return;
    this.run(
      this.http.patch<NodeItem>(`${NODES_URL}/${id}`, { parentId }),
      `No se pudo mover "${this.byId(id)?.title}".`,
      ({ parentId, updatedAt }) => this.patchLocal(id, { parentId, updatedAt }),
    );
  }

  /** Manda a la papelera el nodo con todo lo que tiene adentro. */
  remove(id: string, onRemoved?: (ids: ReadonlySet<string>) => void) {
    this.run(
      this.http.delete(`${NODES_URL}/${id}`),
      `No se pudo mover "${this.byId(id)?.title}" a la papelera.`,
      () => {
        const removed = this.withDescendants(id);
        this.forget(removed);
        onRemoved?.(removed);
      },
    );
  }

  /** Saca nodos de la vista: ya no están activos en el servidor. */
  forget(ids: ReadonlySet<string>) {
    this.changeCount++;
    ids.forEach((id) => this.removed.set(id, this.changeCount));
    this.flatNodes.update((list) => list.filter((n) => !ids.has(n.id)));
  }

  restore(id: string) {
    this.run(
      this.http.post<NodeItem>(`${NODES_URL}/${id}/restore`, {}),
      'No se pudo restaurar.',
      () => {
        this.trashNodes.update((list) => list.filter((n) => n.id !== id));
        this.load(); // refresca el árbol activo
      },
    );
  }

  removePermanent(id: string) {
    this.run(
      this.http.delete(`${NODES_URL}/${id}/permanent`),
      'No se pudo eliminar para siempre.',
      () => this.trashNodes.update((list) => list.filter((n) => n.id !== id)),
    );
  }

  clear() {
    this.session++;
    this.loaded = false;
    this.added.clear();
    this.removed.clear();
    this.flatNodes.set([]);
    this.trashNodes.set([]);
    this.searchIds.set(null);
  }

  private run<T>(request: Observable<T>, errorMessage: string, onSuccess: (result: T) => void) {
    const session = this.session;
    return request.subscribe({
      next: (result) => {
        if (session === this.session) onSuccess(result);
      },
      error: (err: HttpErrorResponse) => {
        // el 401 ya cerró la sesión y tiene su propio mensaje
        if (session === this.session && err.status !== 401) this.notices.show(errorMessage);
      },
    });
  }

  /**
   * Entre lo que llega del servidor y lo que tenemos, lo más nuevo: una lista
   * pedida antes de un guardado puede llegar después, con el contenido viejo.
   */
  private newest(incoming: NodeItem): NodeItem {
    const local = this.byId(incoming.id);
    const localIsNewer =
      !!local && new Date(local.updatedAt).getTime() > new Date(incoming.updatedAt).getTime();
    return localIsNewer ? local : incoming;
  }

  /**
   * Pone al día una lista que pudo pedirse antes de otros cambios: toma lo más nuevo
   * de cada nodo y saca lo que se borró después, con lo que tenga adentro. En ese
   * orden, para no sacar algo que se movió afuera antes de borrar la carpeta.
   */
  private reconcile(list: NodeItem[], requestedAt: number): NodeItem[] {
    const nodes = list.map((n) => this.newest(n));
    const removed = nodes.filter((n) => (this.removed.get(n.id) ?? 0) > requestedAt);
    const gone = new Set(removed.flatMap((n) => [...this.withDescendants(n.id, nodes)]));
    return nodes.filter((n) => !gone.has(n.id));
  }

  add(node: NodeItem) {
    if (!this.byId(node.id)) this.added.set(node.id, ++this.changeCount);
    this.upsert(node);
  }

  private upsert(node: NodeItem) {
    this.flatNodes.update((list) =>
      list.some((n) => n.id === node.id)
        ? list.map((n) => (n.id === node.id ? node : n))
        : [...list, node],
    );
  }

  /**
   * Aplica solo los campos que cambió cada pedido: la respuesta trae el nodo
   * entero, y si se cruza con otra puede traer viejo todo lo demás.
   */
  private patchLocal(id: string, changes: Partial<NodeItem>) {
    this.flatNodes.update((list) => list.map((n) => (n.id === id ? { ...n, ...changes } : n)));
  }

  private withDescendants(id: string, nodes = this.flatNodes()): Set<string> {
    const ids = new Set([id]);
    // el Set se recorre también sobre lo que se le va agregando
    for (const current of ids) {
      nodes.forEach((n) => {
        if (n.parentId === current) ids.add(n.id);
      });
    }
    return ids;
  }

  private buildTree(flat: NodeItem[]): TreeNode[] {
    const map = new Map<string, TreeNode>();
    flat.forEach((n) => map.set(n.id, { ...n, children: [] }));

    const roots: TreeNode[] = [];
    map.forEach((node) => {
      if (node.parentId && map.has(node.parentId)) {
        map.get(node.parentId)!.children.push(node);
      } else {
        roots.push(node);
      }
    });

    return roots;
  }
}
