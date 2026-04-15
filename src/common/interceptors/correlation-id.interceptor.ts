import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { CORRELATION_ID_HEADER, correlationStorage } from '@common/context/correlation-context';

interface RequestWithCorrelationId extends Request {
  correlationId?: string;
}

@Injectable()
export class CorrelationIdInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<RequestWithCorrelationId>();
    const res = context.switchToHttp().getResponse<Response>();

    const incoming = req.headers['x-correlation-id'];
    const fromHeader = Array.isArray(incoming) ? incoming[0] : incoming;
    const correlationId =
      fromHeader && fromHeader.trim().length > 0 ? fromHeader.trim() : randomUUID();

    req.correlationId = correlationId;
    res.setHeader(CORRELATION_ID_HEADER, correlationId);

    return new Observable((subscriber) => {
      correlationStorage.run({ correlationId }, () => {
        const subscription = next.handle().subscribe({
          next: (value) => subscriber.next(value),
          error: (err) => subscriber.error(err),
          complete: () => subscriber.complete(),
        });
        return (): void => subscription.unsubscribe();
      });
    });
  }
}
