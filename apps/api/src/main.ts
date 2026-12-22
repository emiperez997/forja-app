import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { appOptions, configureApp } from './app.setup';
import type { Env } from './config/env';
import { boundShutdown } from './shutdown';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule,
    appOptions,
  );

  configureApp(app);
  // Con SIGTERM (cada despliegue) deja de aceptar pedidos, termina los que están
  // en curso y recién ahí sale: un guardado a medio camino no se pierde.
  app.enableShutdownHooks();
  boundShutdown(app.getHttpServer());

  const config = app.get<ConfigService<Env, true>>(ConfigService);
  await app.listen(config.get('PORT', { infer: true }));
}
void bootstrap();
