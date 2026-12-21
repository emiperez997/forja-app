import { type NestApplicationOptions, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request } from 'express';
import helmet from 'helmet';
import { ExceptionsFilter } from './common/exceptions.filter';
import type { Env } from './config/env';

/** Tamaño máximo del contenido de una nota. */
const NOTE_BODY_LIMIT = '5mb';
/** Para todo lo demás, incluido lo que no pide sesión. */
const BODY_LIMIT = '16kb';

/** Sin los parsers de Nest: configureApp define cuáles hay y con qué límite. */
export const appOptions = {
  bodyParser: false,
} satisfies NestApplicationOptions;

/** PATCH /api/nodes/:id, el único pedido que lleva el contenido de una nota. */
function isNoteUpdate(req: Request): boolean {
  return req.method === 'PATCH' && /^\/api\/nodes\/[^/]+\/?$/i.test(req.path);
}

/** Configuración compartida entre main.ts y los tests e2e. */
export function configureApp(app: NestExpressApplication) {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  // De acá sale la IP con la que se limitan los intentos: cuenta esa cantidad de
  // proxies desde el final de X-Forwarded-For, e ignora lo que mande el cliente.
  app.set('trust proxy', config.get('TRUST_PROXY', { infer: true }));

  app.disable('x-powered-by');
  app.use(helmet());

  app.useGlobalFilters(new ExceptionsFilter(app.getHttpAdapter()));
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // CORS va antes que el parser: si no, el 413 sale sin headers de CORS y el
  // navegador lo muestra como un error de red.
  app.enableCors({ origin: config.get('CORS_ORIGINS', { infer: true }) });
  app.useBodyParser('json', {
    limit: NOTE_BODY_LIMIT,
    type: (req) =>
      isNoteUpdate(req as Request) && !!(req as Request).is('application/json'),
  });
  // si el anterior ya leyó el pedido, este no hace nada
  app.useBodyParser('json', { limit: BODY_LIMIT });

  app.setGlobalPrefix('api');
}
