import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

/** Tamaño máximo de un JSON (en la práctica, del contenido de una nota). */
const JSON_BODY_LIMIT = '5mb';

/** Configuración compartida entre main.ts y los tests e2e. */
export function configureApp(app: NestExpressApplication) {
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // CORS va antes que el parser: si no, el 413 sale sin headers de CORS y el
  // navegador lo muestra como un error de red.
  app.enableCors();
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });

  app.setGlobalPrefix('api');
}
