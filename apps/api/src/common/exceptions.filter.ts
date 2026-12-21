import {
  type ArgumentsHost,
  Catch,
  HttpException,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request } from 'express';
import { STATUS_CODES } from 'http';
import { describeDatabaseError } from './database-error';

/** Los errores del lector de JSON: pedido cortado, demasiado grande, mal codificado. */
interface BodyError {
  status: number;
  type?: string;
}

function isBodyError(error: unknown): error is BodyError {
  const status = (error as BodyError | null | undefined)?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
}

const plainException = (status: number, message = STATUS_CODES[status]) =>
  new HttpException({ statusCode: status, message }, status);

/**
 * El filtro de Nest loguea entero todo lo que no es una HttpException. Los errores
 * de la base traen los parámetros de la consulta, y los del lector de JSON un stack
 * largo que cualquiera provoca sin sesión: de esos se loguea lo justo, sin nada de lo
 * que mandó la persona.
 */
@Catch()
export class ExceptionsFilter extends BaseExceptionFilter {
  private readonly log = new Logger(ExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    if (exception instanceof HttpException) return super.catch(exception, host);

    const databaseError = describeDatabaseError(exception);
    if (databaseError) {
      this.log.error(databaseError.summary, databaseError.stack);
      return super.catch(plainException(500, 'Internal server error'), host);
    }

    if (isBodyError(exception)) {
      const { method, path } = host.switchToHttp().getRequest<Request>();
      const { status, type = 'pedido inválido' } = exception;
      this.log.warn(`${status} en ${method} ${path}: ${type}`);
      return super.catch(plainException(status), host);
    }

    super.catch(exception, host);
  }
}
