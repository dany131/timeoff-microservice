import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

interface HttpExceptionShape {
  message?: string | string[];
  error?: string;
  details?: unknown;
}

type ErrorMessage = string | string[];

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: ErrorMessage = 'Internal server error';
    let error = 'InternalServerError';
    let details: unknown = undefined;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') {
        message = res;
      } else if (typeof res === 'object' && res !== null) {
        const shaped = res as HttpExceptionShape;
        message = shaped.message || shaped.error || 'Error';
        error = shaped.error || exception.name;
        details = shaped.details;
      }
    } else if (exception instanceof Error) {
      message = exception.message;
      error = exception.name;
    }

    const logLine = `${request.method} ${request.url} ${statusCode} ${JSON.stringify(message)}`;
    if (statusCode >= 500) {
      this.logger.error(logLine);
    } else if (statusCode === HttpStatus.NOT_FOUND) {
      this.logger.debug(logLine);
    } else {
      this.logger.warn(logLine);
    }

    response.status(statusCode).json({
      statusCode,
      message,
      error,
      ...(details ? { details } : {}),
      timestamp: new Date().toISOString(),
      path: request.url,
    });
  }
}
