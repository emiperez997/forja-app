import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { configureApp } from '../src/app.setup';
import { DB_PROVIDER, type DrizzleDB } from '../src/db/db.module';
import { nodes } from '../src/db/schema';
import { createTestDb } from './test-db';

interface NodeBody {
  id: string;
  parentId: string | null;
  title: string;
  content: unknown;
  deletedAt: string | null;
}
interface TrashBody extends NodeBody {
  itemCount: number;
}

describe('API (e2e)', () => {
  let app: NestExpressApplication;
  let db: DrizzleDB;
  let queries: string[];
  let closeDb: () => Promise<void>;
  let token: string;
  let userSeq = 0;

  beforeAll(async () => {
    process.env.JWT_SECRET = 'secreto-solo-para-tests';
    const testDb = await createTestDb();
    db = testDb.db;
    queries = testDb.queries;
    closeDb = testDb.close;

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DB_PROVIDER)
      .useValue(db)
      .compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    // escuchando de verdad: con pedidos en paralelo supertest necesita un puerto fijo
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
    await closeDb?.();
  });

  beforeEach(async () => {
    token = await register();
  });

  const server = () => app.getHttpServer() as App;

  async function register(): Promise<string> {
    const res = await request(server())
      .post('/api/auth/register')
      .send({ email: `user${++userSeq}@test.com`, password: 'secreta' })
      .expect(201);
    return (res.body as { accessToken: string }).accessToken;
  }

  function call(
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
    as = token,
  ) {
    const req = request(server())
      [method](`/api/nodes${path}`)
      .set('Authorization', `Bearer ${as}`);
    return body ? req.send(body) : req;
  }

  async function create(
    type: 'folder' | 'note',
    title: string,
    parentId?: string,
  ): Promise<string> {
    const res = await call('post', '', { type, title, parentId }).expect(201);
    return (res.body as NodeBody).id;
  }

  async function active() {
    const res = await call('get', '').expect(200);
    return res.body as NodeBody[];
  }
  const titles = (list: { title: string }[]) => list.map((n) => n.title).sort();

  async function trash() {
    const res = await call('get', '/trash/list').expect(200);
    return res.body as TrashBody[];
  }

  /** Reproduce lo que hacía el borrado viejo: marcar solo la carpeta. */
  const legacyTrash = (id: string) =>
    db.update(nodes).set({ deletedAt: new Date() }).where(eq(nodes.id, id));

  it('GET /api/ping responde y /api/nodes exige sesión', async () => {
    await request(server()).get('/api/ping').expect(200).expect('pong');
    await request(server()).get('/api/nodes').expect(401);
  });

  describe('papelera', () => {
    it('borrar una carpeta se lleva todo el subárbol y se restaura junto', async () => {
      const root = await create('folder', 'raiz');
      const sub = await create('folder', 'sub', root);
      const note = await create('note', 'nota', sub);
      await create('note', 'ajena');

      await call('delete', `/${root}`).expect(200);

      expect(titles(await active())).toEqual(['ajena']);
      // una sola entrada en la papelera, no una lista plana
      const listed = await trash();
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({ id: root, itemCount: 2 });

      await call('post', `/${root}/restore`).expect(201);
      const list = await active();
      expect(titles(list)).toEqual(['ajena', 'nota', 'raiz', 'sub']);
      expect(list.find((n) => n.id === note)?.parentId).toBe(sub);
      expect(await trash()).toEqual([]);
    });

    it('restaurar no revive lo que se había borrado por separado antes', async () => {
      const folder = await create('folder', 'carpeta');
      const before = await create('note', 'borrada antes', folder);
      await create('note', 'borrada junto', folder);
      await call('delete', `/${before}`).expect(200);
      await call('delete', `/${folder}`).expect(200);
      expect(titles(await trash())).toEqual(['borrada antes', 'carpeta']);

      await call('post', `/${folder}/restore`).expect(201);

      expect(titles(await active())).toEqual(['borrada junto', 'carpeta']);
      expect(titles(await trash())).toEqual(['borrada antes']);
      // y al restaurarla vuelve a su carpeta, que ya está activa
      await call('post', `/${before}/restore`).expect(201);
      expect((await active()).find((n) => n.id === before)?.parentId).toBe(
        folder,
      );
    });

    it('restaurar algo cuyo padre sigue en la papelera lo deja en la raíz', async () => {
      const folder = await create('folder', 'carpeta');
      const note = await create('note', 'nota', folder);
      await call('delete', `/${note}`).expect(200);
      await call('delete', `/${folder}`).expect(200);

      await call('post', `/${note}/restore`).expect(201);

      const list = await active();
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id: note, parentId: null });
    });

    it('volver a borrar algo que ya está en la papelera no rompe el grupo', async () => {
      const folder = await create('folder', 'carpeta');
      const note = await create('note', 'nota', folder);
      await call('delete', `/${folder}`).expect(200);
      await call('delete', `/${folder}`).expect(200);
      await call('delete', `/${note}`).expect(200);
      await call('post', `/${folder}/restore`).expect(201);
      expect(titles(await active())).toEqual(['carpeta', 'nota']);
    });

    it('eliminar para siempre borra la carpeta con su contenido', async () => {
      const folder = await create('folder', 'carpeta');
      const note = await create('note', 'nota', folder);
      await call('delete', `/${folder}`).expect(200);
      await call('delete', `/${folder}/permanent`).expect(200);
      await call('get', `/${note}`).expect(404);
      expect(await trash()).toEqual([]);
    });

    it('eliminar para siempre exige que esté en la papelera', async () => {
      const note = await create('note', 'nota');
      await call('delete', `/${note}/permanent`).expect(400);
      expect(titles(await active())).toEqual(['nota']);
    });

    it('eliminar para siempre nunca destruye notas activas (datos viejos)', async () => {
      const folder = await create('folder', 'carpeta');
      const sub = await create('folder', 'sub', folder);
      const note = await create('note', 'nota activa', sub);
      await legacyTrash(folder);

      await call('delete', `/${folder}/permanent`).expect(200);

      const list = await active();
      expect(titles(list)).toEqual(['nota activa', 'sub']);
      expect(list.find((n) => n.id === sub)?.parentId).toBeNull();
      expect(list.find((n) => n.id === note)?.parentId).toBe(sub);
    });

    it('eliminar una carpeta para siempre conserva lo borrado por separado', async () => {
      const folder = await create('folder', 'carpeta');
      const note = await create('note', 'aparte', folder);
      await call('delete', `/${note}`).expect(200);
      await call('delete', `/${folder}`).expect(200);
      await call('delete', `/${folder}/permanent`).expect(200);
      expect(titles(await trash())).toEqual(['aparte']);
      await call('post', `/${note}/restore`).expect(201);
      expect(titles(await active())).toEqual(['aparte']);
    });

    it('un autoguardado que llega después del borrado no se pierde', async () => {
      const folder = await create('folder', 'carpeta');
      const note = await create('note', 'nota', folder);
      await call('delete', `/${folder}`).expect(200);
      const content = { type: 'doc', content: [] };
      await call('patch', `/${note}`, { content }).expect(200);
      expect(await active()).toEqual([]);
      await call('post', `/${folder}/restore`).expect(201);
      expect((await active()).find((n) => n.id === note)?.content).toEqual(
        content,
      );
    });

    it('cada borrado tiene una marca posterior a las anteriores, aunque el reloj atrase', async () => {
      const folder = await create('folder', 'carpeta');
      const note = await create('note', 'nota', folder);
      await call('delete', `/${note}`).expect(200);
      await db
        .update(nodes)
        .set({ deletedAt: sql`'2999-01-01 00:00:00.000001'::timestamp` })
        .where(eq(nodes.id, note));

      await call('delete', `/${folder}`).expect(200);

      const [row] = await db
        .select({ stamp: sql<string>`${nodes.deletedAt}::text` })
        .from(nodes)
        .where(eq(nodes.id, folder));
      expect(row.stamp).toBe('2999-01-01 00:00:00.000002');
      expect(titles(await trash())).toEqual(['carpeta', 'nota']);
    });

    it('restaura en la raíz si el padre es de otra persona (datos viejos)', async () => {
      const other = await register();
      const foreign = (
        await call('post', '', { type: 'folder', title: 'ajena' }, other)
      ).body as NodeBody;
      const note = await create('note', 'nota');
      await db
        .update(nodes)
        .set({ parentId: foreign.id })
        .where(eq(nodes.id, note));
      await call('delete', `/${note}`).expect(200);

      await call('post', `/${note}/restore`).expect(201);
      expect(await active()).toEqual([
        expect.objectContaining({ id: note, parentId: null }),
      ]);
    });

    it('no deja tocar nodos de otra persona', async () => {
      const folder = await create('folder', 'mía');
      const other = await register();
      await call('delete', `/${folder}`, undefined, other).expect(404);
      await call('post', `/${folder}/restore`, undefined, other).expect(404);
      await call('delete', `/${folder}/permanent`, undefined, other).expect(
        404,
      );
      expect(titles(await active())).toEqual(['mía']);
    });
  });

  describe('mover y crear', () => {
    it('rechaza mover una carpeta adentro de sí misma o de un descendiente', async () => {
      const a = await create('folder', 'a');
      const b = await create('folder', 'b', a);
      const c = await create('folder', 'c', b);
      await call('patch', `/${a}`, { parentId: a }).expect(400);
      await call('patch', `/${a}`, { parentId: b }).expect(400);
      await call('patch', `/${a}`, { parentId: c }).expect(400);
      expect((await active()).find((n) => n.id === a)?.parentId).toBeNull();
    });

    it('permite movimientos válidos, incluso a la raíz', async () => {
      const a = await create('folder', 'a');
      const b = await create('folder', 'b', a);
      const note = await create('note', 'nota', a);
      await call('patch', `/${note}`, { parentId: b }).expect(200);
      await call('patch', `/${b}`, { parentId: null }).expect(200);
      const list = await active();
      expect(list.find((n) => n.id === note)?.parentId).toBe(b);
      expect(list.find((n) => n.id === b)?.parentId).toBeNull();
    });

    // PGlite tiene una sola conexión, así que estos dos pedidos corren en serie:
    // esto NO prueba la concurrencia. Que el candado se pida lo cubre el test de
    // abajo; que alcance con transacciones paralelas hay que verlo en un Postgres real.
    it('de dos movimientos cruzados seguidos, el segundo se rechaza', async () => {
      const a = await create('folder', 'a');
      const b = await create('folder', 'b');
      const results = await Promise.all([
        call('patch', `/${a}`, { parentId: b }),
        call('patch', `/${b}`, { parentId: a }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    });

    it('todo cambio de estructura bloquea al usuario antes de mirar los nodos', async () => {
      const folder = await create('folder', 'carpeta');
      const note = await create('note', 'nota');
      const operations = {
        mover: () => call('patch', `/${note}`, { parentId: folder }),
        crear: () =>
          call('post', '', { type: 'note', title: 'x', parentId: folder }),
        borrar: () => call('delete', `/${folder}`),
        restaurar: () => call('post', `/${folder}/restore`),
        'borrar otra vez': () => call('delete', `/${folder}`),
        'eliminar para siempre': () => call('delete', `/${folder}/permanent`),
      };
      for (const [name, run] of Object.entries(operations)) {
        queries.length = 0;
        expect((await run()).status).toBeLessThan(300);
        const lock = queries.findIndex((q) =>
          /from "users".*for no key update/.test(q),
        );
        const firstNodesQuery = queries.findIndex((q) => /\bnodes\b/.test(q));
        expect([name, lock >= 0 && lock < firstNodesQuery]).toEqual([
          name,
          true,
        ]);
      }
    });

    it('valida la carpeta destino al crear y al mover', async () => {
      const note = await create('note', 'nota');
      const movable = await create('note', 'otra');
      const trashed = await create('folder', 'en papelera');
      await call('delete', `/${trashed}`).expect(200);
      const other = await register();
      const foreign = (
        await call('post', '', { type: 'folder', title: 'ajena' }, other)
      ).body as NodeBody;
      const missing = '00000000-0000-4000-8000-000000000000';

      for (const parentId of [note, trashed, foreign.id, missing]) {
        await call('patch', `/${movable}`, { parentId }).expect(400);
        await call('post', '', { type: 'note', title: 'x', parentId }).expect(
          400,
        );
      }
      expect(titles(await active())).toEqual(['nota', 'otra']);
    });

    it('no deja mover algo que está en la papelera', async () => {
      const folder = await create('folder', 'carpeta');
      const note = await create('note', 'nota');
      await call('delete', `/${note}`).expect(200);
      await call('patch', `/${note}`, { parentId: folder }).expect(400);
    });
  });

  describe('tamaño de las notas', () => {
    const contentOf = (chars: number) => ({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'a'.repeat(chars) }],
        },
      ],
    });

    it('guarda notas de más de 100 KB', async () => {
      const note = await create('note', 'larga');
      const content = contentOf(4 * 1024 * 1024);
      await call('patch', `/${note}`, { content }).expect(200);
      const res = await call('get', `/${note}`).expect(200);
      expect((res.body as NodeBody).content).toEqual(content);
    });

    it('por encima de 5 MB responde 413, legible desde el navegador', async () => {
      const note = await create('note', 'enorme');
      const res = await call('patch', `/${note}`, {
        content: contentOf(5 * 1024 * 1024),
      }).set('Origin', 'http://localhost:4200');
      expect(res.status).toBe(413);
      // sin este header el navegador ve un error de red y no el 413
      expect(res.headers['access-control-allow-origin']).toBe('*');
    });
  });
});
