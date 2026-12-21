import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { ConfigModule } from '@nestjs/config';
import { minutes, ThrottlerModule } from '@nestjs/throttler';
import { validateEnv } from './config/env';
import { DbModule } from './db/db.module';
import { AuthModule } from './auth/auth.module';
import { HealthController } from './health/health.controller';
import { NodesModule } from './nodes/nodes.module';
import { UploadsModule } from './uploads/uploads.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    // En memoria: cada instancia cuenta por su lado y se reinicia con el proceso.
    // Para más de una réplica hace falta un storage compartido (Redis).
    ThrottlerModule.forRoot({
      throttlers: [{ limit: 30, ttl: minutes(1) }],
      errorMessage: 'Demasiados intentos. Esperá un rato y volvé a probar.',
    }),
    DbModule,
    AuthModule,
    NodesModule,
    UploadsModule,
  ],
  controllers: [AppController, HealthController],
})
export class AppModule {}
