// Revisa que el build de producción no apunte a la API de desarrollo: alcanza con
// un import de environment.development para que los pedidos vayan a localhost.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const FORBIDDEN = 'localhost:8000';
const dist = join(import.meta.dirname, '../dist/web/browser');

const scripts = readdirSync(dist, { recursive: true }).filter((file) => file.endsWith('.js'));
const wrong = scripts.filter((file) => readFileSync(join(dist, file), 'utf8').includes(FORBIDDEN));

if (scripts.length === 0) {
  console.error(`No hay ningún .js en ${dist}: ¿corriste el build?`);
  process.exit(1);
}
if (wrong.length > 0) {
  console.error(`El build de producción contiene ${FORBIDDEN}: ${wrong.join(', ')}`);
  process.exit(1);
}
console.log(`Build de producción sin ${FORBIDDEN} (${scripts.length} archivos).`);
