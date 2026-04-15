import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { RequestStatus } from '@common/enums/request-status.enum';
import { SyncDirection, SyncEventType, SyncStatus } from '@common/enums/sync-event-type.enum';
import { round2 } from '@common/utils/money';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { SyncLoggerService } from '@sync/sync-logger.service';

export interface HcmBatchRecord {
  employee_id: string;
  location_id: string;
  leave_type: string;
  balance: number;
}

export interface ReconciliationFlag {
  employee_id: string;
  location_id: string;
  leave_type: string;
  available_balance: number;
  reason: string;
  request_ids?: string[];
}

export interface ReconciliationReport {
  matched: number;
  increased: number;
  decreased: number;
  newEntries: number;
  orphaned: number;
  duplicates: number;
  flaggedForReview: ReconciliationFlag[];
  errors: string[];
  completed_at: Date;
}

@Injectable()
export class BatchReconciler {
  private readonly logger = new Logger(BatchReconciler.name);
  private lastReport: ReconciliationReport | null = null;

  constructor(
    @InjectRepository(BalanceLedger)
    private readonly balanceRepo: Repository<BalanceLedger>,
    @InjectRepository(TimeOffRequest)
    private readonly requestRepo: Repository<TimeOffRequest>,
    private readonly config: ConfigService,
    private readonly syncLogger: SyncLoggerService,
  ) {}

  private tolerance(): number {
    return this.config.get<number>('BALANCE_RECONCILIATION_TOLERANCE', 0.5);
  }

  /** Returns the most recent reconciliation report, or null if none has run. */
  getLastReport(): ReconciliationReport | null {
    return this.lastReport;
  }

  /** Applies an HCM batch balance payload, classifying each record as match/increase/decrease/new/orphaned and flagging drift. */
  async reconcile(batchRecords: HcmBatchRecord[]): Promise<ReconciliationReport> {
    const report: ReconciliationReport = {
      matched: 0,
      increased: 0,
      decreased: 0,
      newEntries: 0,
      orphaned: 0,
      duplicates: 0,
      flaggedForReview: [],
      errors: [],
      completed_at: new Date(),
    };

    const batchMap = new Map<string, HcmBatchRecord>();
    for (const record of batchRecords) {
      const key = `${record.employee_id}|${record.location_id}|${record.leave_type}`;
      if (batchMap.has(key)) {
        report.duplicates++;
        await this.syncLogger.log({
          event_type: SyncEventType.RECONCILIATION,
          direction: SyncDirection.INBOUND,
          status: SyncStatus.WARNING,
          employee_id: record.employee_id,
          payload: { type: 'BATCH_DUPLICATE', key, balance: record.balance },
        });
      }
      batchMap.set(key, record);
    }

    const TOLERANCE = this.tolerance();

    for (const [, record] of batchMap) {
      try {
        const local = await this.balanceRepo.findOne({
          where: {
            employee_id: record.employee_id,
            location_id: record.location_id,
            leave_type: record.leave_type,
          },
        });

        if (!local) {
          const newEntry = this.balanceRepo.create({
            employee_id: record.employee_id,
            location_id: record.location_id,
            leave_type: record.leave_type,
            hcm_balance: round2(record.balance),
            pending_deductions: 0,
            confirmed_deductions: 0,
            available_balance: round2(record.balance),
            version: 1,
            last_hcm_sync_at: new Date(),
          });
          await this.balanceRepo.save(newEntry);
          report.newEntries++;
          await this.syncLogger.log({
            event_type: SyncEventType.RECONCILIATION,
            direction: SyncDirection.INBOUND,
            status: SyncStatus.SUCCESS,
            employee_id: record.employee_id,
            payload: { type: 'NEW_ENTRY', record },
          });
          continue;
        }

        const oldHcm = Number(local.hcm_balance);
        const pending = Number(local.pending_deductions);
        const confirmed = Number(local.confirmed_deductions);
        const expected = round2(oldHcm - confirmed);
        const newBalance = round2(Number(record.balance));
        const diff = round2(newBalance - expected);

        if (Math.abs(diff) <= TOLERANCE) {
          local.hcm_balance = newBalance;
          local.confirmed_deductions = 0;
          local.available_balance = round2(newBalance - pending);
          report.matched++;
        } else if (diff > TOLERANCE) {
          local.hcm_balance = newBalance;
          local.confirmed_deductions = 0;
          local.available_balance = round2(newBalance - pending);
          report.increased++;
          await this.syncLogger.log({
            event_type: SyncEventType.RECONCILIATION,
            direction: SyncDirection.INBOUND,
            status: SyncStatus.WARNING,
            employee_id: local.employee_id,
            payload: {
              type: 'POSITIVE_DRIFT',
              old_hcm_balance: oldHcm,
              new_hcm_balance: newBalance,
              diff,
            },
          });
        } else {
          local.hcm_balance = newBalance;
          local.confirmed_deductions = 0;
          local.available_balance = round2(newBalance - pending);
          report.decreased++;
          await this.syncLogger.log({
            event_type: SyncEventType.RECONCILIATION,
            direction: SyncDirection.INBOUND,
            status: SyncStatus.WARNING,
            employee_id: local.employee_id,
            payload: {
              type: 'NEGATIVE_DRIFT',
              old_hcm_balance: oldHcm,
              new_hcm_balance: newBalance,
              diff,
            },
          });

          if (local.available_balance < 0) {
            const busted = await this.requestRepo.find({
              where: {
                employee_id: local.employee_id,
                location_id: local.location_id,
                leave_type: local.leave_type,
                status: In([
                  RequestStatus.APPROVED_LOCAL,
                  RequestStatus.SYNCING_TO_HCM,
                  RequestStatus.SYNC_FAILED,
                  RequestStatus.REQUIRES_REVIEW,
                ]),
              },
            });
            report.flaggedForReview.push({
              employee_id: local.employee_id,
              location_id: local.location_id,
              leave_type: local.leave_type,
              available_balance: local.available_balance,
              reason: 'Balance went negative after batch reconciliation',
              request_ids: busted.map((r) => r.id),
            });
          }
        }

        local.last_hcm_sync_at = new Date();
        local.version += 1;
        await this.balanceRepo.save(local);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error(`Reconciliation error for record: ${message}`);
        report.errors.push(message);
      }
    }

    const allLocal = await this.balanceRepo.find();
    for (const local of allLocal) {
      const k = `${local.employee_id}|${local.location_id}|${local.leave_type}`;
      if (!batchMap.has(k)) {
        report.orphaned++;
        await this.syncLogger.log({
          event_type: SyncEventType.RECONCILIATION,
          direction: SyncDirection.INBOUND,
          status: SyncStatus.WARNING,
          employee_id: local.employee_id,
          payload: { type: 'ORPHANED_ENTRY', key: k },
        });
      }
    }

    await this.syncLogger.log({
      event_type: SyncEventType.BATCH_SYNC,
      direction: SyncDirection.INBOUND,
      status: SyncStatus.SUCCESS,
      payload: {
        matched: report.matched,
        increased: report.increased,
        decreased: report.decreased,
        newEntries: report.newEntries,
        orphaned: report.orphaned,
        duplicates: report.duplicates,
        flaggedCount: report.flaggedForReview.length,
      },
    });

    this.lastReport = report;
    return report;
  }
}
