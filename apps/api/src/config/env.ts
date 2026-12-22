import { z } from 'zod';

const MIN_SECRET_LENGTH = 32;

/** Un origen es solo esquema, host y puerto: es lo que manda el navegador. */
function parseOrigin(value: string): string | null {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  const isOnlyOrigin =
    url.pathname === '/' && !url.search && !url.hash && !url.username;
  // comodines no: el navegador manda el origen exacto, así que nunca coincidirían
  const isExact = !url.hostname.includes('*');
  const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
  return isHttp && isExact && isOnlyOrigin ? url.origin : null;
}

export function isPostgresUrl(value: string): boolean {
  return (
    URL.canParse(value) &&
    ['postgres:', 'postgresql:'].includes(new URL(value).protocol)
  );
}

// Ningún mensaje repite el valor recibido: puede ser un secreto mal pegado.
const required = z.string({ error: 'falta definirla' });

const origins = required.transform((value, ctx) => {
  const list = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map(parseOrigin);
  if (list.length === 0 || list.includes(null)) {
    ctx.addIssue({
      code: 'custom',
      message:
        'tiene que ser una lista de orígenes separados por coma, como https://forja.example.com (sin * ni rutas)',
    });
    return z.NEVER;
  }
  return list as string[];
});

const wholeNumber = (max: number, message: string) =>
  required
    .regex(/^\d+$/, message)
    .transform(Number)
    .refine((value) => value <= max, message);

const proxyHops = wholeNumber(
  10,
  'tiene que ser la cantidad de proxies delante de la API (0 si no hay ninguno)',
);

function buildSchema(isProduction: boolean) {
  const cloudinary = isProduction ? required : required.optional();
  return z.object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'], {
        error: 'tiene que ser development, test o production',
      })
      .default('production'),
    PORT: wholeNumber(65535, 'tiene que ser un puerto válido').default(8000),
    DATABASE_URL: required.refine(isPostgresUrl, {
      error: 'tiene que ser una URL postgresql://',
    }),
    JWT_SECRET: isProduction
      ? required.min(MIN_SECRET_LENGTH, {
          error: `tiene que tener al menos ${MIN_SECRET_LENGTH} caracteres en producción`,
        })
      : required,
    JWT_EXPIRES_IN: z
      .string()
      .regex(
        /^\d+ ?(s|m|h|d|w|y)$/,
        'tiene que ser una duración, como 7d o 12h',
      )
      .default('7d'),
    CORS_ORIGINS: isProduction
      ? origins
      : origins.default(['http://localhost:4200']),
    TRUST_PROXY: isProduction ? proxyHops : proxyHops.default(0),
    CLOUDINARY_CLOUD_NAME: cloudinary,
    CLOUDINARY_API_KEY: cloudinary,
    CLOUDINARY_API_SECRET: cloudinary,
  });
}

export type Env = z.output<ReturnType<typeof buildSchema>>;

/**
 * Valida las variables de entorno al arrancar. Si NODE_ENV falta se aplican las
 * reglas de producción: un olvido en el servidor tiene que fallar, no abrir la
 * API con valores de desarrollo (`start:dev` la define en .env.development).
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  // "VARIABLE=" en un .env es lo mismo que no definirla
  const defined: Partial<Record<string, string>> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string' && value.trim()) defined[key] = value.trim();
  }
  const isProduction = !['development', 'test'].includes(
    defined.NODE_ENV ?? 'production',
  );

  const result = buildSchema(isProduction).safeParse(defined);
  if (result.success) return result.data;

  const problems = result.error.issues.map(
    (issue) => `  - ${issue.path.join('.')}: ${issue.message}`,
  );
  const mode = defined.NODE_ENV
    ? ''
    : '\nNODE_ENV no está definida, así que se aplican las reglas de producción.';
  throw new Error(
    `Configuración inválida. Revisá estas variables de entorno (ver .env.example):\n${problems.join('\n')}${mode}`,
  );
}
