import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { describeConnectionError } from '../common/database-error';
import * as schema from './schema';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

export const DB_PROVIDER = 'DB_PROVIDER';
export type DrizzleDB = NodePgDatabase<typeof schema>;

@Global()
@Module({
  providers: [
    {
      provide: DB_PROVIDER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const pool = new Pool({
          connectionString: config.get<string>('DATABASE_URL'),
        });
        // Si la base corta una conexión sin usar (Neon lo hace al suspenderse) y
        // nadie escucha el evento, se cae el proceso. El pool ya la descartó.
        pool.on('error', (error) =>
          new Logger('Postgres').warn(describeConnectionError(error)),
        );
        // Lo mismo con una conexión en uso, que el evento del pool no cubre. No hace
        // falta loguear acá: el error le llega a la consulta que la estaba usando.
        pool.on('connect', (client) => client.on('error', () => {}));
        return drizzle(pool, { schema });
      },
    },
  ],
  exports: [DB_PROVIDER],
})
export class DbModule {}
