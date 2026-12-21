// Corre antes de importar la app, y le gana al .env de quien ejecuta los tests:
// ninguna prueba tiene que llegar a la base ni a los servicios de verdad.
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://no-se-usa.invalid/test',
  JWT_SECRET: 'secreto-solo-para-tests',
  JWT_EXPIRES_IN: '1h',
  CORS_ORIGINS: 'http://localhost:4200',
  // un proxy adelante, para poder probar con distintas IP
  TRUST_PROXY: '1',
  CLOUDINARY_CLOUD_NAME: 'nube-de-prueba',
  CLOUDINARY_API_KEY: 'key-de-prueba',
  CLOUDINARY_API_SECRET: 'secreto-de-prueba',
});
