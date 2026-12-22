import { spawn } from 'child_process';
import { readFileSync } from 'fs';
import { connect } from 'net';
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

  it('migrate:prod avisa si DATABASE_URL no es una URL, sin mostrarla', async () => {
    const migration = run('migrate:prod', { DATABASE_URL: 'clave-mal-pegada' });
    expect(await migration.exit).toBe(1);
    expect(migration.output()).toContain('tiene que ser una URL postgresql://');
    expect(migration.output()).not.toContain('clave-mal-pegada');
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

  it('con SIGTERM termina el guardado en curso antes de salir', async () => {
    const server = await startServer();
    const locker = new Client({ connectionString: database.url });
    await locker.connect();
    try {
      const account = { email: 'sigterm@test.com', password: 'secreta12' };
      const registered = await server.call('POST', '/auth/register', account);
      const { accessToken: token } = (await registered.json()) as {
        accessToken: string;
      };
      const note = { type: 'note', title: 'nota' };
      const created = await server.call('POST', '/nodes', note, token);
      const { id } = (await created.json()) as { id: string };

      // el guardado queda esperando este bloqueo, y en el medio llega el SIGTERM
      await locker.query('begin');
      await locker.query('select 1 from nodes where id = $1 for update', [id]);
      const content = { text: 'a salvo' };
      const save = server.call('PATCH', `/nodes/${id}`, { content }, token);
      await new Promise((resolve) => setTimeout(resolve, 500));
      server.child.kill('SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 500));
      await expect(server.call('GET', '/health')).rejects.toThrow();
      expect(server.child.exitCode ?? server.child.signalCode).toBeNull();

      await locker.query('commit');
      const saved = await save;
      expect(saved.status).toBe(200);
      expect(saved.headers.get('connection')).toBe('close');
      const exited = Promise.race([
        server.exit.then(() => 'salió'),
        new Promise((resolve) => setTimeout(resolve, 15_000, 'sigue vivo')),
      ]);
      expect(await exited).toBe('salió');
      const { rows } = await locker.query(
        'select content from nodes where id = $1',
        [id],
      );
      expect(rows).toEqual([{ content }]);
    } finally {
      await locker.end();
      server.child.kill('SIGKILL');
    }
  }, 30_000);

  it('con SIGTERM contesta y cierra una conexión que se sigue usando', async () => {
    const server = await startServer();
    const socket = connect(18733, '127.0.0.1');
    socket.on('error', () => {});
    const request = 'GET /api/health HTTP/1.1\r\nHost: x\r\n\r\n';
    const responses: string[] = [];
    // el cliente sigue usando la conexión mientras se lo permitan
    socket.on('data', (data) => {
      responses.push(data.toString());
      if (socket.writable) socket.write(request);
    });
    try {
      // el SIGTERM llega con el primer pedido a medio recibir
      socket.write(request.slice(0, 20));
      await new Promise((resolve) => setTimeout(resolve, 500));
      const start = Date.now();
      server.child.kill('SIGTERM');
      await new Promise((resolve) => setTimeout(resolve, 500));
      socket.write(request.slice(20));
      // si no sale, se mata acá: el test falla sin dejar el servidor colgado
      const kill = setTimeout(() => server.child.kill('SIGKILL'), 45_000);
      await server.exit;
      clearTimeout(kill);
      // mucho antes del plazo máximo: no hizo falta cortar nada
      expect(Date.now() - start).toBeLessThan(5_000);
      expect(responses).toHaveLength(1);
      expect(responses[0]).toContain('200 OK');
      expect(responses[0]).toContain('Connection: close');
    } finally {
      socket.destroy();
      server.child.kill('SIGKILL');
    }
  }, 60_000);

  it('con SIGTERM no espera para siempre a un pedido a medio mandar', async () => {
    const server = await startServer();
    const socket = connect(18733, '127.0.0.1');
    socket.on('error', () => {});
    try {
      socket.write(
        'POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{',
      );
      await new Promise((resolve) => setTimeout(resolve, 500));
      const start = Date.now();
      server.child.kill('SIGTERM');
      // si no sale, se mata acá: el test falla sin dejar el servidor colgado
      const kill = setTimeout(() => server.child.kill('SIGKILL'), 45_000);
      await server.exit;
      clearTimeout(kill);
      const seconds = (Date.now() - start) / 1000;
      // da tiempo a un guardado lento, y sale antes de los 40 s de Railway
      expect(seconds).toBeGreaterThan(25);
      expect(seconds).toBeLessThan(35);
      expect(server.output()).toContain(
        'El cierre no terminó a los 30 s (1 pedidos pendientes)',
      );
    } finally {
      socket.destroy();
      server.child.kill('SIGKILL');
    }
  }, 60_000);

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
