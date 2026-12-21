import { DrizzleQueryError } from 'drizzle-orm';

type ErrorFields = Partial<Record<string, unknown>> & { cause?: unknown };

/** Datos de un error de Postgres que nombran cosas del esquema, y nunca valores. */
const SAFE_FIELDS = ['code', 'constraint', 'table', 'column', 'routine'];

/** El error y sus causas, de afuera hacia adentro. */
function chainOf(error: unknown): ErrorFields[] {
  const chain: ErrorFields[] = [];
  let current = error;
  while (current && typeof current === 'object' && chain.length < 10) {
    chain.push(current);
    current = (current as ErrorFields).cause;
  }
  return chain;
}

const isPostgresError = (error: ErrorFields) =>
  typeof error.code === 'string' && typeof error.severity === 'string';

/** `pg` corta conexiones con errores sin código: se les da uno por su mensaje. */
function connectionCode({ message }: ErrorFields): string | undefined {
  if (typeof message !== 'string') return undefined;
  if (/^(timeout e|Connection terminated due to .*timeout)/.test(message)) {
    return 'CONNECTION_TIMEOUT';
  }
  if (message.startsWith('Connection terminated')) {
    return 'CONNECTION_TERMINATED';
  }
  return undefined;
}

/** Dónde se produjo, sin el mensaje, que en Drizzle trae los parámetros. */
function framesOf({ stack, message }: ErrorFields): string | undefined {
  if (typeof stack !== 'string' || typeof message !== 'string')
    return undefined;
  const start = stack.indexOf(message);
  if (start < 0) return undefined; // no se sabe dónde termina el mensaje
  return stack.slice(start + message.length).trimStart() || undefined;
}

/**
 * Lo que se puede loguear de un error de la base, o null si no es uno. El mensaje,
 * los parámetros, `detail` y `where` pueden traer lo que escribió una persona (el
 * texto de una nota, un email, el hash de la contraseña), así que quedan afuera.
 */
export function describeDatabaseError(error: unknown) {
  const chain = chainOf(error);
  const query = chain.find((item) => item instanceof DrizzleQueryError);
  const connection = chain.map(connectionCode).find(Boolean);
  if (!query && !connection && !chain.some(isPostgresError)) return null;

  return {
    summary: summaryOf(chain, connection),
    stack: framesOf(query ?? chain[0]),
  };
}

/** Como describeDatabaseError, para un error que seguro es de la conexión. */
export const describeConnectionError = (error: unknown) => {
  const chain = chainOf(error);
  return summaryOf(chain, chain.map(connectionCode).find(Boolean));
};

function summaryOf(chain: ErrorFields[], fallbackCode?: string): string {
  const fields = SAFE_FIELDS.flatMap((name) => {
    const found = chain.find((item) => typeof item[name] === 'string');
    const value = found?.[name] ?? (name === 'code' ? fallbackCode : undefined);
    return value ? [`${name}=${value as string}`] : [];
  });
  return `Error de la base de datos: ${fields.join(' ') || 'sin código'}`;
}
