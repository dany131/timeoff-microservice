import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SyncEventLog } from './entities/sync-event-log.entity';

export interface SyncLogInput {
  event_type: string;
  employee_id?: string | null;
  request_id?: string | null;
  direction: string;
  payload?: Record<string, unknown>;
  hcm_response_code?: number;
  status: string;
  error_message?: string;
}

@Injectable()
export class SyncLoggerService {
  constructor(
    @InjectRepository(SyncEventLog)
    private readonly repo: Repository<SyncEventLog>,
  ) {}

  /** Persists a single sync event. Used for audit of all HCM interactions. */
  async log(input: SyncLogInput): Promise<SyncEventLog> {
    const row = this.repo.create({
      event_type: input.event_type,
      employee_id: input.employee_id || null,
      request_id: input.request_id || null,
      direction: input.direction,
      payload: input.payload || null,
      hcm_response_code: input.hcm_response_code,
      status: input.status,
      error_message: input.error_message,
    });
    return this.repo.save(row);
  }
}
