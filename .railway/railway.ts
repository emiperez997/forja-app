// Configuración del servicio de la API en Railway. Railway NO la lee al desplegar: se
// aplica a mano con `railway config plan` y `railway config apply` (ver docs/deploy.md).
import { defineRailway, github, project, service } from 'railway/iac';

export default defineRailway(() => {
  const api = service('api', {
    // checkSuites es "Wait for CI": espera a que pasen los workflows de GitHub
    source: github('emiperez997/forja-app', { branch: 'main', checkSuites: true }),
    build: {
      // Railpack instala antes desde la raíz, con el lockfile congelado
      builder: 'RAILPACK',
      buildCommand: 'pnpm run build:api',
      // un cambio que solo toca la web no vuelve a desplegar la API
      watchPatterns: [
        '/apps/api/**',
        '/package.json',
        '/pnpm-lock.yaml',
        '/pnpm-workspace.yaml',
        '/.nvmrc',
      ],
    },
    deploy: {
      // Los mismos comandos que migrate:prod y start:prod, sin pnpm en el medio: así
      // node recibe el SIGTERM directo y termina lo que está guardando.
      // Si la migración falla, Railway no despliega y sigue la versión anterior.
      preDeployCommand: ['node apps/api/dist/db/migrate'],
      preDeployTimeoutSeconds: 300,
      startCommand: 'node apps/api/dist/main',
      healthcheckPath: '/api/health',
      healthcheckTimeout: 120,
      restartPolicyType: 'ON_FAILURE',
      restartPolicyMaxRetries: 10,
      // la versión anterior sigue atendiendo 10 s, y tiene 40 s más para cerrar: la API
      // sale sola a los 30 como máximo (apps/api/src/shutdown.ts)
      overlapSeconds: 10,
      drainingSeconds: 40,
    },
    // una sola: los límites de intentos se cuentan en memoria
    replicas: 1,
  });

  return project('forja', {
    // las variables se cargan solo en el panel: acá no se leen, ni se pisan, ni se borran
    variables: { managed: false },
    resources: [api],
  });
});
