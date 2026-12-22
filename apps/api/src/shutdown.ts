import { Logger } from '@nestjs/common';
import type { Server, ServerResponse } from 'http';

/**
 * Cuánto se espera como máximo a los pedidos en curso. Tiene que ser menos que el
 * drainingSeconds de .railway/railway.ts, que es cuando Railway mata el proceso.
 */
const SHUTDOWN_DEADLINE_MS = 30_000;

/**
 * Completa el cierre de Nest, que espera a que terminen todas las conexiones: sin
 * esto, una keep-alive que no para de mandar pedidos, o un pedido que nunca se
 * termina de recibir, lo demoran sin límite.
 */
export function boundShutdown(server: Server) {
  const pending = new Set<ServerResponse>();
  let closing = false;
  const closeAfter = (res: ServerResponse) => {
    if (!res.headersSent) res.setHeader('Connection', 'close');
  };

  // primero en la fila: Express puede responder en el mismo turno
  server.prependListener('request', (_req, res: ServerResponse) => {
    if (closing) closeAfter(res);
    pending.add(res);
    res.once('close', () => pending.delete(res));
  });

  const onSignal = () => {
    if (closing) return;
    closing = true;
    pending.forEach(closeAfter);
    setTimeout(() => {
      new Logger('Cierre').warn(
        `El cierre no terminó a los ${SHUTDOWN_DEADLINE_MS / 1000} s (${pending.size} pedidos pendientes)`,
      );
      process.exit(1);
    }, SHUTDOWN_DEADLINE_MS).unref();
  };
  process.on('SIGTERM', onSignal);
  process.on('SIGINT', onSignal);
}
