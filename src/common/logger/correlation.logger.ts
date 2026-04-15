import { ConsoleLogger } from '@nestjs/common';
import { getCorrelationId } from '@common/context/correlation-context';

export class CorrelationLogger extends ConsoleLogger {
  log(message: unknown, ...optionalParams: unknown[]): void {
    super.log(this.decorate(message) as string, ...(optionalParams as string[]));
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    super.error(this.decorate(message) as string, ...(optionalParams as string[]));
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    super.warn(this.decorate(message) as string, ...(optionalParams as string[]));
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    super.debug(this.decorate(message) as string, ...(optionalParams as string[]));
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    super.verbose(this.decorate(message) as string, ...(optionalParams as string[]));
  }

  private decorate(message: unknown): unknown {
    const cid = getCorrelationId();
    if (!cid) return message;
    if (typeof message === 'string') return `[cid=${cid}] ${message}`;
    return message;
  }
}
