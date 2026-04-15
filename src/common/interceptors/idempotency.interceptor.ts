import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Request, Response } from 'express';
import { Observable, from, of } from 'rxjs';
import { switchMap, tap } from 'rxjs/operators';
import { IdempotencyService } from '@idempotency/idempotency.service';

interface IdempotentRequestBody {
  idempotency_key?: string;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);

  constructor(private readonly idempotency: IdempotencyService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const method = req.method;

    if (!['POST', 'PATCH', 'PUT'].includes(method)) {
      return next.handle();
    }

    const headerKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
    const bodyKey = (req.body as IdempotentRequestBody | undefined)?.idempotency_key;
    const key = (Array.isArray(headerKey) ? headerKey[0] : headerKey) || bodyKey;

    if (!key) return next.handle();

    return from(this.idempotency.get(key)).pipe(
      switchMap((cached) => {
        if (cached) {
          res.status(cached.response_status);
          res.setHeader('X-Idempotent-Replay', 'true');
          return of(cached.response_body);
        }
        return next.handle().pipe(
          tap((body: unknown) => {
            const status = res.statusCode || 200;
            this.idempotency
              .store(String(key), status, body, req.originalUrl || req.url)
              .catch((err: unknown) =>
                this.logger.warn(
                  `Failed to persist idempotency record for key ${key}: ${err instanceof Error ? err.message : String(err)}`,
                ),
              );
          }),
        );
      }),
    );
  }
}
