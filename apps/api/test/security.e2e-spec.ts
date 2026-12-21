import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConsoleLogger } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { v2 as cloudinary } from 'cloudinary';
import { sql } from 'drizzle-orm';
import { type AddressInfo, connect } from 'net';
import request from 'supertest';
import { App } from 'supertest/types';
import type { DrizzleDB } from '../src/db/db.module';
import { users } from '../src/db/schema';
import { startTestApp } from './test-app';
import { createTestDb } from './test-db';

const WEB = 'http://localhost:4200';
const PASSWORD = 'secreta12';

// Varias pruebas hacen más de 10 ingresos, y cada uno calcula un bcrypt: con la
// máquina ocupada llegan a 5 s. Por eso testTimeout es más alto en jest-e2e.json.
describe('Seguridad (e2e)', () => {
  let app: NestExpressApplication;
  let db: DrizzleDB;
  let closeDb: () => Promise<void>;
  let seq = 0;

  beforeAll(async () => {
    const testDb = await createTestDb();
    db = testDb.db;
    closeDb = testDb.close;
    app = await startTestApp(db);
  });

  afterAll(async () => {
    await app?.close();
    await closeDb?.();
  });

  afterEach(() => jest.restoreAllMocks());

  const server = () => app.getHttpServer() as App;
  const newIp = () => `10.1.${Math.floor(++seq / 250)}.${seq % 250}`;
  const newEmail = () => `persona${++seq}@test.com`;

  /** Pedido a /api/auth; si no se dice otra cosa, desde una IP nueva. */
  const auth = (
    path: 'login' | 'register',
    body: object | undefined,
    ip = newIp(),
  ) =>
    request(server())
      .post(`/api/auth/${path}`)
      .set('X-Forwarded-For', ip)
      .set('Origin', WEB)
      .send(body);

  const tokenOf = (res: request.Response) =>
    (res.body as { accessToken: string }).accessToken;

  async function newToken() {
    const body = { email: newEmail(), password: PASSWORD };
    return tokenOf(await auth('register', body).expect(201));
  }

  /** Una cuenta creada antes de que existieran las validaciones. */
  async function legacyUser(email: string, password: string) {
    const passwordHash = await bcrypt.hash(password, 10);
    await db.insert(users).values({ email, passwordHash });
  }

  /** Todo lo que llega a la consola mientras corre `action`. */
  async function logsOf(action: () => Promise<unknown>) {
    let logs = '';
    const capture = (chunk: string | Uint8Array) => {
      logs += chunk.toString();
      return true;
    };
    jest.spyOn(process.stdout, 'write').mockImplementation(capture);
    jest.spyOn(process.stderr, 'write').mockImplementation(capture);
    app.useLogger(new ConsoleLogger());
    try {
      await action();
    } finally {
      jest.restoreAllMocks();
    }
    return logs;
  }

  describe('registro', () => {
    it('guarda el email sin espacios y en minúsculas', async () => {
      const email = newEmail();
      const typed = `  ${email.toUpperCase()} `;
      await auth('register', { email: typed, password: PASSWORD }).expect(201);
      await auth('login', { email, password: PASSWORD }).expect(201);
      const stored = await db.select().from(users);
      expect(stored.map((u) => u.email)).toContain(email);
    });

    it.each([
      ['sin body', undefined],
      ['email inválido', { email: 'nada', password: PASSWORD }],
      ['email que no es texto', { email: { a: 1 }, password: PASSWORD }],
      [
        'email largo',
        { email: `${'a'.repeat(250)}@a.com`, password: PASSWORD },
      ],
      ['sin contraseña', { email: 'x@test.com' }],
      [
        'contraseña que no es texto',
        { email: 'x@test.com', password: 12345678 },
      ],
      ['7 caracteres', { email: 'x@test.com', password: '1234567' }],
      // 37 caracteres, pero 74 bytes: bcrypt ignoraría el final
      ['más de 72 bytes', { email: 'x@test.com', password: 'ñ'.repeat(37) }],
      [
        'medio emoji en el email',
        { email: 'a\ud83d@test.com', password: PASSWORD },
      ],
      [
        'medio emoji en el nombre',
        { email: 'x@test.com', password: PASSWORD, name: 'a\ud83d' },
      ],
      ['4 emojis', { email: 'x@test.com', password: '😀'.repeat(4) }],
      [
        'nombre con NUL',
        { email: 'x@test.com', password: PASSWORD, name: 'a\0' },
      ],
      [
        'nombre largo',
        { email: 'x@test.com', password: PASSWORD, name: 'a'.repeat(256) },
      ],
    ])('rechaza con 400: %s', async (_case, body) => {
      await auth('register', body).expect(400);
    });

    it('acepta justo 72 bytes', async () => {
      const body = { email: newEmail(), password: 'ñ'.repeat(36) };
      await auth('register', body).expect(201);
    });

    it('cuenta los caracteres igual que la web', async () => {
      for (const password of ['😀'.repeat(8), '❤\ufe0f'.repeat(4)]) {
        await auth('register', { email: newEmail(), password }).expect(201);
      }
    });

    it('un email repetido responde 409 sin detalles de la base', async () => {
      const email = newEmail();
      await auth('register', { email, password: PASSWORD }).expect(201);
      const res = await auth('register', {
        email: email.toUpperCase(),
        password: PASSWORD,
      }).expect(409);
      expect(res.body).toEqual({
        statusCode: 409,
        error: 'Conflict',
        message: 'Ese email ya está registrado',
      });
    });

    it('tampoco deja repetir el de una cuenta vieja con mayúsculas', async () => {
      const email = newEmail();
      await legacyUser(email.replace('p', 'P'), 'vieja1');
      await auth('register', { email, password: PASSWORD }).expect(409);
    });

    it('de dos registros simultáneos entra uno solo', async () => {
      const body = { email: newEmail(), password: PASSWORD };
      const results = await Promise.all([
        auth('register', body),
        auth('register', body),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    });
  });

  describe('ingreso', () => {
    it('las cuentas viejas entran con contraseña corta y email con mayúsculas', async () => {
      const email = `Vieja${++seq}@Test.com`;
      await legacyUser(email, '123456');
      for (const typed of [email, email.toLowerCase(), ` ${email} `]) {
        await auth('login', { email: typed, password: '123456' }).expect(201);
      }
    });

    it('un email viejo sin dominio completo sigue sirviendo', async () => {
      const body = { email: 'ana@casa', password: '123456' };
      await legacyUser(body.email, body.password);
      await auth('login', body).expect(201);
    });

    // toLowerCase de JS y lower() de Postgres no coinciden en estas letras
    it.each(['ÉLIDA', 'İNCİ', 'ΟΔΟΣ'])(
      'la cuenta vieja de %s entra con lo que escribió al registrarse, y no se duplica',
      async (name) => {
        const email = `${name}@Test.com`;
        await legacyUser(email, '123456');
        await auth('login', { email, password: '123456' }).expect(201);
        await auth('register', { email, password: PASSWORD }).expect(409);
      },
    );

    it.each(['a@127.0.0.1', 'ana@[127.0.0.1]', 'no-es-un-email'])(
      'no le exige formato al email de una cuenta vieja: %s',
      async (email) => {
        await legacyUser(email, '123456');
        await auth('login', { email, password: '123456' }).expect(201);
      },
    );

    it('una contraseña vieja de más de 72 bytes sigue sirviendo', async () => {
      const email = newEmail();
      await legacyUser(email, 'a'.repeat(100));
      const body = { email, password: 'a'.repeat(100) };
      await auth('login', body).expect(201);
    });

    it('si dos cuentas viejas solo difieren en mayúsculas, se entra a las dos', async () => {
      const lower = newEmail();
      const upper = lower.toUpperCase();
      await legacyUser(lower, 'igual-1');
      await legacyUser(upper, 'igual-1');
      const emailOf = async (email: string) => {
        const res = await auth('login', { email, password: 'igual-1' });
        const payload = tokenOf(res).split('.')[1];
        const json = Buffer.from(payload, 'base64url').toString();
        return (JSON.parse(json) as { email: string }).email;
      };
      expect(await emailOf(lower)).toBe(lower);
      expect(await emailOf(upper)).toBe(upper);
    });

    it('responde igual si el email no existe o si la contraseña está mal', async () => {
      const email = newEmail();
      await auth('register', { email, password: PASSWORD }).expect(201);
      const wrong = await auth('login', { email, password: 'otra-cosa' });
      const unknown = await auth('login', {
        email: 'nadie@test.com',
        password: 'otra-cosa',
      });
      expect(wrong.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(unknown.body).toEqual(wrong.body);
    });

    it.each([
      undefined,
      {},
      { email: 'x@test.com', password: ['a'] },
      { email: ' ', password: 'x' },
      { email: ['x@test.com'], password: 'x' },
      { email: 'a'.repeat(256), password: 'x' },
      { email: 'a\0@test.com', password: 'x' },
    ])('rechaza %j con 400', async (body) => {
      await auth('login', body).expect(400);
    });
  });

  describe('límite de intentos', () => {
    const wrong = { email: 'nadie@test.com', password: 'mala' };

    async function exhaustLogin(ip: string) {
      for (let i = 0; i < 10; i++) await auth('login', wrong, ip).expect(401);
    }

    it('después de 10 ingresos responde 429, legible desde el navegador', async () => {
      const ip = newIp();
      await exhaustLogin(ip);
      const res = await auth('login', wrong, ip).expect(429);
      expect(res.headers['access-control-allow-origin']).toBe(WEB);
      expect(res.headers['retry-after']).toBeDefined();
      // no afecta a otra IP ni al registro
      await auth('login', wrong).expect(401);
      await auth('register', { email: newEmail(), password: PASSWORD }, ip) //
        .expect(201);
    });

    it('inventar X-Forwarded-For no esquiva el límite', async () => {
      const ip = newIp();
      await exhaustLogin(ip);
      // el proxy agrega la IP real al final de lo que mandó el cliente
      await auth('login', wrong, `1.2.3.4, ${ip}`).expect(429);
    });

    it('sin proxy (TRUST_PROXY=0) X-Forwarded-For se ignora', async () => {
      app.set('trust proxy', 0);
      try {
        for (let i = 0; i < 10; i++) await auth('login', wrong).expect(401);
        await auth('login', wrong).expect(429);
      } finally {
        app.set('trust proxy', 1);
      }
    });

    it('limita los registros', async () => {
      const ip = newIp();
      for (let i = 0; i < 10; i++) await auth('register', {}, ip).expect(400);
      await auth('register', {}, ip).expect(429);
    });

    it('el autoguardado no tiene límite', async () => {
      const token = await newToken();
      const call = (method: 'post' | 'patch', path: string, title: string) =>
        request(server())
          [method](path)
          .set('Authorization', `Bearer ${token}`)
          .send({ title, type: 'note' });
      const created = await call('post', '/api/nodes', 'nota').expect(201);
      const { id } = created.body as { id: string };
      // más que cualquiera de los límites que hay (el mayor es 30 por minuto)
      for (let i = 0; i < 40; i++) {
        await call('patch', `/api/nodes/${id}`, `t${i}`).expect(200);
      }
    });
  });

  describe('headers', () => {
    it('manda los de seguridad y no dice qué servidor es', async () => {
      const { headers } = await request(server()).get('/api/health');
      expect(headers['x-powered-by']).toBeUndefined();
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['content-security-policy']).toBeDefined();
    });

    it('CORS solo para los orígenes configurados', async () => {
      const origins = async (origin: string) => {
        const res = await request(server())
          .get('/api/health')
          .set('Origin', origin);
        return res.headers['access-control-allow-origin'];
      };
      expect(await origins(WEB)).toBe(WEB);
      expect(await origins('https://otro.example.com')).toBeUndefined();
      expect(await origins(`${WEB}.example.com`)).toBeUndefined();
    });
  });

  describe('errores de la base', () => {
    it('un registro que falla no deja el email ni el hash en el log', async () => {
      const email = newEmail();
      await db.execute(
        sql`alter table users add constraint prueba check (name <> 'falla')`,
      );
      const logs = await logsOf(async () => {
        const res = await auth('register', {
          email,
          password: PASSWORD,
          name: 'falla',
        }).expect(500);
        expect(res.body).toEqual({
          statusCode: 500,
          message: 'Internal server error',
        });
      });
      await db.execute(sql`alter table users drop constraint prueba`);

      expect(logs).not.toContain(email);
      expect(logs).not.toContain('$2b$');
      expect(logs).not.toContain('falla');
      // y alcanza para saber qué pasó y dónde
      expect(logs).toContain('code=23514');
      expect(logs).toContain('constraint=prueba');
      expect(logs).toContain('table=users');
      expect(logs).toContain('AuthService.register');
    });

    it('guardar una nota que falla no deja el texto en el log', async () => {
      const token = await newToken();
      const send = (method: 'post' | 'patch', path: string, body: object) =>
        request(server())
          [method](path)
          .set('Authorization', `Bearer ${token}`)
          .send(body);
      const created = await send('post', '/api/nodes', {
        type: 'note',
        title: 'nota',
      }).expect(201);
      const { id } = created.body as { id: string };
      await db.execute(
        sql`alter table nodes add constraint prueba check (content is null)`,
      );
      const content = { text: 'muy privado\n    at falso (privado.ts:1:1)' };
      const logs = await logsOf(() =>
        send('patch', `/api/nodes/${id}`, { content }).expect(500),
      );
      await db.execute(sql`alter table nodes drop constraint prueba`);

      expect(logs).not.toContain('privado');
      expect(logs).toContain('constraint=prueba');
    });
  });

  describe('pedidos que no se pueden leer', () => {
    const SECRET = 'clave-privada';
    const post = (headers: Record<string, string>, body: string) =>
      request(server())
        .post('/api/auth/login')
        .set({ Origin: WEB, 'Content-Type': 'application/json', ...headers })
        .send(body);

    it.each([
      ['JSON cortado', 400, {}, `{"password":"${SECRET}"`],
      ['JSON que no es un objeto', 400, {}, `"${SECRET}"`],
      [
        'charset desconocido',
        415,
        { 'Content-Type': `application/json; charset=${SECRET}` },
        `{"password":"${SECRET}"}`,
      ],
      [
        'compresión desconocida',
        415,
        { 'Content-Encoding': SECRET },
        `{"password":"${SECRET}"}`,
      ],
      ['gzip roto', 400, { 'Content-Encoding': 'gzip' }, SECRET],
      ['demasiado grande', 413, {}, `{"password":"${SECRET.repeat(2000)}"}`],
    ])(
      '%s: responde %i y no deja el body en el log',
      async (name, status, headers, body) => {
        let res: request.Response | undefined;
        const logs = await logsOf(
          async () => (res = await post(headers, body)),
        );
        expect(res?.status).toBe(status);
        expect(res?.headers['access-control-allow-origin']).toBe(WEB);
        expect(logs.toLowerCase()).not.toContain(SECRET);
        // el JSON mal escrito Nest lo responde sin loguear nada
        if (name.startsWith('JSON')) return expect(logs).toBe('');
        // lo demás, una sola línea de aviso, sin stack
        expect(logs.trim().split('\n')).toHaveLength(1);
        expect(logs).toContain('WARN');
        expect(logs).toContain(`${status} en POST /api/auth/login`);
      },
    );

    it('un pedido que se corta a la mitad tampoco deja el body', async () => {
      const { port } = app.getHttpServer().address() as AddressInfo;
      const logs = await logsOf(async () => {
        const socket = connect(port, '127.0.0.1');
        socket.write(
          'POST /api/auth/login HTTP/1.1\r\nHost: x\r\nContent-Length: 999\r\n' +
            `Content-Type: application/json\r\n\r\n{"password":"${SECRET}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 300));
        socket.destroy();
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      expect(logs).not.toContain(SECRET);
      expect(logs).toContain('request.aborted');
      expect(logs.trim().split('\n')).toHaveLength(1);
    });
  });

  describe('tamaño de los pedidos', () => {
    const big = 'a'.repeat(20 * 1024);

    it('sin sesión el máximo es chico, y el 413 se puede leer', async () => {
      const res = await auth('login', { email: big, password: 'x' });
      expect(res.status).toBe(413);
      expect(res.headers['access-control-allow-origin']).toBe(WEB);
    });

    it('en nodos, solo guardar una nota admite más', async () => {
      const token = await newToken();
      const post = (path: string) =>
        request(server())
          .post(path)
          .set('Authorization', `Bearer ${token}`)
          .send({ type: 'note', title: 'nota', content: big });
      await post('/api/nodes').expect(413);
    });
  });

  describe('nodos', () => {
    let token: string;
    beforeAll(async () => {
      token = await newToken();
    });

    const call = (method: 'get' | 'post' | 'patch' | 'delete', path = '') =>
      request(server())
        [method](`/api/nodes${path}`)
        .set('Authorization', `Bearer ${token}`);

    it('un id mal formado responde 400 en todas las rutas', async () => {
      await call('get', '/no-es-uuid').expect(400);
      await call('patch', '/no-es-uuid').send({ title: 'x' }).expect(400);
      await call('delete', '/no-es-uuid').expect(400);
      await call('delete', '/no-es-uuid/permanent').expect(400);
      await call('post', '/no-es-uuid/restore').expect(400);
    });

    it('valida el título al crear y al editar', async () => {
      const created = await call('post')
        .send({ type: 'note', title: '  nota  ' })
        .expect(201);
      const { id, title } = created.body as { id: string; title: string };
      expect(title).toBe('nota');

      const variationSelectors = '\u2764\ufe0f'.repeat(128); // 256 en Postgres
      for (const bad of [
        '',
        '   ',
        'a'.repeat(256),
        variationSelectors,
        null,
      ]) {
        await call('post').send({ type: 'note', title: bad }).expect(400);
        await call('patch', `/${id}`).send({ title: bad }).expect(400);
      }
      await call('post').send({ type: 'note' }).expect(400);

      for (const good of ['a'.repeat(255), '😀'.repeat(255)]) {
        await call('patch', `/${id}`).send({ title: good }).expect(200);
      }
      // guardar solo el contenido no exige título
      await call('patch', `/${id}`).send({ content: {} }).expect(200);
    });
  });

  describe('datos que Postgres no acepta', () => {
    let token: string;
    let id: string;
    const call = (method: 'get' | 'post' | 'patch', path = '') =>
      request(server())
        [method](`/api/nodes${path}`)
        .set('Authorization', `Bearer ${token}`);

    beforeAll(async () => {
      token = await newToken();
      const created = await call('post').send({ type: 'note', title: 'nota' });
      id = (created.body as { id: string }).id;
    });

    const paragraph = (text: string) => ({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    });

    it.each([
      ['NUL en el título', { title: 'a\0b' }],
      ['medio emoji en el título', { title: 'a\ud83d' }],
      ['NUL en el contenido', { content: paragraph('a\0b') }],
      ['NUL en una clave', { content: { attrs: { 'a\0b': 1 } } }],
      ['contenido que es solo NUL', { content: '\0' }],
      ['medio emoji en el contenido', { content: paragraph('a\ud83d') }],
      ['posición fuera de rango', { position: 2 ** 31 }],
      ['posición negativa fuera de rango', { position: -(2 ** 31) - 1 }],
      ['posición null', { position: null }],
    ])('%s responde 400', async (_case, body) => {
      await call('patch', `/${id}`).send(body).expect(400);
    });

    it('acepta los extremos y lo que solo se parece a un NUL', async () => {
      for (const position of [2 ** 31 - 1, -(2 ** 31), 0]) {
        await call('patch', `/${id}`).send({ position }).expect(200);
      }
      const content = {
        ...paragraph('el texto \\u0000 y un 😀'),
        list: [1, [null]],
      };
      await call('patch', `/${id}`).send({ content }).expect(200);
      const res = await call('get', `/${id}`).expect(200);
      expect((res.body as { content: unknown }).content).toEqual(content);
    });

    it('valida la búsqueda', async () => {
      await call('get', '/search/query?q=a%00b').expect(400);
      await call('get', '/search/query?q=a&q=b').expect(400);
      await call('get', '/search/query').expect(200, []);
      await call('get', '/search/query?q=nota').expect(200);
    });
  });

  describe('subida de imágenes', () => {
    const PNG = Buffer.from('89504e470d0a1a0a00000000', 'hex');

    const upload = (token: string, file: Buffer, contentType = 'image/png') =>
      request(server())
        .post('/api/uploads/image')
        .set('Authorization', `Bearer ${token}`)
        .attach('file', file, { filename: 'foto.png', contentType });

    function mockCloudinary(error?: object) {
      jest.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation(((
        _options: object,
        done: (error?: object, result?: object) => void,
      ) => ({
        end: () => done(error, error ? undefined : { secure_url: 'https://x' }),
      })) as never);
    }

    it('mira el contenido y no el tipo que declara el cliente', async () => {
      mockCloudinary();
      const token = await newToken();
      await upload(token, PNG, 'application/octet-stream').expect(201);
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
      await upload(token, svg, 'image/png').expect(415);
      await upload(token, svg, 'image/svg+xml').expect(415);
      await upload(token, Buffer.alloc(0)).expect(415);
    });

    it('un archivo de más de 5 MB responde 413', async () => {
      const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
      await upload(await newToken(), big).expect(413);
    });

    it('un envío mal armado responde 400', async () => {
      const token = await newToken();
      const post = () =>
        request(server())
          .post('/api/uploads/image')
          .set('Authorization', `Bearer ${token}`);
      await post().expect(400);
      await post()
        .set('Content-Type', 'multipart/form-data; boundary=x')
        .send(
          '--x\r\nContent-Disposition: form-data; name="file"; filename="a"',
        )
        .expect(400);
    });

    it('una falla de Cloudinary responde 502 sin detalles', async () => {
      mockCloudinary({ http_code: 401, message: 'Invalid api_key 1234' });
      const res = await upload(await newToken(), PNG).expect(502);
      expect(JSON.stringify(res.body)).not.toMatch(/1234|api_key|cloudinary/i);
    });

    it('limita por usuario, no por IP', async () => {
      mockCloudinary();
      const [one, other] = [await newToken(), await newToken()];
      for (let i = 0; i < 30; i++) await upload(one, PNG).expect(201);
      await upload(one, PNG).expect(429);
      await upload(other, PNG).expect(201);
    });
  });
});
