import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { describeConnectionError } from '../common/database-error';
import * as schema from './schema';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';

export const DB_PROVIDER = 'DB_PROVIDER';
const PG_POOL = 'PG_POOL';
export type DrizzleDB = NodePgDatabase<typeof schema>;

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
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
        return pool;
      },
    },
    {
      provide: DB_PROVIDER,
      inject: [PG_POOL],
      useFactory: (pool: Pool) => drizzle(pool, { schema }),
    },
  ],
  exports: [DB_PROVIDER],
})
export class DbModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Nest lo llama con el servidor HTTP ya cerrado: no quedan pedidos en curso. */
  async onApplicationShutdown() {
    await this.pool.end();
  }
}
