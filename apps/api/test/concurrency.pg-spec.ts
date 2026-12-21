import type { NestExpressApplication } from '@nestjs/platform-express';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { join } from 'path';
import { Pool, type PoolClient } from 'pg';
import request from 'supertest';
import { App } from 'supertest/types';
import * as schema from '../src/db/schema';
import { createTempDatabase, serverUrl } from './temp-database';
import { startTestApp } from './test-app';

/** Carreras repetidas: una sola podría salir bien de casualidad. */
const ROUNDS = 25;

/**
 * El candado sobre la fila del usuario (NodesService.lockTree) con transacciones
 * paralelas de verdad, que PGlite no puede tener.
 */
(serverUrl ? describe : describe.skip)('Concurrencia en Postgres', () => {
  let dropDatabase: () => Promise<void>;
  let app: NestExpressApplication;
  let pool: Pool;
  let userId: string;
  let token: string;
  let userSeq = 0;

  beforeAll(async () => {
    const database = await createTempDatabase();
    dropDatabase = database.drop;
    pool = new Pool({ connectionString: database.url, max: 10 });
    const db = drizzle(pool, { schema });
    await migrate(db, {
      migrationsFolder: join(__dirname, '../src/db/migrations'),
    });
    app = await startTestApp(db);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await dropDatabase?.();
  });

  beforeEach(async () => {
    const email = `u${++userSeq}@test.com`;
    const res = await request(app.getHttpServer() as App)
      .post('/api/auth/register')
      .set('X-Forwarded-For', `10.0.0.${userSeq}`)
      .send({ email, password: 'secreta12' })
      .expect(201);
    token = (res.body as { accessToken: string }).accessToken;
    const found = await pool.query<{ id: string }>(
      'select id from users where email = $1',
      [email],
    );
    userId = found.rows[0].id;
  });

  // con `then` el pedido sale ya mismo, y no recién cuando alguien lo espera
  const call = (
    method: 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
  ): Promise<request.Response> =>
    request(app.getHttpServer() as App)
      [method](`/api/nodes${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body)
      .then((res) => res);

  async function create(type: 'folder' | 'note', parentId?: string) {
    const res = await call('post', '', { type, title: 'x', parentId });
    expect(res.status).toBe(201);
    return (res.body as { id: string }).id;
  }

  /** Cuántos nodos del usuario no se verían en el árbol. */
  async function broken() {
    const { rows } = await pool.query<{ cycles: number; hidden: number }>(
      `with recursive reachable as (
         select id from nodes where user_id = $1 and parent_id is null
         union
         select n.id from nodes n join reachable r on n.parent_id = r.id
       )
       select
         (select count(*)::int from nodes where user_id = $1
           and id not in (select id from reachable)) as cycles,
         (select count(*)::int from nodes child
           join nodes parent on parent.id = child.parent_id
           where child.user_id = $1 and child.deleted_at is null
             and parent.deleted_at is not null) as hidden`,
      [userId],
    );
    return rows[0];
  }

  /**
   * Otra transacción tiene el candado y hace `change`. Mientras tanto se manda
   * `pending`, que tiene que quedar esperando y ver el cambio cuando le toca.
   */
  async function whileLocked(
    change: (tx: PoolClient) => Promise<unknown>,
    pending: () => Promise<request.Response>,
  ) {
    const tx = await pool.connect();
    try {
      await tx.query('begin');
      await tx.query('select id from users where id = $1 for no key update', [
        userId,
      ]);
      await change(tx);
      const response = pending();
      await waitForBlockedQuery();
      await tx.query('commit');
      return await response;
    } catch (error) {
      await tx.query('rollback');
      throw error;
    } finally {
      tx.release();
    }
  }

  async function waitForBlockedQuery() {
    for (let i = 0; i < 100; i++) {
      const { rowCount } = await pool.query(
        `select 1 from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
      );
      if (rowCount) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('El pedido no esperó el candado del usuario');
  }

  it('un movimiento espera al cruzado y se rechaza en vez de armar un ciclo', async () => {
    const [a, b] = [await create('folder'), await create('folder')];
    const res = await whileLocked(
      (tx) => tx.query('update nodes set parent_id = $1 where id = $2', [a, b]),
      () => call('patch', `/${a}`, { parentId: b }),
    );
    expect(res.status).toBe(400);
    expect(await broken()).toEqual({ cycles: 0, hidden: 0 });
  });

  it.each([
    ['crear', (folder: string) => ({ path: '', body: { parentId: folder } })],
    [
      'mover',
      (folder: string, note: string) => ({
        path: `/${note}`,
        body: { parentId: folder },
      }),
    ],
  ])(
    '%s adentro de una carpeta que se está borrando se rechaza',
    async (_name, build) => {
      const [folder, note] = [await create('folder'), await create('note')];
      const { path, body } = build(folder, note);
      const res = await whileLocked(
        (tx) =>
          tx.query('update nodes set deleted_at = now() where id = $1', [
            folder,
          ]),
        () =>
          path
            ? call('patch', path, body)
            : call('post', '', { type: 'note', title: 'x', ...body }),
      );
      expect(res.status).toBe(400);
      expect(await broken()).toEqual({ cycles: 0, hidden: 0 });
    },
  );

  it('borrar una carpeta se lleva lo que se le está agregando', async () => {
    const folder = await create('folder');
    const res = await whileLocked(
      (tx) =>
        tx.query(
          `insert into nodes (user_id, parent_id, type, title)
            values ($1, $2, 'note', 'recién creada')`,
          [userId, folder],
        ),
      () => call('delete', `/${folder}`),
    );
    expect(res.status).toBe(200);
    expect(await broken()).toEqual({ cycles: 0, hidden: 0 });
  });

  it('de dos movimientos cruzados a la vez entra siempre uno solo', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [a, b] = [await create('folder'), await create('folder')];
      const results = await Promise.all([
        call('patch', `/${a}`, { parentId: b }),
        call('patch', `/${b}`, { parentId: a }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    }
    expect(await broken()).toEqual({ cycles: 0, hidden: 0 });
  }, 30_000);

  it('borrar mientras se crea y se mueve adentro nunca esconde una nota', async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [folder, note] = [await create('folder'), await create('note')];
      const [removed, ...others] = await Promise.all([
        call('delete', `/${folder}`),
        call('post', '', { type: 'note', title: 'x', parentId: folder }),
        call('patch', `/${note}`, { parentId: folder }),
      ]);
      expect(removed.status).toBe(200);
      for (const { status } of others)
        expect([200, 201, 400]).toContain(status);
    }
    expect(await broken()).toEqual({ cycles: 0, hidden: 0 });
  }, 30_000);

  it('dos registros simultáneos con el mismo email: uno entra y el otro da 409', async () => {
    for (let i = 0; i < 5; i++) {
      const register = () =>
        request(app.getHttpServer() as App)
          .post('/api/auth/register')
          .set('X-Forwarded-For', `10.0.1.${i}`)
          .send({ email: `carrera${i}@test.com`, password: 'secreta12' })
          .then((res) => res.status);
      const statuses = await Promise.all([register(), register()]);
      expect(statuses.sort()).toEqual([201, 409]);
    }
  });
});
