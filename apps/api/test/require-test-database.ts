import * as dotenv from 'dotenv';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const isLoopback = (host: string) =>
  ['', 'localhost', '[::1]'].includes(host) || /^127(\.\d+){3}$/.test(host);

function target(url: string) {
  const { hostname, port, pathname } = new URL(url);
  const host = hostname.toLowerCase();
  return `${isLoopback(host) ? 'localhost' : host}:${port || 5432}${pathname}`;
}

/** Si dos URL llevan a la misma base, aunque estén escritas distinto. */
export const isSameDatabase = (a: string, b: string) => target(a) === target(b);

/** Corre una vez antes de los tests que necesitan un Postgres de verdad. */
export default function requireTestDatabase() {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    if (process.env.CI) {
      throw new Error(
        'Falta TEST_DATABASE_URL: en CI estos tests no se saltean',
      );
    }
    console.warn(
      '\nSALTEADOS: los tests de concurrencia necesitan un Postgres de verdad. ' +
        'Definí TEST_DATABASE_URL para correrlos.\n',
    );
    return;
  }

  const envFile = join(__dirname, '../.env');
  const fromFile = existsSync(envFile)
    ? dotenv.parse(readFileSync(envFile)).DATABASE_URL
    : undefined;
  for (const url of [process.env.DATABASE_URL, fromFile]) {
    if (url && URL.canParse(url) && isSameDatabase(url, testUrl)) {
      throw new Error(
        'TEST_DATABASE_URL apunta a la misma base que DATABASE_URL. Usá otra.',
      );
    }
  }
}
