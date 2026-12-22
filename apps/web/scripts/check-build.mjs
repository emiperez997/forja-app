// Revisa que el build de producción apunte a la API que corresponde: alcanza con un
// import de environment.development para que los pedidos vayan a localhost.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cspMeta, resolveApiUrl } from './api-url.mjs';

const FORBIDDEN = 'localhost:8000';
const dist = join(import.meta.dirname, '../dist/web/browser');
const read = (file) => readFileSync(join(dist, file), 'utf8');

function fail(message) {
  console.error(message);
  process.exit(1);
}

const apiUrl = resolveApiUrl(process.env);
const scripts = readdirSync(dist, { recursive: true }).filter((file) => file.endsWith('.js'));
const wrong = scripts.filter((file) => read(file).includes(FORBIDDEN));
const index = read('index.html');

if (scripts.length === 0) fail(`No hay ningún .js en ${dist}: ¿corriste el build?`);
if (wrong.length > 0 && apiUrl !== `http://${FORBIDDEN}`) {
  fail(`El build de producción contiene ${FORBIDDEN}: ${wrong.join(', ')}`);
}
if (!scripts.some((file) => read(file).includes(apiUrl))) {
  fail(`El build de producción no apunta a ${apiUrl}.`);
}
if (!index.includes(cspMeta(apiUrl))) fail(`index.html no autoriza las llamadas a ${apiUrl}.`);
// la política de vercel.json no permite scripts en el HTML, y sin ese onload no cargan los estilos
if (/<[^>]+\son\w+=|<script(?![^>]*\ssrc=)/i.test(index)) {
  fail('index.html tiene scripts en línea, que la política de seguridad bloquea.');
}
console.log(`Build de producción correcto: ${scripts.length} archivos, API ${apiUrl}.`);
