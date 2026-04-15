import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BalanceService } from '@balance/balance.service';
import { RequestStatus } from '@common/enums/request-status.enum';
import { SyncDirection, SyncEventType, SyncStatus } from '@common/enums/sync-event-type.enum';
import { HcmApiClient, HcmApiError } from '@hcm/hcm-api.client';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { RequestStateMachine } from '@request/request-state-machine';
import { SyncLoggerService } from './sync-logger.service';

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    @InjectRepository(TimeOffRequest)
    private readonly requestRepo: Repository<TimeOffRequest>,
    private readonly stateMachine: RequestStateMachine,
    private readonly balanceService: BalanceService,
    private readonly hcmClient: HcmApiClient,
    private readonly syncLogger: SyncLoggerService,
    private readonly config: ConfigService,
  ) {}

  private maxRetries(): number {
    return this.config.get<number>('HCM_SYNC_RETRY_MAX', 3);
  }

  private baseDelay(): number {
    return this.config.get<number>('HCM_SYNC_RETRY_BASE_MS', 1000);
  }

  /** Write-through sync: transitions APPROVED_LOCAL → SYNCING → CONFIRMED, or SYNC_FAILED → REQUIRES_REVIEW on exhaustion. */
  async syncRequestToHcm(requestId: string, attempt: number = 1): Promise<void> {
    const request = await this.requestRepo.findOne({ where: { id: requestId } });
    if (!request) throw new NotFoundException(`Request ${requestId} not found`);

    if (
      request.status !== RequestStatus.APPROVED_LOCAL &&
      request.status !== RequestStatus.SYNC_FAILED
    ) {
      return;
    }

    const balance = await this.balanceService.getBalance(
      request.employee_id,
      request.location_id,
      request.leave_type,
    );

    const { request: syncing } = this.stateMachine.transition(
      request,
      balance,
      RequestStatus.SYNCING_TO_HCM,
    );
    await this.requestRepo.save(syncing);

    try {
      const hcmResponse = await this.hcmClient.submitTimeOff({
        employee_id: request.employee_id,
        location_id: request.location_id,
        leave_type: request.leave_type,
        days: Number(request.days_requested),
        start_date: request.start_date,
        end_date: request.end_date,
      });

      const fresh = await this.balanceService.getBalance(
        request.employee_id,
        request.location_id,
        request.leave_type,
      );
      const { request: confirmed, balance: confirmedBal } = this.stateMachine.transition(
        syncing,
        fresh,
        RequestStatus.CONFIRMED,
        { hcm_reference_id: hcmResponse.reference_id },
      );
      await this.requestRepo.save(confirmed);
      if (confirmedBal) await this.balanceService.saveWithLock(confirmedBal);

      await this.syncLogger.log({
        event_type: SyncEventType.REALTIME_SUBMIT,
        employee_id: request.employee_id,
        request_id: request.id,
        direction: SyncDirection.OUTBOUND,
        hcm_response_code: 200,
        status: SyncStatus.SUCCESS,
        payload: { reference_id: hcmResponse.reference_id },
      });
    } catch (error: unknown) {
      const isHcmErr = error instanceof HcmApiError;
      const status = isHcmErr ? error.status : 0;
      const retryable = isHcmErr ? error.isRetryable : true;
      const message = error instanceof Error ? error.message : 'HCM sync failed';
      this.logger.error(
        `Sync to HCM failed for request ${requestId} (attempt ${attempt}): ${message}`,
      );

      const freshReq = await this.requestRepo.findOne({
        where: { id: requestId },
      });
      if (!freshReq || freshReq.status === RequestStatus.CANCELLED) return;

      const { request: failed } = this.stateMachine.transition(
        freshReq,
        null,
        RequestStatus.SYNC_FAILED,
        { rejection_reason: message },
      );
      await this.requestRepo.save(failed);

      await this.syncLogger.log({
        event_type: SyncEventType.REALTIME_SUBMIT,
        employee_id: request.employee_id,
        request_id: request.id,
        direction: SyncDirection.OUTBOUND,
        hcm_response_code: status,
        status: SyncStatus.FAILURE,
        error_message: message,
      });

      if (retryable && attempt < this.maxRetries()) {
        await this.enqueueRetry(requestId, attempt + 1);
      } else {
        const again = await this.requestRepo.findOne({
          where: { id: requestId },
        });
        if (!again || again.status !== RequestStatus.SYNC_FAILED) return;
        const { request: review } = this.stateMachine.transition(
          again,
          null,
          RequestStatus.REQUIRES_REVIEW,
        );
        await this.requestRepo.save(review);
      }
    }
  }

  /** Schedules a retry with exponential backoff. Executes inline under SYNC_TEST_IMMEDIATE. */
  async enqueueRetry(requestId: string, attempt: number): Promise<void> {
    const delay = this.baseDelay() * Math.pow(2, Math.max(0, attempt - 2));
    if (process.env.SYNC_TEST_IMMEDIATE === 'true') {
      await this.syncRequestToHcm(requestId, attempt);
      return;
    }
    setTimeout(() => {
      this.syncRequestToHcm(requestId, attempt).catch((err: unknown) =>
        this.logger.error(
          `Retry attempt ${attempt} failed: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    }, delay);
  }
}
