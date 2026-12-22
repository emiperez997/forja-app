// Pruebas de la configuración de despliegue: vercel.json, .railway/railway.ts y API_URL.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import railway from '../.railway/railway.ts';
import { PLACEHOLDER, resolveApiUrl } from '../apps/web/scripts/api-url.mjs';

const root = join(import.meta.dirname, '..');
const readJson = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));

test('API_URL: acepta solo un origen https', () => {
  const url = 'https://forja-api.up.railway.app';
  assert.equal(resolveApiUrl({ API_URL: url, REQUIRE_API_URL: '1' }), url);
  assert.equal(resolveApiUrl({ API_URL: 'http://localhost:8000' }), 'http://localhost:8000');
  for (const API_URL of [
    `${url}/`,
    `${url}/api`,
    `${url}?a=1`,
    'http://forja-api.up.railway.app',
    'https://user:clave@forja-api.up.railway.app',
    'forja-api.up.railway.app',
    'https://"><script>',
    'https://tu-api.up.railway.app',
    PLACEHOLDER,
  ]) {
    assert.throws(() => resolveApiUrl({ API_URL }), /API_URL/, API_URL);
  }
});

test('API_URL: en Vercel es obligatoria, en otro lado no', () => {
  assert.equal(resolveApiUrl({}), PLACEHOLDER);
  assert.equal(resolveApiUrl({ API_URL: ' ' }), PLACEHOLDER);
  assert.throws(() => resolveApiUrl({ REQUIRE_API_URL: '1' }), /Falta API_URL/);
  assert.throws(
    () => resolveApiUrl({ REQUIRE_API_URL: '1', API_URL: 'http://localhost:8000' }),
    /válida/,
  );
});

test('Vercel: las rutas van a index.html y los archivos no', () => {
  const { rewrites, headers, buildCommand } = readJson('vercel.json');
  assert.match(buildCommand, /^REQUIRE_API_URL=1 /);
  const matches = (source, path) => new RegExp(`^${source}$`).test(path);
  const isRewritten = (path) => rewrites.some(({ source }) => matches(source, path));
  const cacheOf = (path) =>
    headers
      .filter(({ source }) => matches(source, path))
      .flatMap((rule) => rule.headers)
      .filter(({ key }) => key === 'Cache-Control')
      .map(({ value }) => value);

  for (const path of ['/', '/login', '/register', '/trash']) {
    assert.ok(isRewritten(path), path);
    assert.deepEqual(cacheOf(path), ['no-cache'], path);
  }
  // Sin regla propia vale la de Vercel, que siempre revalida. Una caché larga también se
  // aplicaría al 404 de un archivo viejo, y seguiría rota después de un rollback.
  for (const path of ['/chunk-ABCD1234.js', '/styles-ABCD1234.css', '/favicon.ico']) {
    assert.ok(!isRewritten(path), path);
    assert.deepEqual(cacheOf(path), [], path);
  }
  assert.deepEqual(cacheOf('/index.html'), ['no-cache']);
});

test('Railway: una réplica, y los mismos comandos que package.json', async () => {
  const { variables, resources } = await railway({});
  const { deploy, build } = resources[0];
  const { scripts } = readJson('apps/api/package.json');
  const fromRoot = (script) => scripts[script].replace('node dist/', 'node apps/api/dist/');

  assert.equal(deploy.startCommand, fromRoot('start:prod'));
  assert.deepEqual(deploy.preDeployCommand, [fromRoot('migrate:prod')]);
  assert.equal(deploy.numReplicas, 1);
  assert.ok(
    build.buildCommand.endsWith(' build:api') && readJson('package.json').scripts['build:api'],
  );
  // el archivo no maneja variables: así no puede borrar ni mostrar secretos
  assert.deepEqual(variables, { managed: false });
});
