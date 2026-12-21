import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { appOptions, configureApp } from '../src/app.setup';
import { DB_PROVIDER, type DrizzleDB } from '../src/db/db.module';

/** La app completa, configurada como en main.ts, sobre la base que se le pase. */
export async function startTestApp(db: DrizzleDB) {
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DB_PROVIDER)
    .useValue(db)
    .compile();

  const app = module.createNestApplication<NestExpressApplication>(appOptions);
  configureApp(app);
  // escuchando de verdad: con pedidos en paralelo supertest necesita un puerto fijo
  await app.listen(0, '127.0.0.1');
  return app;
}
