import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import { BalanceService } from '@balance/balance.service';
import { RequestStatus } from '@common/enums/request-status.enum';
import { CreateRequestDto } from './dto/create-request.dto';
import { TimeOffRequest } from './entities/time-off-request.entity';
import { RequestStateMachine } from './request-state-machine';
import { SyncService } from '@sync/sync.service';
import { SyncLoggerService } from '@sync/sync-logger.service';
import { SyncDirection, SyncEventType, SyncStatus } from '@common/enums/sync-event-type.enum';

@Injectable()
export class RequestService {
  private readonly logger = new Logger(RequestService.name);

  constructor(
    @InjectRepository(TimeOffRequest)
    private readonly repo: Repository<TimeOffRequest>,
    private readonly balanceService: BalanceService,
    private readonly stateMachine: RequestStateMachine,
    @Inject(forwardRef(() => SyncService))
    private readonly syncService: SyncService,
    private readonly syncLogger: SyncLoggerService,
  ) {}

  private today(): string {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.toISOString().slice(0, 10);
  }

  /** Creates a new PENDING_APPROVAL time-off request after validating dates, balance, overlap, and idempotency. */
  async create(dto: CreateRequestDto, idempotencyKey?: string): Promise<TimeOffRequest> {
    const leaveType = dto.leave_type || 'VACATION';

    const key = idempotencyKey || dto.idempotency_key || randomUUID();
    const existing = await this.repo.findOne({
      where: { idempotency_key: key },
    });
    if (existing) return existing;

    if (dto.start_date < this.today()) {
      throw new BadRequestException('Start date cannot be in the past');
    }
    if (dto.end_date < dto.start_date) {
      throw new BadRequestException('end_date must be greater than or equal to start_date');
    }
    if (!dto.days_requested || dto.days_requested <= 0) {
      throw new BadRequestException('days_requested must be greater than 0');
    }

    const start = new Date(dto.start_date);
    const end = new Date(dto.end_date);
    const inclusiveDays = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
    if (dto.days_requested > inclusiveDays) {
      throw new BadRequestException(
        `days_requested (${dto.days_requested}) exceeds the date range (${inclusiveDays} days between ${dto.start_date} and ${dto.end_date})`,
      );
    }

    const balance = await this.balanceService.getBalance(
      dto.employee_id,
      dto.location_id,
      leaveType,
    );
    if (!balance) {
      throw new BadRequestException(
        `No balance record found for ${leaveType} leave at ${dto.location_id} for employee ${dto.employee_id}`,
      );
    }

    const overlapping = await this.repo
      .createQueryBuilder('r')
      .where('r.employee_id = :eid', { eid: dto.employee_id })
      .andWhere('r.location_id = :loc', { loc: dto.location_id })
      .andWhere('r.leave_type = :lt', { lt: leaveType })
      .andWhere('r.status NOT IN (:...terminal)', {
        terminal: [RequestStatus.CANCELLED, RequestStatus.DENIED],
      })
      .andWhere('r.start_date <= :end', { end: dto.end_date })
      .andWhere('r.end_date >= :start', { start: dto.start_date })
      .getOne();
    if (overlapping) {
      throw new ConflictException(
        `Overlapping time-off request exists for these dates (request ${overlapping.id})`,
      );
    }

    const entity = this.repo.create({
      employee_id: dto.employee_id,
      location_id: dto.location_id,
      leave_type: leaveType,
      start_date: dto.start_date,
      end_date: dto.end_date,
      days_requested: dto.days_requested,
      status: RequestStatus.PENDING_APPROVAL,
      idempotency_key: key,
    });
    return this.repo.save(entity);
  }

  /** Loads a single request by id or throws NotFoundException. */
  async findById(id: string): Promise<TimeOffRequest> {
    const r = await this.repo.findOne({ where: { id } });
    if (!r) throw new NotFoundException(`Request ${id} not found`);
    return r;
  }

  /** Paginated list of requests, optionally filtered by employee id. */
  async list(
    employeeId?: string,
    page: number = 1,
    limit: number = 20,
  ): Promise<{ items: TimeOffRequest[]; total: number }> {
    const qb = this.repo
      .createQueryBuilder('r')
      .orderBy('r.created_at', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    if (employeeId) qb.andWhere('r.employee_id = :eid', { eid: employeeId });
    const [items, total] = await qb.getManyAndCount();
    return { items, total };
  }

  /** Returns all PENDING_APPROVAL requests assigned to a given manager. */
  async listTeamPending(managerId: string): Promise<TimeOffRequest[]> {
    return this.repo.find({
      where: [{ manager_id: managerId, status: RequestStatus.PENDING_APPROVAL }],
      order: { created_at: 'DESC' },
    });
  }

  /** Transitions PENDING_APPROVAL → APPROVED_LOCAL (reserves balance) and kicks off HCM sync. */
  async approve(requestId: string, managerId?: string): Promise<TimeOffRequest> {
    const request = await this.findById(requestId);
    const balance = await this.balanceService.getBalance(
      request.employee_id,
      request.location_id,
      request.leave_type,
    );

    const { request: updated, balance: updatedBal } = this.stateMachine.transition(
      request,
      balance,
      RequestStatus.APPROVED_LOCAL,
      { manager_id: managerId },
    );
    if (updatedBal) await this.balanceService.saveWithLock(updatedBal);
    await this.repo.save(updated);

    // Fire-and-forget sync (retries run async). Tests can await via SYNC_TEST_IMMEDIATE.
    if (process.env.SYNC_TEST_IMMEDIATE === 'true') {
      await this.syncService.syncRequestToHcm(updated.id);
    } else {
      this.syncService
        .syncRequestToHcm(updated.id)
        .catch((err: unknown) =>
          this.logger.error(
            `Background sync failed for request ${updated.id}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
    }

    return this.findById(updated.id);
  }

  /** Transitions PENDING_APPROVAL → DENIED. No balance impact. */
  async deny(requestId: string, managerId?: string, reason?: string): Promise<TimeOffRequest> {
    const request = await this.findById(requestId);
    const { request: updated } = this.stateMachine.transition(request, null, RequestStatus.DENIED, {
      manager_id: managerId,
      rejection_reason: reason,
    });
    return this.repo.save(updated);
  }

  /** Cancels a request from any non-terminal, non-CONFIRMED state and restores reserved balance if applicable. */
  async cancel(requestId: string): Promise<TimeOffRequest> {
    const request = await this.findById(requestId);

    if (
      request.status === RequestStatus.CANCELLED ||
      request.status === RequestStatus.DENIED ||
      request.status === RequestStatus.CONFIRMED
    ) {
      throw new BadRequestException(`Cannot cancel a request in state ${request.status}`);
    }

    const balance =
      request.status === RequestStatus.PENDING_APPROVAL
        ? null
        : await this.balanceService.getBalance(
            request.employee_id,
            request.location_id,
            request.leave_type,
          );

    const { request: updated, balance: updatedBal } = this.stateMachine.transition(
      request,
      balance,
      RequestStatus.CANCELLED,
    );
    if (updatedBal) await this.balanceService.saveWithLock(updatedBal);
    await this.repo.save(updated);
    return updated;
  }

  /** Admin-only resolution of REQUIRES_REVIEW requests: CANCEL restores balance, RETRY re-enters sync, FORCE_CONFIRM marks CONFIRMED. */
  async resolveReview(
    requestId: string,
    action: 'CANCEL' | 'RETRY' | 'FORCE_CONFIRM' = 'CANCEL',
  ): Promise<TimeOffRequest> {
    const request = await this.findById(requestId);
    if (request.status !== RequestStatus.REQUIRES_REVIEW) {
      throw new BadRequestException(`Request ${requestId} is not in REQUIRES_REVIEW`);
    }
    const balance = await this.balanceService.getBalance(
      request.employee_id,
      request.location_id,
      request.leave_type,
    );

    if (action === 'CANCEL') {
      const { request: updated, balance: updatedBal } = this.stateMachine.transition(
        request,
        balance,
        RequestStatus.CANCELLED,
      );
      if (updatedBal) await this.balanceService.saveWithLock(updatedBal);
      await this.repo.save(updated);
      return updated;
    }

    if (action === 'FORCE_CONFIRM') {
      const { request: updated, balance: updatedBal } = this.stateMachine.transition(
        request,
        balance,
        RequestStatus.CONFIRMED,
        { hcm_reference_id: request.hcm_reference_id || 'MANUAL_CONFIRM' },
      );
      if (updatedBal) await this.balanceService.saveWithLock(updatedBal);
      await this.repo.save(updated);
      await this.syncLogger.log({
        event_type: SyncEventType.REALTIME_SUBMIT,
        employee_id: updated.employee_id,
        request_id: updated.id,
        direction: SyncDirection.OUTBOUND,
        status: SyncStatus.SUCCESS,
        payload: { type: 'MANUAL_CONFIRM', resolved_by: 'ADMIN' },
      });
      return updated;
    }

    // RETRY — return to APPROVED_LOCAL (balance still reserved) and re-enter sync flow
    const { request: requeued } = this.stateMachine.transition(
      request,
      null,
      RequestStatus.APPROVED_LOCAL,
    );
    await this.repo.save(requeued);
    if (process.env.SYNC_TEST_IMMEDIATE === 'true') {
      await this.syncService.syncRequestToHcm(requeued.id);
    } else {
      this.syncService
        .syncRequestToHcm(requeued.id)
        .catch((err: unknown) =>
          this.logger.error(
            `RETRY sync failed for request ${requeued.id}: ${err instanceof Error ? err.message : String(err)}`,
          ),
        );
    }
    return this.findById(requeued.id);
  }
}
