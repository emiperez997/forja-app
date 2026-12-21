import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import type { Editor } from '@tiptap/core';
import { App } from './app';
import { routes } from './app.routes';
import { EditorComponent } from './components/editor/editor.component';
import { authInterceptor } from './core/auth-interceptor';
import { AutosaveService } from './core/autosave.service';
import { ConfirmService } from './core/confirm.service';
import { ContextMenuService } from './core/context-menu.service';
import { ModalService } from './core/modal.service';
import { NodeItem } from './core/models/node.model';
import { NodesService } from './core/nodes.service';

/**
 * Pruebas de punta a punta del frontend: la app real (router, interceptor y
 * Tiptap incluidos) con el backend simulado a nivel HTTP.
 */

const tokenFor = (userId: string, session = 1) =>
  `x.${btoa(JSON.stringify({ sub: userId, session }))}.x`;

const doc = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

/** Node 25+ define un `localStorage` propio (vacío) que tapa al de jsdom. */
function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

let clock = 0;
const node = (id: string, extra: Partial<NodeItem> = {}): NodeItem =>
  ({
    id,
    userId: 'u1',
    parentId: null,
    type: 'note',
    title: `Nota ${id}`,
    content: null,
    position: 0,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(++clock).toISOString(),
    deletedAt: null,
    ...extra,
  }) as NodeItem;

describe('App', () => {
  let fixture: ComponentFixture<App>;
  let http: HttpTestingController;
  let router: Router;
  let root: HTMLElement;

  async function start(nodes: NodeItem[], url = '/') {
    localStorage.setItem('forja_token', tokenFor('u1'));
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter(routes),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    fixture = TestBed.createComponent(App);
    root = fixture.nativeElement;
    document.body.appendChild(root);
    await router.navigateByUrl(url);
    await tick();
    if (url === '/') await reply(get('/api/nodes'), nodes);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', memoryStorage());
  });

  afterEach(() => {
    fixture?.destroy();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    root?.remove();
  });

  // --- utilidades ---

  async function tick(ms = 0) {
    await vi.advanceTimersByTimeAsync(ms);
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
  }

  const get = (path: string) => http.expectOne((r) => r.method === 'GET' && r.url.endsWith(path));
  const patches = (id: string) =>
    http.match((r) => r.method === 'PATCH' && r.url.endsWith(`/api/nodes/${id}`));

  function patch(id: string): TestRequest {
    const found = patches(id);
    expect(found, `PATCH de ${id}`).toHaveLength(1);
    return found[0];
  }

  async function reply(req: TestRequest, body: unknown) {
    req.flush(body as object);
    await tick();
  }

  /** Responde como el backend: el nodo completo con lo que se mandó. */
  const save = (req: TestRequest, id: string) => reply(req, node(id, req.request.body));

  async function fail(req: TestRequest, status: number) {
    if (status === 0) req.error(new ProgressEvent('error'));
    else req.flush({ message: 'x' }, { status, statusText: 'Error' });
    await tick();
  }

  function byText(text: string, scope: ParentNode = root): HTMLElement {
    const found = [...scope.querySelectorAll<HTMLElement>('button, a, span, li')].filter(
      (el) => el.textContent?.trim() === text,
    );
    expect(found.length, `"${text}" en pantalla`).toBeGreaterThan(0);
    return found.at(-1)!; // el más anidado
  }

  async function click(target: string | HTMLElement) {
    (typeof target === 'string' ? byText(target) : target).click();
    await tick();
  }

  const openNote = (id: string) => click(`Nota ${id}`);
  const logout = () => click(root.querySelector<HTMLElement>('button[title="Salir"]')!);

  const editorComponent = () =>
    fixture.debugElement.query(By.directive(EditorComponent)).componentInstance as EditorComponent;
  const editor = () => (editorComponent() as unknown as { editor: Editor }).editor;

  async function type(text: string) {
    editor().commands.insertContent(text);
    await tick();
  }

  /** Las páginas cargan con import(), que no depende del reloj simulado. */
  async function expectUrl(url: string) {
    await vi.waitFor(() => expect(router.url).toBe(url));
    await tick();
  }

  async function login(token: string) {
    for (const [type, value] of [
      ['email', 'a@test.com'],
      ['password', 'secreta'],
    ]) {
      const input = root.querySelector<HTMLInputElement>(`input[type=${type}]`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    await tick();
    await click('Ingresar');
    const req = http.expectOne((r) => r.url.endsWith('/api/auth/login'));
    if (token) {
      await reply(req, { accessToken: token });
      await expectUrl('/');
    }
    return req;
  }

  async function contextMenu(title: string, option: string) {
    byText(title).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    await tick();
    await click(option);
  }

  const sentText = (req: TestRequest) => JSON.stringify(req.request.body.content);

  // --- bug 1: a qué nota va cada cambio ---

  describe('autoguardado', () => {
    it('al cambiar de nota enseguida, guarda lo de A en A y nunca en B', async () => {
      await start([node('A'), node('B')]);
      await openNote('A');
      await type('texto de A');
      await openNote('B');
      await tick(2000);

      expect(sentText(patch('A'))).toContain('texto de A');
      expect(patches('B')).toHaveLength(0);
    });

    it('guarda las dos notas si se editan una atrás de la otra', async () => {
      await start([node('A'), node('B')]);
      await openNote('A');
      await type('texto de A');
      await openNote('B');
      await type('texto de B');
      await tick(2000);

      expect(sentText(patch('A'))).toContain('texto de A');
      const b = sentText(patch('B'));
      expect(b).toContain('texto de B');
      expect(b).not.toContain('texto de A');
    });

    it('al ir a la papelera guarda lo pendiente', async () => {
      await start([node('A')]);
      await openNote('A');
      await type('a medio escribir');
      await router.navigateByUrl('/trash');
      await tick();

      expect(sentText(patch('A'))).toContain('a medio escribir');
    });

    it('al salir guarda lo pendiente con el token y recién después cierra la sesión', async () => {
      await start([node('A')]);
      await openNote('A');
      await type('lo último');
      await logout();

      const req = patch('A');
      expect(sentText(req)).toContain('lo último');
      expect(req.request.headers.get('Authorization')).toBe(`Bearer ${tokenFor('u1')}`);
      await save(req, 'A');
      await expectUrl('/login');
      expect(localStorage.getItem('forja_token')).toBeNull();
    });

    it('nunca tiene dos guardados de la misma nota en vuelo, y el último gana', async () => {
      await start([node('A')]);
      await openNote('A');
      await type('uno ');
      await tick(800);
      const first = patch('A');

      await type('dos');
      await tick(800);
      expect(patches('A')).toHaveLength(0);

      await save(first, 'A');
      const second = patch('A');
      expect(sentText(second)).toContain('uno dos');
      await save(second, 'A');
      await tick(2000);
      expect(patches('A')).toHaveLength(0);
    });
  });

  // --- bug 2: qué muestra el editor ---

  describe('editor', () => {
    it('no muestra el texto de otra nota cuando las dos están vacías', async () => {
      await start([node('A'), node('B')]);
      await openNote('A');
      await type('texto de A');
      await openNote('B');
      expect(editor().getText()).toBe('');
    });

    it('deshacer no trae el texto de otra nota', async () => {
      await start([node('A', { content: doc('contenido A') }), node('B')]);
      await openNote('A');
      await type('más ');
      await openNote('B');
      editor().commands.undo();
      editor().commands.undo();
      expect(editor().getText()).toBe('');
    });

    it('la respuesta del autoguardado no mueve el cursor ni pisa lo que se escribe', async () => {
      await start([node('A', { content: doc('hola mundo') })]);
      await openNote('A');
      editor().commands.setTextSelection(5);
      await type('X');
      await tick(800);
      const req = patch('A');
      await type('Y');
      const cursor = editor().state.selection.from;
      const instance = editor();
      await save(req, 'A');

      expect(editor()).toBe(instance);
      expect(editor().getText()).toBe('holaXY mundo');
      expect(editor().state.selection.from).toBe(cursor);
    });

    it('al volver a una nota muestra lo último, esté guardado o en camino', async () => {
      await start([node('A', { content: doc('viejo') }), node('B')]);
      await openNote('A');
      await type('nuevo ');
      await openNote('B');
      await openNote('A');
      expect(editor().getText()).toContain('nuevo viejo');

      await save(patch('A'), 'A');
      await openNote('B');
      await openNote('A');
      expect(editor().getText()).toContain('nuevo viejo');
    });

    it('desde la búsqueda abre lo último y no la copia que trajo la búsqueda', async () => {
      await start([node('A', { content: doc('viejo') }), node('B')]);
      const input = root.querySelector<HTMLInputElement>('input[placeholder="Buscar..."]')!;
      const stale = [node('A', { content: doc('viejo') }), node('B')];
      input.value = 'nota';
      input.dispatchEvent(new Event('input'));
      await reply(get('/api/nodes/search/query'), stale);

      await openNote('A');
      await type('nuevo ');
      await tick(800);
      await save(patch('A'), 'A');
      await openNote('B');
      await openNote('A');
      expect(editor().getText()).toContain('nuevo viejo');
    });

    it('una imagen que termina de subir después de cambiar de nota no cae en la otra', async () => {
      await start([node('A'), node('B')]);
      await openNote('A');
      const input = root.querySelector<HTMLInputElement>('app-editor input[type=file]')!;
      const file = new File(['x'], 'foto.png', { type: 'image/png' });
      Object.defineProperty(input, 'files', { value: [file] });
      input.dispatchEvent(new Event('change'));
      const upload = http.expectOne((r) => r.url.endsWith('/api/uploads/image'));
      await openNote('B');
      await reply(upload, { url: 'https://img.test/foto.png' });
      await tick(2000);

      expect(JSON.stringify(editor().getJSON())).not.toContain('foto.png');
      expect(patches('B')).toHaveLength(0);
      expect(root.textContent).toContain('no se insertó');
    });

    it.each([
      [413, '5 MB'],
      [415, 'JPG, PNG, WebP o GIF'],
      [429, 'Esperá un minuto'],
      [502, 'No se pudo subir la imagen'],
    ])('explica por qué no se pudo subir una imagen (%s)', async (status, message) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await start([node('A')]);
      await openNote('A');
      const input = root.querySelector<HTMLInputElement>('app-editor input[type=file]')!;
      Object.defineProperty(input, 'files', { value: [new File(['x'], 'foto.png')] });
      input.dispatchEvent(new Event('change'));
      await fail(
        http.expectOne((r) => r.url.endsWith('/api/uploads/image')),
        status,
      );
      expect(root.querySelector('app-notices')!.textContent).toContain(message);
    });
  });

  describe('caracteres que el servidor no puede guardar', () => {
    it('se sacan del texto pegado y la nota se guarda', async () => {
      await start([node('A')]);
      await openNote('A');
      await type('hola\0 chau\ud83d 😀');
      await tick(800);
      const req = patch('A');
      expect(sentText(req)).toContain('hola chau 😀');
      expect(sentText(req)).not.toContain('\\u0000');
      await save(req, 'A');
      await tick(2000);
      expect(patches('A')).toHaveLength(0);
    });

    it('un título que solo tiene eso queda como "Sin título"', async () => {
      await start([node('A')]);
      TestBed.inject(AutosaveService).rename(node('A'), '\0');
      expect(patch('A').request.body).toEqual({ title: 'Sin título' });
    });
  });

  // --- títulos ---

  describe('título', () => {
    const title = () => root.querySelector<HTMLInputElement>('main input:not([type=file])')!;
    async function typeTitle(value: string) {
      title().value = value;
      title().dispatchEvent(new Event('input'));
      await tick();
    }
    async function blur() {
      title().dispatchEvent(new Event('blur'));
      await tick();
    }
    async function rename(from: string, to: string) {
      await contextMenu(from, 'Renombrar');
      const input = root.querySelector<HTMLInputElement>('app-modal input')!;
      input.value = to;
      input.dispatchEvent(new Event('input'));
      await click('Guardar');
    }

    it('la respuesta de un guardado no pisa lo que se sigue escribiendo', async () => {
      await start([node('A')]);
      await openNote('A');
      await typeTitle('Uno');
      await blur();
      const first = patch('A');
      await typeTitle('Uno dos');
      await save(first, 'A');
      expect(title().value).toBe('Uno dos');
      await blur();
      expect(patch('A').request.body).toEqual({ title: 'Uno dos' });
    });

    it('volver al título original antes de la respuesta también se guarda', async () => {
      await start([node('A')]);
      await openNote('A');
      await typeTitle('Uno');
      await blur();
      const first = patch('A');
      await typeTitle('Nota A');
      await blur();
      await save(first, 'A');
      const second = patch('A');
      expect(second.request.body).toEqual({ title: 'Nota A' });
      await save(second, 'A');
      expect(title().value).toBe('Nota A');
      expect(root.querySelector('app-tree')!.textContent).toContain('Nota A');
    });

    it('al salir espera el título pendiente', async () => {
      await start([node('A')]);
      await openNote('A');
      await typeTitle('Uno');
      await blur();
      await logout();
      expect(localStorage.getItem('forja_token')).not.toBeNull();
      const req = patch('A');
      expect(req.request.headers.get('Authorization')).toBe(`Bearer ${tokenFor('u1')}`);
      await save(req, 'A');
      await expectUrl('/login');
    });

    it('si falla se conserva al cambiar de nota y se puede reintentar', async () => {
      await start([node('A'), node('B')]);
      await openNote('A');
      await typeTitle('Uno');
      await blur();
      await fail(patch('A'), 500);
      expect(root.textContent).toContain('No se pudo guardar "Uno"');
      await openNote('B');
      expect(title().value).toBe('Nota B');
      await click('Uno');
      expect(title().value).toBe('Uno');
      await click('Reintentar');
      expect(patch('A').request.body).toEqual({ title: 'Uno' });
    });

    it('sobrevive a una sesión vencida', async () => {
      await start([node('A')]);
      await openNote('A');
      await typeTitle('Uno');
      await blur();
      await fail(patch('A'), 401);
      await expectUrl('/login');
      expect(root.textContent).toContain('Quedaron cambios sin guardar');
      await login(tokenFor('u1', 2));
      expect(patch('A').request.body).toEqual({ title: 'Uno' });
    });

    it('avisa al cerrar la pestaña aunque no haya salido del campo', async () => {
      await start([node('A')]);
      await openNote('A');
      await typeTitle('Uno');
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(patch('A').request.body).toEqual({ title: 'Uno' });
    });

    it('título y contenido de una nota no se pisan entre sí', async () => {
      await start([node('A', { content: doc('viejo') }), node('B')]);
      await openNote('A');
      await type('nuevo ');
      await typeTitle('Uno');
      await tick(800);
      const both = patch('A');
      expect(both.request.body.title).toBe('Uno');
      expect(sentText(both)).toContain('nuevo viejo');

      // mientras viaja cambia solo el título: el contenido no se vuelve a mandar
      await typeTitle('Dos');
      await blur();
      await save(both, 'A');
      const second = patch('A');
      expect(second.request.body).toEqual({ title: 'Dos' });
      await save(second, 'A');
      await openNote('B');
      await click('Dos');
      expect(editor().getText()).toBe('nuevo viejo');
    });

    it('vacío queda como "Sin título", sin molestar mientras se escribe', async () => {
      await start([node('A')]);
      await openNote('A');
      await typeTitle('');
      await tick(800);
      const req = patch('A');
      expect(req.request.body).toEqual({ title: 'Sin título' });
      await save(req, 'A');
      expect(title().value).toBe('');
      await blur();
      expect(title().value).toBe('Sin título');
      expect(patches('A')).toHaveLength(0);
    });

    it('no manda nada si no cambió', async () => {
      await start([node('A')]);
      await openNote('A');
      title().dispatchEvent(new Event('focus'));
      await blur();
      await typeTitle('Nota A');
      await blur();
      await tick(2000);
      expect(patches('A')).toHaveLength(0);
    });

    it('a medio escribir no queda en la nota siguiente, aunque se llamen igual', async () => {
      await start([node('A', { title: 'Igual' }), node('B', { title: 'Igual' })]);
      const [a, b] = [...root.querySelectorAll<HTMLElement>('app-tree span')];
      await click(a);
      await typeTitle('Otro título');
      await click(b);
      expect(title().value).toBe('Igual');
      expect(patch('A').request.body).toEqual({ title: 'Otro título' });
      expect(patches('B')).toHaveLength(0);
    });

    it('renombrar desde el menú usa el mismo borrador, también en carpetas', async () => {
      await start([node('A'), node('F', { type: 'folder' })]);
      await openNote('A');
      await rename('Nota A', 'Uno');
      const first = patch('A');
      await rename('Uno', 'Dos');
      expect(patches('A')).toHaveLength(0);
      expect(title().value).toBe('Dos');
      await save(first, 'A');
      expect(patch('A').request.body).toEqual({ title: 'Dos' });

      await rename('Nota F', 'Trabajo');
      await fail(patch('F'), 500);
      expect(root.textContent).toContain('No se pudo guardar "Trabajo"');
      await click('Reintentar');
      await save(patch('F'), 'F');
      expect(root.querySelector('app-tree')!.textContent).toContain('Trabajo');
    });
  });

  it('el menú contextual usa el título actual aunque se haya guardado con el menú abierto', async () => {
    await start([node('A')]);
    await openNote('A');
    const title = root.querySelector<HTMLInputElement>('main input:not([type=file])')!;
    title.value = 'Uno';
    title.dispatchEvent(new Event('input'));
    await tick();
    // el nodo del menú se captura acá, con el título todavía sin confirmar
    byText('Uno').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    title.dispatchEvent(new Event('blur'));
    await tick();
    await save(patch('A'), 'A');

    const menu = { ...TestBed.inject(ContextMenuService).state()! };
    await click('Renombrar');
    const input = root.querySelector<HTMLInputElement>('app-modal input')!;
    await tick();
    expect(input.value).toBe('Uno');
    // volver al nombre que tenía el nodo capturado es un cambio, y se manda
    input.value = 'Nota A';
    input.dispatchEvent(new Event('input'));
    await click('Guardar');
    const back = patch('A');
    expect(back.request.body).toEqual({ title: 'Nota A' });
    await save(back, 'A');

    TestBed.inject(ContextMenuService).state.set({
      ...menu,
      node: { ...menu.node, title: 'viejísimo' },
    });
    await tick();
    await click('Eliminar');
    expect(root.querySelector('app-confirm-modal')!.textContent).toContain('"Nota A" va a ir');
  });

  // --- listas que llegan tarde ---

  describe('carga lenta', () => {
    const treeText = () => root.querySelector('app-tree')!.textContent!;

    async function reloadSlowly() {
      await router.navigateByUrl('/trash');
      await tick();
      await reply(get('/trash/list'), []);
      await router.navigateByUrl('/');
      await tick();
      return get('/api/nodes');
    }

    async function createNote(title: string, id: string) {
      await click('Nota');
      const input = root.querySelector<HTMLInputElement>('app-modal input')!;
      input.value = title;
      input.dispatchEvent(new Event('input'));
      await click('Crear');
      await reply(
        http.expectOne((r) => r.method === 'POST'),
        node(id, { title }),
      );
    }

    async function remove(title: string, id: string) {
      await contextMenu(title, 'Eliminar');
      await click('Mover a la papelera');
      await reply(
        http.expectOne((r) => r.method === 'DELETE' && r.url.endsWith(`/${id}`)),
        {},
      );
    }

    it('no se lleva una nota creada mientras tanto, ni cierra su editor', async () => {
      await start([node('A')]);
      const list = await reloadSlowly();
      await createNote('Nueva', 'N');
      await click('Nueva');
      await type('hola');
      await reply(list, [node('A')]);
      expect(treeText()).toContain('Nueva');
      expect(editor().getText()).toBe('hola');
    });

    it('no revive lo que se borró mientras tanto, con todo su contenido', async () => {
      const nodes = [node('F', { type: 'folder' }), node('C', { parentId: 'F' }), node('B')];
      await start(nodes);
      const list = await reloadSlowly();
      await remove('Nota F', 'F');
      await reply(list, [...nodes, node('Z', { parentId: 'F' })]);
      expect(treeText()).not.toMatch(/Nota [FCZ]/);
      expect(treeText()).toContain('Nota B');
    });

    it('no esconde lo que se sacó de una carpeta antes de borrarla', async () => {
      const nodes = [node('F', { type: 'folder' }), node('C', { parentId: 'F' })];
      await start(nodes);
      const list = await reloadSlowly();
      TestBed.inject(NodesService).move('C', null);
      await save(patch('C'), 'C');
      await remove('Nota F', 'F');
      await reply(list, nodes);
      expect(treeText()).toContain('Nota C');
      expect(treeText()).not.toContain('Nota F');
    });

    it('una búsqueda vieja tampoco revive lo borrado', async () => {
      await start([node('A'), node('B')]);
      const input = root.querySelector<HTMLInputElement>('input[placeholder="Buscar..."]')!;
      input.value = 'nota';
      input.dispatchEvent(new Event('input'));
      const search = get('/api/nodes/search/query');
      await remove('Nota A', 'A');
      await reply(search, [node('A'), node('B')]);
      expect(root.querySelector('aside')!.textContent).not.toContain('Nota A');
      expect(root.querySelector('aside')!.textContent).toContain('Nota B');
    });

    it('lo restaurado vuelve a aparecer', async () => {
      await start([node('A'), node('B')]);
      await remove('Nota A', 'A');
      await router.navigateByUrl('/trash');
      await tick();
      await reply(get('/trash/list'), [{ ...node('A'), itemCount: 0 }]);
      await click('Restaurar');
      await router.navigateByUrl('/');
      await tick();
      const before = get('/api/nodes');
      await reply(
        http.expectOne((r) => r.url.endsWith('/A/restore')),
        {},
      );
      expect(before.cancelled).toBe(true);
      await reply(get('/api/nodes'), [node('A'), node('B')]);
      expect(treeText()).toContain('Nota A');
    });
  });

  describe('búsqueda', () => {
    async function searchFor(results: NodeItem[]) {
      const input = root.querySelector<HTMLInputElement>('input[placeholder="Buscar..."]')!;
      input.value = 'nota';
      input.dispatchEvent(new Event('input'));
      await reply(get('/api/nodes/search/query'), results);
    }

    it('una carpeta no se abre como si fuera una nota', async () => {
      const folder = node('F', { type: 'folder' });
      await start([folder]);
      await searchFor([folder]);
      await click('Nota F');
      expect(root.querySelector('app-editor')).toBeNull();
    });

    it('al volver de la papelera se ve el árbol y no resultados viejos', async () => {
      await start([node('A'), node('B')]);
      await searchFor([node('A')]);
      expect(root.querySelector('app-tree')).toBeNull();
      await router.navigateByUrl('/trash');
      await tick();
      await router.navigateByUrl('/');
      await tick();
      await reply(get('/api/nodes'), [node('A'), node('B')]);
      expect(root.querySelector('app-tree')!.textContent).toContain('Nota B');
    });
  });

  // --- bug 3: papelera ---

  describe('papelera', () => {
    const tree = () => [
      node('F', { type: 'folder' }),
      node('S', { type: 'folder', parentId: 'F' }),
      node('A', { parentId: 'S' }),
      node('B'),
    ];
    const del = (path: string) =>
      http.expectOne((r) => r.method === 'DELETE' && r.url.endsWith(path));

    it('borrar la carpeta que contiene la nota abierta la cierra y no pierde lo pendiente', async () => {
      await start(tree());
      await openNote('A');
      await type('último cambio');
      await contextMenu('Nota F', 'Eliminar');
      expect(root.textContent).toContain('papelera');
      expect(root.textContent).not.toContain('no se puede deshacer');
      await click('Mover a la papelera');
      await reply(del('/api/nodes/F'), {});

      expect(root.querySelector('app-editor')).toBeNull();
      expect(root.querySelector('app-tree')!.textContent).not.toMatch(/Nota [FSA]/);
      expect(root.querySelector('app-tree')!.textContent).toContain('Nota B');

      await tick(800);
      const req = patch('A');
      expect(sentText(req)).toContain('último cambio');
      await reply(req, node('A', { parentId: 'S', deletedAt: new Date().toISOString() }));
      expect(root.querySelector('app-tree')!.textContent).not.toContain('Nota A');
      expect(root.querySelector('app-notices')!.textContent!.trim()).toBe('');
    });

    it('si el borrado falla, la nota sigue abierta y se avisa', async () => {
      await start(tree());
      await openNote('A');
      await contextMenu('Nota F', 'Eliminar');
      await click('Mover a la papelera');
      await fail(del('/api/nodes/F'), 500);
      expect(root.querySelector('app-editor')).not.toBeNull();
      expect(root.textContent).toContain('No se pudo mover "Nota F" a la papelera');
    });

    it('muestra la carpeta con su cantidad y pide confirmar antes de eliminar para siempre', async () => {
      await start([], '/trash');
      await reply(get('/trash/list'), [{ ...node('F', { type: 'folder' }), itemCount: 2 }]);
      expect(root.textContent).toContain('con 2 elementos adentro');

      await click('Eliminar para siempre');
      http.expectNone((r) => r.method === 'DELETE');
      expect(root.textContent).toContain('Esta acción no se puede deshacer');
      await click('Cancelar');
      http.expectNone((r) => r.method === 'DELETE');

      await click('Eliminar para siempre');
      await click(byText('Eliminar para siempre', root.querySelector('app-confirm-modal')!));
      await reply(del('/api/nodes/F/permanent'), {});
      expect(root.textContent).toContain('La papelera está vacía');
    });

    it('avisa si no se pudo restaurar', async () => {
      await start([], '/trash');
      await reply(get('/trash/list'), [{ ...node('A'), itemCount: 0 }]);
      await click('Restaurar');
      await fail(
        http.expectOne((r) => r.url.endsWith('/A/restore')),
        500,
      );
      expect(root.textContent).toContain('No se pudo restaurar');
      expect(root.textContent).toContain('Nota A');
    });
  });

  // --- bug 4: movimientos ---

  describe('mover', () => {
    async function drag(id: string, targetTitle: string) {
      const event = new Event('drop', { bubbles: true, cancelable: true });
      Object.assign(event, { dataTransfer: { getData: () => id } });
      byText(targetTitle).dispatchEvent(event);
      await tick();
    }
    const nodes = () => [
      node('F', { type: 'folder' }),
      node('S', { type: 'folder', parentId: 'F' }),
      node('H', { type: 'folder', parentId: 'S' }),
      node('A'),
    ];

    it('no intenta mover una carpeta adentro de sí misma ni de un descendiente', async () => {
      await start(nodes());
      await drag('F', 'Nota F');
      await drag('F', 'Nota S');
      await drag('F', 'Nota H');
      await drag('texto cualquiera', 'Nota F');
      http.expectNone((r) => r.method === 'PATCH');
    });

    it('mueve lo que sí se puede, y avisa si el servidor lo rechaza', async () => {
      await start(nodes());
      await drag('A', 'Nota H');
      const req = patch('A');
      expect(req.request.body).toEqual({ parentId: 'H' });
      await fail(req, 400);
      expect(root.textContent).toContain('No se pudo mover "Nota A"');
    });
  });

  // --- bug 5: errores al guardar y sesión vencida ---

  describe('errores', () => {
    it('muestra el estado del guardado', async () => {
      await start([node('A')]);
      await openNote('A');
      const status = () => root.querySelector('main p')!.textContent!.trim();
      expect(status()).toBe('');
      await type('hola');
      expect(status()).toBe('Guardando…');
      await tick(800);
      await save(patch('A'), 'A');
      expect(status()).toBe('Guardado');
    });

    it('si falla el guardado avisa, conserva el texto y permite reintentar', async () => {
      await start([node('A'), node('B')]);
      await openNote('A');
      await type('no me pierdas');
      await tick(800);
      await fail(patch('A'), 500);
      expect(root.textContent).toContain('No se pudo guardar "Nota A"');
      expect(root.textContent).toContain('Sin guardar');

      // sigue ahí aunque se cambie de nota
      await openNote('B');
      expect(root.textContent).toContain('No se pudo guardar "Nota A"');
      await openNote('A');
      expect(editor().getText()).toBe('no me pierdas');

      await click('Reintentar');
      const retry = patch('A');
      expect(sentText(retry)).toContain('no me pierdas');
      await save(retry, 'A');
      expect(root.textContent).not.toContain('No se pudo guardar');
      expect(root.textContent).toContain('Guardado');
    });

    it.each([
      [0, 'No hay conexión'],
      [413, 'Supera el máximo de 5 MB'],
    ])('explica el error %i', async (status, message) => {
      await start([node('A')]);
      await openNote('A');
      await type('x');
      await tick(800);
      await fail(patch('A'), status);
      expect(root.textContent).toContain(message);
    });

    it('un pedido colgado termina en error y no traba la nota', async () => {
      await start([node('A')]);
      await openNote('A');
      await type('x');
      await tick(800);
      patch('A');
      await tick(60_000);
      expect(root.textContent).toContain('No se pudo guardar "Nota A"');
      await click('Reintentar');
      patch('A');
    });

    it('si al salir no se puede guardar, pregunta antes de perder los cambios', async () => {
      await start([node('A')]);
      await openNote('A');
      await type('importante');
      await logout();
      await fail(patch('A'), 500);
      expect(router.url).toBe('/');
      expect(localStorage.getItem('forja_token')).not.toBeNull();
      expect(root.textContent).toContain('Hay cambios sin guardar');
      await click('Salir igual');
      await expectUrl('/login');
    });

    it('avisa si no se pudo crear', async () => {
      await start([]);
      await click('Nota');
      const title = root.querySelector<HTMLInputElement>('app-modal input')!;
      title.value = 'Otra';
      title.dispatchEvent(new Event('input'));
      await click('Crear');
      await fail(
        http.expectOne((r) => r.method === 'POST'),
        500,
      );
      expect(root.textContent).toContain('No se pudo crear la nota');
    });

    describe('si la nota ya no existe en el servidor', () => {
      async function lose() {
        await start([node('A'), node('B')]);
        await openNote('A');
        await type('rescatame');
        await tick(800);
        await fail(patch('A'), 404);
        expect(root.textContent).toContain('Ya no existe en el servidor');
        expect(root.textContent).not.toContain('Reintentar');
      }

      it('se puede guardar como una nota nueva', async () => {
        await lose();
        await click('Guardar como nota nueva');
        const post = http.expectOne((r) => r.method === 'POST');
        expect(post.request.body).toMatchObject({ type: 'note', title: 'Nota A' });
        await type('!');
        await reply(post, node('N', { title: 'Nota A' }));
        const req = patch('N');
        expect(sentText(req)).toContain('rescatame!');
        await save(req, 'N');
        expect(editor().getText()).toBe('rescatame!');
        expect(root.querySelector('app-notices')!.textContent!.trim()).toBe('');
        expect(root.querySelectorAll('app-tree li')).toHaveLength(2);
      });

      it('una nota con el título vacío (datos viejos) se rescata como "Sin título"', async () => {
        await start([node('A', { title: '' })]);
        await click(root.querySelector<HTMLElement>('app-tree span')!);
        await type('rescatame');
        await tick(800);
        await fail(patch('A'), 404);
        await click('Guardar como nota nueva');
        const post = http.expectOne((r) => r.method === 'POST');
        expect(post.request.body.title).toBe('Sin título');
      });

      it('si no se puede crear la nueva, el texto sigue', async () => {
        await lose();
        await click('Guardar como nota nueva');
        await fail(
          http.expectOne((r) => r.method === 'POST'),
          500,
        );
        expect(editor().getText()).toBe('rescatame');
        byText('Guardar como nota nueva');
      });

      const RESCUE = 'Guardar como nota nueva';
      const posts = () => http.match((r) => r.method === 'POST');
      const hasButton = () => root.querySelector('app-notices')!.textContent!.includes(RESCUE);

      it('si falla la creación conserva lo que se siguió escribiendo', async () => {
        await lose();
        await click(RESCUE);
        const [post] = posts();
        await type(' y esto');
        await tick(1000);
        expect(patches('A')).toHaveLength(0);
        await fail(post, 500);
        expect(root.textContent).toContain('No se pudo crear la nota');
        await openNote('B');
        await openNote('A');
        expect(editor().getText()).toBe('rescatame y esto');

        await click(RESCUE);
        await reply(posts()[0], node('N', { title: 'Nota A' }));
        expect(sentText(patch('N'))).toContain('rescatame y esto');
      });

      it('dos clicks seguidos crean una sola nota', async () => {
        await lose();
        const button = byText(RESCUE);
        button.click();
        button.click();
        await tick();
        expect(posts()).toHaveLength(1);
      });

      it('con una creación lenta no vuelve a ofrecer el botón ni insiste con la vieja', async () => {
        await lose();
        await click(RESCUE);
        const [post] = posts();
        await type(' más');
        await tick(5000);
        expect(patches('A')).toHaveLength(0);
        expect(hasButton()).toBe(false);
        await reply(post, node('N', { title: 'Nota A' }));
        expect(sentText(patch('N'))).toContain('rescatame más');
        expect(patches('A')).toHaveLength(0);
      });

      it('al salir espera a que la nota nueva exista y tenga el texto', async () => {
        await lose();
        await click(RESCUE);
        const [post] = posts();
        await logout();
        await tick(1000);
        expect(root.textContent).toContain('Guardando antes de salir');
        expect(root.textContent).not.toContain('Hay cambios sin guardar');
        await reply(post, node('N', { title: 'Nota A' }));
        expect(localStorage.getItem('forja_token')).not.toBeNull();
        await save(patch('N'), 'N');
        await expectUrl('/login');
      });

      it('si la creación falla al salir, pregunta en vez de quedarse esperando', async () => {
        await lose();
        await click(RESCUE);
        const [post] = posts();
        await logout();
        await fail(post, 500);
        expect(root.textContent).toContain('Hay cambios sin guardar');
      });

      it('si la sesión vence con un 401 en la creación, el texto se puede rescatar después', async () => {
        await lose();
        await click(RESCUE);
        const [post] = posts();
        await type(' más');
        await fail(post, 401);
        await expectUrl('/login');
        expect(root.textContent).toContain('Quedaron cambios sin guardar');
        await login(tokenFor('u1', 2));
        await reply(get('/api/nodes'), [node('B')]);
        await fail(patch('A'), 404);
        await click(RESCUE);
        await reply(posts()[0], node('N'));
        expect(sentText(patch('N'))).toContain('rescatame más');
      });

      it('si la sesión vence y la creación termina bien, el texto va a esa nota y no a otra', async () => {
        await lose();
        await click(RESCUE);
        const [post] = posts();
        TestBed.inject(NodesService).load();
        await fail(get('/api/nodes'), 401);
        await expectUrl('/login');
        await reply(post, node('N', { title: 'Nota A' }));
        expect(patches('N')).toHaveLength(0);

        await login(tokenFor('u1', 2));
        await reply(get('/api/nodes'), [node('B'), node('N')]);
        expect(sentText(patch('N'))).toContain('rescatame');
        expect(patches('A')).toHaveLength(0);
        expect(hasButton()).toBe(false);
      });

      it('se puede descartar, con confirmación', async () => {
        await lose();
        await click('Descartar');
        expect(editor().getText()).toBe('rescatame');
        await click(byText('Descartar', root.querySelector('app-confirm-modal')!));
        expect(root.querySelector('app-editor')).toBeNull();
        expect(root.querySelector('app-notices')!.textContent!.trim()).toBe('');
        expect(root.querySelector('app-tree')!.textContent).not.toContain('Nota A');
      });
    });

    it('descartar una carpeta que ya no existe vuelve a pedir la lista', async () => {
      await start([node('F', { type: 'folder' }), node('C', { parentId: 'F' })]);
      const nodesService = TestBed.inject(NodesService);
      TestBed.inject(AutosaveService).rename(nodesService.byId('F')!, 'Otra');
      await fail(patch('F'), 404);
      await click('Descartar');
      await click(byText('Descartar', root.querySelector('app-confirm-modal')!));
      await reply(get('/api/nodes'), []);
      expect(root.querySelector('app-tree')!.textContent).not.toContain('Nota C');
    });

    describe('si el contenido supera el máximo', () => {
      const titleInput = () => root.querySelector<HTMLInputElement>('main input:not([type=file])')!;
      async function typeTitle(value: string) {
        titleInput().value = value;
        titleInput().dispatchEvent(new Event('input'));
        titleInput().dispatchEvent(new Event('blur'));
        await tick();
      }
      async function tooLarge() {
        await start([node('A')]);
        await openNote('A');
        await type('enorme');
        await tick(800);
        await fail(patch('A'), 413);
      }

      it('el título se guarda igual y el contenido sigue avisado, sin reenviarse', async () => {
        await tooLarge();
        await typeTitle('Uno');
        const req = patch('A');
        expect(req.request.body).toEqual({ title: 'Uno' });
        await save(req, 'A');
        await tick(5000);
        expect(patches('A')).toHaveLength(0);
        expect(root.textContent).toContain('No se pudo guardar "Uno". Supera el máximo');
        expect(root.querySelector('app-tree')!.textContent).toContain('Uno');
        expect(editor().getText()).toBe('enorme');

        // al achicarla se manda de nuevo
        editor().commands.setContent('chica', { emitUpdate: true });
        await tick(800);
        const smaller = patch('A');
        expect(sentText(smaller)).toContain('chica');
        await save(smaller, 'A');
        expect(root.textContent).not.toContain('Supera el máximo');
      });

      it('si viajaban juntos, el título sale solo después del rechazo', async () => {
        await start([node('A')]);
        await openNote('A');
        await type('enorme');
        await typeTitle('Uno');
        const both = patch('A');
        expect(Object.keys(both.request.body).sort()).toEqual(['content', 'title']);
        await fail(both, 413);
        const alone = patch('A');
        expect(alone.request.body).toEqual({ title: 'Uno' });
        await save(alone, 'A');
        await tick(5000);
        expect(patches('A')).toHaveLength(0);
        expect(root.textContent).toContain('Supera el máximo');
      });

      it('si también falla el título, no se pierde nada ni entra en un bucle', async () => {
        await tooLarge();
        await typeTitle('Uno');
        await fail(patch('A'), 500);
        await tick(5000);
        expect(patches('A')).toHaveLength(0);
        expect(editor().getText()).toBe('enorme');

        await click('Reintentar');
        await save(patch('A'), 'A');
        expect(root.textContent).toContain('Supera el máximo');
        await click('Reintentar'); // a pedido, sí se vuelve a probar el contenido
        expect(sentText(patch('A'))).toContain('enorme');
      });
    });

    it('muestra que está guardando antes de salir', async () => {
      await start([node('A')]);
      await openNote('A');
      await type('x');
      await logout();
      expect(root.textContent).toContain('Guardando antes de salir');
      await save(patch('A'), 'A');
      await expectUrl('/login');
      expect(root.textContent).not.toContain('Guardando antes de salir');
    });

    it('avisa al cerrar la pestaña solo si hay algo sin guardar', async () => {
      await start([node('A')]);
      const close = () => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      };
      expect(close()).toBe(false);
      await openNote('A');
      await type('x');
      expect(close()).toBe(true);
      await save(patch('A'), 'A');
      expect(close()).toBe(false);
    });
  });

  describe('sesión vencida', () => {
    async function expireWhileSaving() {
      await start([node('A')]);
      await openNote('A');
      await type('sin guardar');
      await tick(800);
      await fail(patch('A'), 401);
      await expectUrl('/login');
    }

    it('lleva al login con un mensaje y guarda lo pendiente al volver a entrar', async () => {
      await expireWhileSaving();
      expect(localStorage.getItem('forja_token')).toBeNull();
      expect(root.textContent).toContain('Tu sesión venció');
      expect(root.textContent).toContain('Quedaron cambios sin guardar');

      const fresh = tokenFor('u1', 2);
      await login(fresh);
      const req = patch('A');
      expect(sentText(req)).toContain('sin guardar');
      expect(req.request.headers.get('Authorization')).toBe(`Bearer ${fresh}`);

      // la lista pedida antes de ese guardado llega después, con el contenido viejo
      const stale = node('A');
      await save(req, 'A');
      await reply(get('/api/nodes'), [stale]);
      await openNote('A');
      expect(editor().getText()).toBe('sin guardar');
    });

    it('no manda los cambios de una cuenta con la sesión de otra', async () => {
      await expireWhileSaving();
      await login(tokenFor('u2', 1));
      await reply(get('/api/nodes'), []);
      await tick(5000);
      http.expectNone((r) => r.method === 'PATCH');
    });

    it('lo pendiente de otra cuenta no cuenta como propio ni demora la salida', async () => {
      await start([node('A')]);
      await openNote('A');
      await type('de u1');
      await tick(800);
      patch('A'); // queda colgado
      http
        .match((r) => r.url.endsWith('/api/nodes'))
        .forEach(() => expect.unreachable('no debería haber listas en vuelo'));
      await contextMenu('Nota A', 'Eliminar');
      await click('Mover a la papelera');
      await fail(
        http.expectOne((r) => r.method === 'DELETE'),
        401,
      );
      await expectUrl('/login');

      await login(tokenFor('u2'));
      await fail(get('/api/nodes'), 401);
      await expectUrl('/login');
      expect(root.textContent).toContain('Tu sesión venció');
      expect(root.textContent).not.toContain('Quedaron cambios sin guardar');

      await login(tokenFor('u2', 2));
      await reply(get('/api/nodes'), []);
      await logout();
      await expectUrl('/login');
      // pero cerrar la pestaña los perdería
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });

    it('cierra los diálogos abiertos, y "Salir igual" ya no puede descartar nada', async () => {
      await start([node('A'), node('B')]);
      await openNote('A');
      await type('importante');
      await logout();
      await fail(patch('A'), 500);
      const confirm = TestBed.inject(ConfirmService).config()!;
      TestBed.inject(ModalService).open({ title: 'm', placeholder: '', onConfirm: () => {} });
      TestBed.inject(ContextMenuService).open(
        { ...node('B'), children: [] },
        new MouseEvent('contextmenu'),
      );
      TestBed.inject(NodesService).load();
      await fail(get('/api/nodes'), 401);
      await expectUrl('/login');
      for (const dialog of ['app-confirm-modal', 'app-modal', 'app-context-menu']) {
        expect(root.querySelector(dialog)!.textContent!.trim()).toBe('');
      }

      confirm.onConfirm();
      await login(tokenFor('u1', 2));
      expect(sentText(patch('A'))).toContain('importante');
    });

    it('vence también con cualquier otro pedido', async () => {
      await start([], '/trash');
      await fail(get('/trash/list'), 401);
      await expectUrl('/login');
      expect(root.textContent).toContain('Tu sesión venció');
    });

    it('un 401 tardío de la sesión anterior no cierra la nueva y se reintenta', async () => {
      await start([node('A'), node('B')]);
      await openNote('A');
      await type('de A');
      await openNote('B');
      const late = patch('A');
      await type('de B');
      await tick(800);
      await fail(patch('B'), 401);
      await expectUrl('/login');
      const fresh = tokenFor('u1', 2);
      await login(fresh);
      expect(sentText(patch('B'))).toContain('de B');

      await fail(late, 401);
      expect(router.url).toBe('/');
      const again = patch('A');
      expect(again.request.headers.get('Authorization')).toBe(`Bearer ${fresh}`);
    });

    it('la contraseña incorrecta sigue mostrando su propio mensaje', async () => {
      await expireWhileSaving();
      await fail(await login(''), 401);
      expect(root.textContent).toContain('Email o contraseña incorrectos');
      expect(root.textContent).not.toContain('Tu sesión venció');
      expect(router.url).toBe('/login');
    });
  });

  it('el diálogo de confirmación se maneja con el teclado', async () => {
    await start([node('A')]);
    const opener = byText('Carpeta');
    opener.focus();
    await contextMenu('Nota A', 'Eliminar');

    const dialog = root.querySelector<HTMLElement>('app-confirm-modal [role=dialog]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const label = document.getElementById(dialog.getAttribute('aria-labelledby')!);
    expect(label!.textContent).toBe('Eliminar nota');
    const cancel = byText('Cancelar', dialog);
    const accept = byText('Mover a la papelera', dialog);
    expect(document.activeElement).toBe(cancel);

    const press = async (key: string, shiftKey = false) => {
      const event = new KeyboardEvent('keydown', {
        key,
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      document.activeElement!.dispatchEvent(event);
      await tick();
      return event.defaultPrevented;
    };
    await press('Tab', true);
    expect(document.activeElement).toBe(accept);
    await press('Tab');
    expect(document.activeElement).toBe(cancel);
    expect(await press('Tab')).toBe(false); // en el medio, el orden normal

    await press('Escape');
    expect(root.querySelector('app-confirm-modal [role=dialog]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    http.expectNone((r) => r.method === 'DELETE');
  });
});
