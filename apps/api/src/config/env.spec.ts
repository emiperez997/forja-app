import { validateEnv } from './env';

const DEVELOPMENT = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://u:clave-privada@localhost:5432/db',
  JWT_SECRET: 'corto',
};
const PRODUCTION = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://u:clave-privada@db.example.com/db',
  JWT_SECRET: 's'.repeat(32),
  CORS_ORIGINS: 'https://forja.example.com',
  TRUST_PROXY: '1',
  CLOUDINARY_CLOUD_NAME: 'nube',
  CLOUDINARY_API_KEY: 'key',
  CLOUDINARY_API_SECRET: 'secret',
};

function errorOf(env: Record<string, unknown>): string {
  try {
    validateEnv(env);
  } catch (error) {
    return (error as Error).message;
  }
  return '';
}

describe('validateEnv', () => {
  it('en desarrollo alcanza con la base y el secreto', () => {
    expect(validateEnv(DEVELOPMENT)).toMatchObject({
      PORT: 8000,
      JWT_EXPIRES_IN: '7d',
      CORS_ORIGINS: ['http://localhost:4200'],
      TRUST_PROXY: 0,
    });
  });

  it('acepta una configuración de producción completa', () => {
    expect(
      validateEnv({
        ...PRODUCTION,
        CORS_ORIGINS: 'https://a.example.com/, https://b.example.com',
        PORT: '3000',
      }),
    ).toMatchObject({
      CORS_ORIGINS: ['https://a.example.com', 'https://b.example.com'],
      TRUST_PROXY: 1,
      PORT: 3000,
    });
  });

  it.each(['DATABASE_URL', 'JWT_SECRET'])('%s es obligatoria', (name) => {
    expect(errorOf({ ...DEVELOPMENT, [name]: undefined })).toContain(name);
    expect(errorOf({ ...DEVELOPMENT, [name]: '  ' })).toContain(name);
  });

  it.each(Object.keys(PRODUCTION).filter((name) => name !== 'NODE_ENV'))(
    'en producción %s es obligatoria',
    (name) => {
      expect(errorOf({ ...PRODUCTION, [name]: '' })).toContain(name);
    },
  );

  it('sin NODE_ENV exige lo mismo que en producción, y lo dice', () => {
    const message = errorOf({ ...DEVELOPMENT, NODE_ENV: undefined });
    expect(message).toContain('CORS_ORIGINS');
    expect(message).toContain('NODE_ENV no está definida');
    expect(errorOf({ ...PRODUCTION, NODE_ENV: 'prod' })).toContain('NODE_ENV');
  });

  it('en producción el secreto tiene un largo mínimo', () => {
    const JWT_SECRET = 's'.repeat(31);
    expect(errorOf({ ...PRODUCTION, JWT_SECRET })).toContain('JWT_SECRET');
  });

  it.each([
    '*',
    ',',
    'forja.example.com',
    'https://*.example.com/ruta',
    'https://ok.example.com,*',
    'https://*.vercel.app',
    'https://*',
    'https://ok.example.com,https://forja-*.vercel.app',
    'ftp://example.com',
    'null',
  ])('rechaza CORS_ORIGINS=%s', (CORS_ORIGINS) => {
    expect(errorOf({ ...PRODUCTION, CORS_ORIGINS })).toContain('CORS_ORIGINS');
  });

  it.each(['true', '-1', '1.5', '100'])(
    'rechaza TRUST_PROXY=%s',
    (TRUST_PROXY) => {
      expect(errorOf({ ...PRODUCTION, TRUST_PROXY })).toContain('TRUST_PROXY');
    },
  );

  it('informa todo junto y nunca muestra los valores', () => {
    const secrets = {
      NODE_ENV: 'production',
      DATABASE_URL: 'mysql://u:clave-privada@host/db',
      JWT_SECRET: 'secreto-corto',
      JWT_EXPIRES_IN: 'valor-malo',
      CORS_ORIGINS: 'origen-malo',
      TRUST_PROXY: 'proxy-malo',
      PORT: 'puerto-malo',
    };
    const message = errorOf(secrets);
    for (const [name, value] of Object.entries(secrets).slice(1)) {
      expect(message).toContain(name);
      expect(message).not.toContain(value);
    }
  });
});
