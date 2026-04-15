import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import { IdempotencyStore } from './entities/idempotency-store.entity';

@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);

  constructor(
    @InjectRepository(IdempotencyStore)
    private readonly repo: Repository<IdempotencyStore>,
    private readonly config: ConfigService,
  ) {}

  private ttlMs(): number {
    const hours = this.config.get<number>('IDEMPOTENCY_TTL_HOURS', 24);
    return hours * 3600_000;
  }

  /** Returns a cached idempotent response, or null if missing/expired. */
  async get(key: string): Promise<IdempotencyStore | null> {
    if (!key) return null;
    const row = await this.repo.findOne({ where: { idempotency_key: key } });
    if (!row) return null;
    const age = Date.now() - new Date(row.created_at).getTime();
    if (age > this.ttlMs()) {
      try {
        await this.repo.delete({ idempotency_key: key });
      } catch (err: unknown) {
        this.logger.warn(
          `Failed to evict expired idempotency key ${key}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      return null;
    }
    return row;
  }

  /** Stores the result of an idempotent mutation keyed by the client's Idempotency-Key. */
  async store(key: string, status: number, body: unknown, endpoint: string): Promise<void> {
    if (!key) return;
    await this.repo.save({
      idempotency_key: key,
      response_status: status,
      response_body: body,
      endpoint,
    });
  }

  /** Deletes idempotency records older than the configured TTL. Returns count removed. */
  async purgeExpired(): Promise<number> {
    const cutoff = new Date(Date.now() - this.ttlMs());
    const res = await this.repo.delete({ created_at: LessThan(cutoff) });
    return res.affected || 0;
  }
}
