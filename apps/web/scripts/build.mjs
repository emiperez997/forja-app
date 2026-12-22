// `ng build` con la dirección de la API tomada de API_URL (ver api-url.mjs).
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { cspMeta, PLACEHOLDER, resolveApiUrl } from './api-url.mjs';

const web = join(import.meta.dirname, '..');

let apiUrl;
try {
  apiUrl = resolveApiUrl(process.env);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
if (apiUrl === PLACEHOLDER) {
  console.warn('API_URL no está definida: este build sirve para probar, no para publicar.');
}

const ng = createRequire(import.meta.url).resolve('@angular/cli/bin/ng.js');
const { status } = spawnSync(
  process.execPath,
  [ng, 'build', '--define', `API_URL=${JSON.stringify(apiUrl)}`],
  { cwd: web, stdio: 'inherit' },
);
if (status !== 0) process.exit(status ?? 1);

const index = join(web, 'dist/web/browser/index.html');
const charset = /<meta charset="utf-8" ?\/?>/;
const html = readFileSync(index, 'utf8');
if (!charset.test(html)) {
  console.error('No encontré <meta charset> en index.html para agregar la política de seguridad.');
  process.exit(1);
}
writeFileSync(
  index,
  html.replace(charset, (tag) => `${tag}\n    ${cspMeta(apiUrl)}`),
);
console.log(`API: ${apiUrl}`);
