import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { join } from 'path';
import type { DrizzleDB } from '../src/db/db.module';
import * as schema from '../src/db/schema';

/**
 * Postgres real en memoria (PGlite) con las migraciones del repo aplicadas.
 * Tiene una sola conexión: las transacciones concurrentes corren en serie.
 * `queries` acumula el SQL ejecutado, para poder mirarlo desde un test.
 */
export async function createTestDb() {
  const client = new PGlite();
  const queries: string[] = [];
  const logger = { logQuery: (query: string) => void queries.push(query) };
  const db = drizzle(client, { schema, logger });
  await migrate(db, {
    migrationsFolder: join(__dirname, '../src/db/migrations'),
  });
  return {
    db: db as unknown as DrizzleDB,
    queries,
    close: () => client.close(),
  };
}
