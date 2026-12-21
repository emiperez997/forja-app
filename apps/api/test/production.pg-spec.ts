import { spawn } from 'child_process';
import { readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Client } from 'pg';
import { createTempDatabase, serverUrl } from './temp-database';

const API = join(__dirname, '..');
const { scripts } = JSON.parse(
  readFileSync(join(API, 'package.json'), 'utf8'),
) as { scripts: Record<string, string> };

/** Según el momento llega el corte, o la falla del rollback que le sigue. */
const LOST_CONNECTION = /code=(57P01|CONNECTION_TERMINATED|ECONNRESET|EPIPE)/;

/**
 * Lo que se despliega: el resultado de `pnpm run build`, con los mismos comandos
 * de package.json. Corre en otra carpeta para que no levante el .env local.
 */
function run(script: 'start:prod' | 'migrate:prod', env: NodeJS.ProcessEnv) {
  const [, file] = scripts[script].split(' ');
  const child = spawn(process.execPath, [join(API, file)], {
    cwd: tmpdir(),
    env: { PATH: process.env.PATH, ...env },
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const exit = new Promise<number | null>((resolve) =>
    child.once('exit', resolve),
  );
  return { child, exit, output: () => output };
}

(serverUrl ? describe : describe.skip)('Build de producción', () => {
  let database: Awaited<ReturnType<typeof createTempDatabase>>;

  beforeAll(async () => {
    database = await createTempDatabase();
  });
  afterAll(() => database?.drop());

  it('migrate:prod aplica las migraciones, y repetirlo no rompe nada', async () => {
    for (let i = 0; i < 2; i++) {
      const migration = run('migrate:prod', { DATABASE_URL: database.url });
      expect([await migration.exit, migration.output()]).toEqual([
        0,
        expect.stringContaining('Migraciones al día'),
      ]);
    }
    const client = new Client({ connectionString: database.url });
    await client.connect();
    const { rows } = await client.query('select deleted_at from nodes');
    await client.end();
    expect(rows).toEqual([]);
  }, 30_000);

  it('migrate:prod informa el error si se corta a la mitad, y se puede repetir', async () => {
    // deja pendiente la última migración
    const client = new Client({ connectionString: database.url });
    await client.connect();
    await client.query('alter table nodes drop column deleted_at');
    await client.query(
      `delete from drizzle.__drizzle_migrations
        where id = (select max(id) from drizzle.__drizzle_migrations)`,
    );
    await client.end();

    const migrateOnce = async () => {
      const migration = run('migrate:prod', { DATABASE_URL: database.url });
      return { exit: await migration.exit, output: migration.output() };
    };
    // en modo share se puede leer pero no anotar: se frena dentro de la transacción
    const cut = await cutWhileWaiting(
      'drizzle.__drizzle_migrations in share mode',
      migrateOnce,
    );
    expect(cut.exit).toBe(1);
    expect(cut.output).toContain('No se pudieron aplicar');
    expect(cut.output).toMatch(LOST_CONNECTION);
    expect(cut.output).not.toContain('Unhandled');
    expect(await migrateOnce()).toMatchObject({ exit: 0 });
  }, 30_000);

  /**
   * Toma el bloqueo `lock`, ejecuta `action` y, cuando una conexión queda esperando el
   * bloqueo, la corta desde el servidor.
   */
  async function cutWhileWaiting<T>(lock: string, action: () => Promise<T>) {
    const locker = new Client({ connectionString: database.url });
    // aparte: adentro de una transacción pg_stat_activity no se actualiza
    const observer = new Client({ connectionString: database.url });
    await locker.connect();
    await observer.connect();
    try {
      await locker.query('begin');
      await locker.query(`lock table ${lock}`);
      const result = action();
      let cut = 0;
      for (let i = 0; i < 100 && !cut; i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const { rowCount } = await observer.query(
          `select pg_terminate_backend(pid) from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
        );
        cut = rowCount ?? 0;
      }
      expect(cut).toBe(1);
      return await result;
    } finally {
      await locker.end();
      await observer.end();
    }
  }

  /** Arranca la API con la configuración completa y espera a que responda. */
  async function startServer() {
    const PORT = '18733';
    const server = run('start:prod', {
      NODE_ENV: 'production',
      PORT,
      DATABASE_URL: database.url,
      JWT_SECRET: 'solo-para-tests-'.repeat(3),
      CORS_ORIGINS: 'https://forja.example.com',
      TRUST_PROXY: '1',
      CLOUDINARY_CLOUD_NAME: 'x',
      CLOUDINARY_API_KEY: 'x',
      CLOUDINARY_API_SECRET: 'x',
    });
    const call = (method: string, path: string, body?: object, token = '') =>
      fetch(`http://127.0.0.1:${PORT}/api${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
    const stop = async () => {
      server.child.kill();
      await server.exit;
    };

    let status = 0;
    for (let i = 0; i < 100 && !status; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      status = await call('GET', '/health').then(
        (res) => res.status,
        () => 0,
      );
    }
    if (status !== 200) {
      await stop();
      throw new Error(`La API no arrancó:\n${server.output()}`);
    }
    return { ...server, call, stop };
  }

  it('start:prod arranca, y sigue andando si la base corta las conexiones', async () => {
    const server = await startServer();
    try {
      // la base corta las conexiones que la API tiene abiertas sin usar
      const login = async () => {
        const body = { email: 'x@test.com', password: 'x' };
        return (await server.call('POST', '/auth/login', body)).status;
      };
      expect(await login()).toBe(401);
      const client = new Client({ connectionString: database.url });
      await client.connect();
      const { rowCount } = await client.query(
        `select pg_terminate_backend(pid) from pg_stat_activity
          where datname = current_database() and pid <> pg_backend_pid()`,
      );
      await client.end();
      expect(rowCount).toBeGreaterThan(0);
      await new Promise((resolve) => setTimeout(resolve, 500));

      expect([server.child.exitCode, server.output()]).toEqual([
        null,
        expect.stringContaining('code=57P01'),
      ]);
      expect(server.output()).not.toContain('connectionParameters');
      expect(await login()).toBe(401);
    } finally {
      await server.stop();
    }
  }, 30_000);

  it('una conexión cortada en medio de un guardado da 500, y el siguiente anda', async () => {
    const server = await startServer();
    try {
      const account = { email: 'corte@test.com', password: 'secreta12' };
      const registered = await server.call('POST', '/auth/register', account);
      const { accessToken: token } = (await registered.json()) as {
        accessToken: string;
      };
      const note = { type: 'note', title: 'nota' };
      const created = await server.call('POST', '/nodes', note, token);
      const { id } = (await created.json()) as { id: string };
      const save = async (text: string) => {
        const content = { text };
        return (await server.call('PATCH', `/nodes/${id}`, { content }, token))
          .status;
      };

      expect(
        await cutWhileWaiting('nodes in access exclusive mode', () =>
          save('muy privado'),
        ),
      ).toBe(500);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect([server.child.exitCode, server.output()]).toEqual([
        null,
        expect.stringMatching(LOST_CONNECTION),
      ]);
      // el error se informa una sola vez, sin lo que se estaba guardando
      expect(server.output().match(/Error de la base/g)).toHaveLength(1);
      expect(server.output()).not.toContain('privado');
      expect(await save('otra vez')).toBe(200);
    } finally {
      await server.stop();
    }
  }, 30_000);

  it('start:prod no arranca si falta configuración, y dice cuál', async () => {
    const server = run('start:prod', { DATABASE_URL: database.url });
    expect(await server.exit).not.toBe(0);
    expect(server.output()).toContain('CORS_ORIGINS');
    expect(server.output()).toContain('JWT_SECRET');
    expect(server.output()).not.toContain(database.url);
  }, 30_000);
});
