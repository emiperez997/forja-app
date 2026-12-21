import { ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';
import type { Request } from 'express';

type RateLimitedRequest = Request & { user?: { userId: string } };

/**
 * Limita por usuario si hay sesión (va después de JwtAuthGuard), y si no por IP.
 * No es global a propósito: el autoguardado no tiene que chocar con un límite.
 * La IP sale de `trust proxy` (TRUST_PROXY): nunca se lee X-Forwarded-For a mano.
 */
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  private readonly log = new Logger(RateLimitGuard.name);

  protected async getTracker(req: RateLimitedRequest): Promise<string> {
    // para una IP, el de Throttler: agrupa las IPv6 por red
    return req.user ? `user:${req.user.userId}` : super.getTracker(req);
  }

  protected throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    // si acá aparece siempre la misma IP, TRUST_PROXY está mal configurado
    const { path } = context.switchToHttp().getRequest<Request>();
    this.log.warn(`Límite superado en ${path} por ${detail.tracker}`);
    return super.throwThrottlingException(context, detail);
  }
}
