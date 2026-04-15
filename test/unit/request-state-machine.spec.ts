import { BadRequestException } from '@nestjs/common';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { RequestStatus } from '@common/enums/request-status.enum';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { RequestStateMachine } from '@request/request-state-machine';

function makeRequest(overrides: Partial<TimeOffRequest> = {}): TimeOffRequest {
  return {
    id: 'R1',
    employee_id: 'EMP001',
    location_id: 'LOC1',
    leave_type: 'VACATION',
    start_date: '2030-01-01',
    end_date: '2030-01-03',
    days_requested: 3,
    status: RequestStatus.PENDING_APPROVAL,
    hcm_reference_id: null,
    rejection_reason: null,
    manager_id: null,
    idempotency_key: 'key',
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  } as TimeOffRequest;
}

function makeBalance(overrides: Partial<BalanceLedger> = {}): BalanceLedger {
  return {
    id: 'B1',
    employee_id: 'EMP001',
    location_id: 'LOC1',
    leave_type: 'VACATION',
    hcm_balance: 10,
    pending_deductions: 0,
    confirmed_deductions: 0,
    available_balance: 10,
    version: 1,
    last_hcm_sync_at: new Date(),
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  } as BalanceLedger;
}

describe('RequestStateMachine', () => {
  let sm: RequestStateMachine;

  beforeEach(() => {
    sm = new RequestStateMachine();
  });

  describe('Valid transitions: PENDING_APPROVAL', () => {
    it('PENDING_APPROVAL → APPROVED_LOCAL deducts pending + available', () => {
      const req = makeRequest({ days_requested: 3 });
      const bal = makeBalance({ hcm_balance: 10, available_balance: 10 });

      const { request, balance } = sm.transition(req, bal, RequestStatus.APPROVED_LOCAL);

      expect(request.status).toBe(RequestStatus.APPROVED_LOCAL);
      expect(balance!.pending_deductions).toBe(3);
      expect(balance!.available_balance).toBe(7);
      expect(balance!.version).toBe(2);
    });

    it('PENDING_APPROVAL → APPROVED_LOCAL throws when insufficient balance', () => {
      const req = makeRequest({ days_requested: 15 });
      const bal = makeBalance({ hcm_balance: 10, available_balance: 10 });
      expect(() => sm.transition(req, bal, RequestStatus.APPROVED_LOCAL)).toThrow(
        BadRequestException,
      );
    });

    it('PENDING_APPROVAL → DENIED with no balance impact', () => {
      const req = makeRequest();
      const bal = makeBalance();
      const snap = { ...bal };
      const { request, balance } = sm.transition(req, bal, RequestStatus.DENIED, {
        rejection_reason: 'too busy',
      });
      expect(request.status).toBe(RequestStatus.DENIED);
      expect(request.rejection_reason).toBe('too busy');
      expect(balance!.pending_deductions).toBe(snap.pending_deductions);
      expect(balance!.available_balance).toBe(snap.available_balance);
    });

    it('PENDING_APPROVAL → CANCELLED with no balance impact', () => {
      const req = makeRequest();
      const bal = makeBalance();
      const { request, balance } = sm.transition(req, bal, RequestStatus.CANCELLED);
      expect(request.status).toBe(RequestStatus.CANCELLED);
      expect(balance!.pending_deductions).toBe(0);
    });
  });

  describe('Valid transitions: APPROVED_LOCAL', () => {
    it('APPROVED_LOCAL → SYNCING_TO_HCM with no balance change', () => {
      const req = makeRequest({ status: RequestStatus.APPROVED_LOCAL });
      const bal = makeBalance({
        pending_deductions: 3,
        available_balance: 7,
      });
      const snap = { ...bal };
      const { request, balance } = sm.transition(req, bal, RequestStatus.SYNCING_TO_HCM);
      expect(request.status).toBe(RequestStatus.SYNCING_TO_HCM);
      expect(balance!.pending_deductions).toBe(snap.pending_deductions);
      expect(balance!.available_balance).toBe(snap.available_balance);
    });

    it('APPROVED_LOCAL → CANCELLED restores pending + available', () => {
      const req = makeRequest({
        status: RequestStatus.APPROVED_LOCAL,
        days_requested: 3,
      });
      const bal = makeBalance({
        hcm_balance: 10,
        pending_deductions: 3,
        available_balance: 7,
      });
      const { balance } = sm.transition(req, bal, RequestStatus.CANCELLED);
      expect(balance!.pending_deductions).toBe(0);
      expect(balance!.available_balance).toBe(10);
    });
  });

  describe('Valid transitions: SYNCING_TO_HCM', () => {
    it('SYNCING_TO_HCM → CONFIRMED moves days to confirmed, net zero', () => {
      const req = makeRequest({
        status: RequestStatus.SYNCING_TO_HCM,
        days_requested: 3,
      });
      const bal = makeBalance({
        hcm_balance: 10,
        pending_deductions: 3,
        available_balance: 7,
      });
      const { request, balance } = sm.transition(req, bal, RequestStatus.CONFIRMED, {
        hcm_reference_id: 'HCM-42',
      });
      expect(request.status).toBe(RequestStatus.CONFIRMED);
      expect(request.hcm_reference_id).toBe('HCM-42');
      expect(balance!.pending_deductions).toBe(0);
      expect(balance!.confirmed_deductions).toBe(3);
      expect(balance!.available_balance).toBe(7);
    });

    it('SYNCING_TO_HCM → SYNC_FAILED keeps balance reserved', () => {
      const req = makeRequest({
        status: RequestStatus.SYNCING_TO_HCM,
        days_requested: 3,
      });
      const bal = makeBalance({
        hcm_balance: 10,
        pending_deductions: 3,
        available_balance: 7,
      });
      const { request, balance } = sm.transition(req, bal, RequestStatus.SYNC_FAILED, {
        rejection_reason: 'HCM down',
      });
      expect(request.status).toBe(RequestStatus.SYNC_FAILED);
      expect(request.rejection_reason).toBe('HCM down');
      expect(balance!.pending_deductions).toBe(3);
      expect(balance!.available_balance).toBe(7);
    });
  });

  describe('Valid transitions: SYNC_FAILED', () => {
    it('SYNC_FAILED → REQUIRES_REVIEW keeps reservation', () => {
      const req = makeRequest({
        status: RequestStatus.SYNC_FAILED,
        days_requested: 3,
      });
      const bal = makeBalance({
        pending_deductions: 3,
        available_balance: 7,
      });
      const { request, balance } = sm.transition(req, bal, RequestStatus.REQUIRES_REVIEW);
      expect(request.status).toBe(RequestStatus.REQUIRES_REVIEW);
      expect(balance!.pending_deductions).toBe(3);
    });

    it('SYNC_FAILED → SYNCING_TO_HCM (retry)', () => {
      const req = makeRequest({
        status: RequestStatus.SYNC_FAILED,
        days_requested: 3,
      });
      const bal = makeBalance({
        pending_deductions: 3,
        available_balance: 7,
      });
      const { request } = sm.transition(req, bal, RequestStatus.SYNCING_TO_HCM);
      expect(request.status).toBe(RequestStatus.SYNCING_TO_HCM);
    });

    it('SYNC_FAILED → CANCELLED releases reservation', () => {
      const req = makeRequest({
        status: RequestStatus.SYNC_FAILED,
        days_requested: 3,
      });
      const bal = makeBalance({
        hcm_balance: 10,
        pending_deductions: 3,
        available_balance: 7,
      });
      const { balance } = sm.transition(req, bal, RequestStatus.CANCELLED);
      expect(balance!.pending_deductions).toBe(0);
      expect(balance!.available_balance).toBe(10);
    });
  });

  describe('REQUIRES_REVIEW → CANCELLED', () => {
    it('restores balance', () => {
      const req = makeRequest({
        status: RequestStatus.REQUIRES_REVIEW,
        days_requested: 3,
      });
      const bal = makeBalance({
        hcm_balance: 10,
        pending_deductions: 3,
        available_balance: 7,
      });
      const { balance } = sm.transition(req, bal, RequestStatus.CANCELLED);
      expect(balance!.pending_deductions).toBe(0);
      expect(balance!.available_balance).toBe(10);
    });
  });

  describe('Invalid transitions throw', () => {
    const invalidPairs: [RequestStatus, RequestStatus][] = [
      [RequestStatus.PENDING_APPROVAL, RequestStatus.CONFIRMED],
      [RequestStatus.PENDING_APPROVAL, RequestStatus.SYNCING_TO_HCM],
      [RequestStatus.PENDING_APPROVAL, RequestStatus.SYNC_FAILED],
      [RequestStatus.PENDING_APPROVAL, RequestStatus.REQUIRES_REVIEW],
      [RequestStatus.APPROVED_LOCAL, RequestStatus.CONFIRMED],
      [RequestStatus.APPROVED_LOCAL, RequestStatus.DENIED],
      [RequestStatus.CONFIRMED, RequestStatus.CANCELLED],
      [RequestStatus.CONFIRMED, RequestStatus.DENIED],
      [RequestStatus.DENIED, RequestStatus.APPROVED_LOCAL],
      [RequestStatus.CANCELLED, RequestStatus.APPROVED_LOCAL],
      [RequestStatus.SYNCING_TO_HCM, RequestStatus.CANCELLED],
      [RequestStatus.SYNCING_TO_HCM, RequestStatus.REQUIRES_REVIEW],
    ];

    it.each(invalidPairs)('rejects %s → %s', (from, to) => {
      const req = makeRequest({ status: from });
      const bal = makeBalance();
      expect(() => sm.transition(req, bal, to)).toThrow(BadRequestException);
    });
  });

  describe('Half-day precision', () => {
    it('handles 0.5 days without floating point drift', () => {
      const req = makeRequest({
        status: RequestStatus.PENDING_APPROVAL,
        days_requested: 0.5,
      });
      const bal = makeBalance({ hcm_balance: 10, available_balance: 10 });
      const { balance } = sm.transition(req, bal, RequestStatus.APPROVED_LOCAL);
      expect(balance!.pending_deductions).toBe(0.5);
      expect(balance!.available_balance).toBe(9.5);
    });

    it('chained transitions maintain precision', () => {
      const req = makeRequest({
        status: RequestStatus.PENDING_APPROVAL,
        days_requested: 1.5,
      });
      const bal = makeBalance({ hcm_balance: 10, available_balance: 10 });
      const step1 = sm.transition(req, bal, RequestStatus.APPROVED_LOCAL);
      const step2 = sm.transition(step1.request, step1.balance, RequestStatus.SYNCING_TO_HCM);
      const step3 = sm.transition(step2.request, step2.balance, RequestStatus.CONFIRMED);
      expect(step3.balance!.pending_deductions).toBe(0);
      expect(step3.balance!.confirmed_deductions).toBe(1.5);
      expect(step3.balance!.available_balance).toBe(8.5);
    });
  });
});
