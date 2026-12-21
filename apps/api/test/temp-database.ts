import { randomUUID } from 'crypto';
import { Client } from 'pg';

/** Postgres de verdad para tests. Nunca es DATABASE_URL: ver require-test-database.ts. */
export const serverUrl = process.env.TEST_DATABASE_URL;

async function onServer(query: string) {
  const client = new Client({ connectionString: serverUrl });
  await client.connect();
  try {
    await client.query(query);
  } finally {
    await client.end();
  }
}

/**
 * Crea una base vacía en el servidor de TEST_DATABASE_URL, con un nombre único.
 * Es lo único que se escribe ahí, y `drop` la borra.
 */
export async function createTempDatabase() {
  const name = `forja_test_${randomUUID().replaceAll('-', '')}`;
  await onServer(`create database ${name}`);
  const url = new URL(serverUrl!);
  url.pathname = `/${name}`;
  return {
    url: url.href,
    drop: () => onServer(`drop database if exists ${name} with (force)`),
  };
}
