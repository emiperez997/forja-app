// Comprueba un despliegue desde afuera, sin crear datos ni usar secretos:
//   pnpm run smoke https://forja-api.up.railway.app https://forja.vercel.app
const [api, web] = process.argv.slice(2).map((url) => url.replace(/\/+$/, ''));
if (!api || !web) {
  console.error('Uso: pnpm run smoke <url de la API> <url de la web>');
  process.exit(1);
}

let failed = 0;
async function check(name, run) {
  try {
    const detail = await run();
    console.log(`OK     ${name}${detail ? ` (${detail})` : ''}`);
    return true;
  } catch (error) {
    failed++;
    console.log(`FALLA  ${name}: ${error.cause?.code ?? error.message}`);
    return false;
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message);
}
const get = (url, options) =>
  fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30_000), ...options });
const preflight = (origin) =>
  get(`${api}/api/nodes`, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization',
    },
  });
const allowedOrigin = (res) => res.headers.get('access-control-allow-origin');

const isApi = async (url) => {
  const res = await get(`${url}/api/health`);
  expect(res.status === 200, `estado ${res.status}`);
  const body = await res.json().catch(() => null);
  expect(body?.status === 'ok', 'no contesta como la API de Forja');
  return true;
};

const apiWorks = await check('La API responde', async () => void (await isApi(api)));
if (!apiWorks && (await isApi(web).catch(() => false))) {
  console.log(
    '\nLas direcciones parecen estar al revés: primero va la de la API y después la de la web.',
  );
  process.exit(1);
}
if (apiWorks) await checkApi();
else console.log('-      Sesión y CORS sin comprobar: primero tiene que responder la API.');
await checkWeb();

async function checkApi() {
  await check('La API pide sesión', async () => {
    const res = await get(`${api}/api/nodes`);
    expect(res.status === 401, `estado ${res.status}, esperaba 401`);
    expect(res.headers.get('x-content-type-options') === 'nosniff', 'faltan headers de seguridad');
  });
  await check('CORS acepta a la web', async () => {
    const origin = allowedOrigin(await preflight(web));
    expect(origin === web, `no acepta ${web}: revisá CORS_ORIGINS en Railway`);
  });
  await check('CORS rechaza a otros sitios', async () => {
    const origin = allowedOrigin(await preflight('https://otro-sitio.example.com'));
    expect(!origin, `permite "${origin}"`);
  });
}

async function checkWeb() {
  let index = '';
  await check('La web responde con sus headers', async () => {
    const res = await get(`${web}/`);
    expect(res.status === 200, `estado ${res.status}`);
    index = await res.text();
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp.includes("script-src 'self'"), 'falta Content-Security-Policy');
    expect(res.headers.get('x-frame-options') === 'DENY', 'falta X-Frame-Options');
    const cache = res.headers.get('cache-control') ?? '';
    expect(/no-cache|max-age=0/.test(cache), `index.html se guarda en caché: "${cache}"`);
  });
  await check('Los links directos cargan la app', async () => {
    for (const path of ['/login', '/trash']) {
      const res = await get(web + path);
      expect(res.status === 200 && (await res.text()) === index, `${path}: estado ${res.status}`);
    }
  });
  await check('Un archivo que no existe da 404', async () => {
    const res = await get(`${web}/chunk-NOEXISTE.js`);
    expect(res.status === 404, `estado ${res.status}`);
  });
  await check('La web llama a esta API', async () => {
    expect(
      index.includes(`connect-src 'self' ${api}"`),
      'index.html autoriza otra API: revisá API_URL',
    );
    const files = [...index.matchAll(/(?:src|href)="([^"]+\.js)"/g)].map(([, file]) => file);
    expect(files.length > 0, 'index.html no carga ningún .js');
    const scripts = await Promise.all(files.map((file) => get(new URL(file, `${web}/`))));
    const code = await Promise.all(scripts.map((res) => res.text()));
    expect(
      code.some((text) => text.includes(api)),
      'el código apunta a otra API: revisá API_URL',
    );
  });
}

console.log(failed ? `\nComprobaciones que fallaron: ${failed}.` : '\nTodo en orden.');
process.exitCode = failed ? 1 : 0;
