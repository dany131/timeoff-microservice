import { BadRequestException, Injectable } from '@nestjs/common';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { RequestStatus } from '@common/enums/request-status.enum';
import { addDays, round2, subDays } from '@common/utils/money';
import { TimeOffRequest } from './entities/time-off-request.entity';

export interface TransitionMetadata {
  rejection_reason?: string;
  hcm_reference_id?: string;
  manager_id?: string;
}

export const VALID_TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  [RequestStatus.PENDING_APPROVAL]: [
    RequestStatus.APPROVED_LOCAL,
    RequestStatus.DENIED,
    RequestStatus.CANCELLED,
  ],
  [RequestStatus.APPROVED_LOCAL]: [RequestStatus.SYNCING_TO_HCM, RequestStatus.CANCELLED],
  [RequestStatus.SYNCING_TO_HCM]: [RequestStatus.CONFIRMED, RequestStatus.SYNC_FAILED],
  [RequestStatus.SYNC_FAILED]: [
    RequestStatus.REQUIRES_REVIEW,
    RequestStatus.CANCELLED,
    RequestStatus.SYNCING_TO_HCM,
  ],
  [RequestStatus.REQUIRES_REVIEW]: [
    RequestStatus.CANCELLED,
    RequestStatus.APPROVED_LOCAL,
    RequestStatus.CONFIRMED,
  ],
  [RequestStatus.CONFIRMED]: [],
  [RequestStatus.DENIED]: [],
  [RequestStatus.CANCELLED]: [],
};

@Injectable()
export class RequestStateMachine {
  transition(
    request: TimeOffRequest,
    balance: BalanceLedger | null,
    targetStatus: RequestStatus,
    metadata: TransitionMetadata = {},
  ): { request: TimeOffRequest; balance: BalanceLedger | null } {
    const current = request.status;
    const allowed = VALID_TRANSITIONS[current] || [];
    if (!allowed.includes(targetStatus)) {
      throw new BadRequestException(`Invalid transition: ${current} → ${targetStatus}`);
    }

    const key = `${current}_${targetStatus}`;
    const days = Number(request.days_requested);

    switch (key) {
      case `${RequestStatus.PENDING_APPROVAL}_${RequestStatus.APPROVED_LOCAL}`: {
        if (!balance) {
          throw new BadRequestException('Balance ledger entry not found');
        }
        if (Number(balance.available_balance) < days) {
          throw new BadRequestException(
            `Insufficient balance: requested ${days} days but only ${balance.available_balance} available`,
          );
        }
        balance.pending_deductions = addDays(balance.pending_deductions, days);
        balance.available_balance = subDays(balance.available_balance, days);
        balance.version = (balance.version || 1) + 1;
        if (metadata.manager_id) request.manager_id = metadata.manager_id;
        break;
      }

      case `${RequestStatus.APPROVED_LOCAL}_${RequestStatus.SYNCING_TO_HCM}`: {
        break;
      }

      case `${RequestStatus.SYNCING_TO_HCM}_${RequestStatus.CONFIRMED}`:
      case `${RequestStatus.REQUIRES_REVIEW}_${RequestStatus.CONFIRMED}`: {
        if (!balance) {
          throw new BadRequestException('Balance ledger entry not found');
        }
        balance.pending_deductions = subDays(balance.pending_deductions, days);
        balance.confirmed_deductions = addDays(balance.confirmed_deductions, days);
        balance.version = (balance.version || 1) + 1;
        if (metadata.hcm_reference_id) {
          request.hcm_reference_id = metadata.hcm_reference_id;
        }
        break;
      }

      case `${RequestStatus.REQUIRES_REVIEW}_${RequestStatus.APPROVED_LOCAL}`: {
        break;
      }

      case `${RequestStatus.SYNCING_TO_HCM}_${RequestStatus.SYNC_FAILED}`: {
        if (metadata.rejection_reason) {
          request.rejection_reason = metadata.rejection_reason;
        }
        break;
      }

      case `${RequestStatus.SYNC_FAILED}_${RequestStatus.SYNCING_TO_HCM}`: {
        break;
      }

      case `${RequestStatus.SYNC_FAILED}_${RequestStatus.REQUIRES_REVIEW}`: {
        break;
      }

      case `${RequestStatus.APPROVED_LOCAL}_${RequestStatus.CANCELLED}`:
      case `${RequestStatus.SYNC_FAILED}_${RequestStatus.CANCELLED}`:
      case `${RequestStatus.REQUIRES_REVIEW}_${RequestStatus.CANCELLED}`: {
        if (!balance) {
          throw new BadRequestException('Balance ledger entry not found');
        }
        balance.pending_deductions = subDays(balance.pending_deductions, days);
        balance.available_balance = addDays(balance.available_balance, days);
        balance.version = (balance.version || 1) + 1;
        break;
      }

      case `${RequestStatus.PENDING_APPROVAL}_${RequestStatus.CANCELLED}`:
      case `${RequestStatus.PENDING_APPROVAL}_${RequestStatus.DENIED}`: {
        if (metadata.rejection_reason) {
          request.rejection_reason = metadata.rejection_reason;
        }
        if (metadata.manager_id) request.manager_id = metadata.manager_id;
        break;
      }

      default:
        throw new BadRequestException(`No side-effect definition for transition ${key}`);
    }

    request.status = targetStatus;

    if (balance) {
      const recalculated = round2(
        Number(balance.hcm_balance) -
          Number(balance.pending_deductions) -
          Number(balance.confirmed_deductions),
      );
      balance.available_balance = recalculated;
    }

    return { request, balance };
  }
}
