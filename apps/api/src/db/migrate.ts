import * as dotenv from 'dotenv';
import { DrizzleQueryError } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { join } from 'path';
import { Client } from 'pg';
import { describeDatabaseError } from '../common/database-error';

/**
 * Aplica las migraciones pendientes sin drizzle-kit, que es dependencia de
 * desarrollo. Usa la misma tabla de control, así que se pueden alternar.
 */
async function run() {
  dotenv.config({ quiet: true });
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Falta definir DATABASE_URL');

  const client = new Client({ connectionString });
  // sin esto, si se corta la conexión el proceso muere antes de informar el error,
  // que igual le llega a la consulta en curso
  client.on('error', () => {});
  await client.connect();
  try {
    await migrate(drizzle(client), {
      migrationsFolder: join(__dirname, 'migrations'),
    });
  } finally {
    await client.end();
  }
  console.log('Migraciones al día.');
}

run().catch((error: unknown) => {
  const safe = describeDatabaseError(error);
  // el SQL es el de las migraciones del repo; el resto del error puede traer datos
  const query = error instanceof DrizzleQueryError ? error.query : '';
  console.error(
    'No se pudieron aplicar las migraciones:',
    safe ? `${safe.summary}\n${query}\n${safe.stack ?? ''}` : error,
  );
  process.exitCode = 1;
});
