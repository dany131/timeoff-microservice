import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { RequestStatus } from '@common/enums/request-status.enum';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { SyncEventLog } from '@sync/entities/sync-event-log.entity';
import { assertBalanceIntegrity } from '../helpers/assertions';
import { nextPort } from '../helpers/port';
import {
  ADMIN_HEADERS,
  EMP_HEADERS,
  HCM_HEADERS,
  MGR_HEADERS,
  futureDate,
  seedBalance,
} from '../helpers/seed';
import { createTestApp } from '../helpers/test-app.factory';
import { MockHcmServer } from '../mock-hcm/mock-hcm-server';

describe('TC-021 → TC-035: expanded edge cases, failures, authorization', () => {
  let app: INestApplication;
  let hcm: MockHcmServer;

  beforeAll(async () => {
    const port = nextPort();
    hcm = new MockHcmServer(port);
    await hcm.start();
    process.env.HCM_API_TIMEOUT_MS = '500';
    process.env.HCM_SYNC_RETRY_MAX = '2';
    process.env.HCM_SYNC_RETRY_BASE_MS = '1';
    app = await createTestApp(`http://localhost:${port}/api`);
  });

  afterAll(async () => {
    await app.close();
    await hcm.stop();
    delete process.env.HCM_API_TIMEOUT_MS;
    delete process.env.HCM_SYNC_RETRY_MAX;
    delete process.env.HCM_SYNC_RETRY_BASE_MS;
  });

  beforeEach(async () => {
    hcm.state.reset();
    hcm.setMode('normal');
    hcm.state.setBalance('EMP001', 'LOC1', 'VACATION', 10);
    const bal: Repository<BalanceLedger> = app.get(getRepositoryToken(BalanceLedger));
    const reqRepo: Repository<TimeOffRequest> = app.get(getRepositoryToken(TimeOffRequest));
    await reqRepo.clear();
    await bal.clear();
  });

  interface BalanceRow {
    hcm_balance: number;
    pending_deductions: number;
    confirmed_deductions: number;
    available_balance: number;
    version?: number;
  }

  async function readBalance(): Promise<BalanceRow> {
    const res = await request(app.getHttpServer()).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    return res.body[0];
  }

  // ---------------- TC-021 ----------------
  it('TC-021: request exceeds balance → rejected on approve, nothing reserved', async () => {
    await seedBalance(app, { hcm_balance: 5, available_balance: 5 });
    const server = app.getHttpServer();

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC021-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(10),
        days_requested: 8,
      })
      .expect(201);

    const res = await request(server)
      .patch(`/api/v1/requests/${create.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' });
    expect([400, 409]).toContain(res.status);
    expect(res.body.message).toMatch(/insufficient/i);

    const b = await readBalance();
    expect(b.pending_deductions).toBe(0);
    expect(b.available_balance).toBe(5);
    assertBalanceIntegrity(b);
  });

  // ---------------- TC-022 ----------------
  it('TC-022: request exactly equals balance (boundary); second 0.5-day fails', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC022-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(12),
        days_requested: 10,
      })
      .expect(201);

    await request(server)
      .patch(`/api/v1/requests/${create.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' })
      .expect(200);

    const bMid = await readBalance();
    expect(bMid.available_balance).toBe(0);
    assertBalanceIntegrity(bMid);

    const second = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC022-B')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(20),
        end_date: futureDate(20),
        days_requested: 0.5,
      })
      .expect(201);

    const rejected = await request(server)
      .patch(`/api/v1/requests/${second.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' });
    expect([400, 409]).toContain(rejected.status);
    expect(rejected.body.message).toMatch(/insufficient/i);

    const bFinal = await readBalance();
    assertBalanceIntegrity(bFinal);
  });

  // ---------------- TC-023 ----------------
  it('TC-023: cancel from PENDING_APPROVAL has no balance impact', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC023-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(5),
        days_requested: 3,
      })
      .expect(201);
    expect(create.body.status).toBe(RequestStatus.PENDING_APPROVAL);

    const before = await readBalance();
    assertBalanceIntegrity(before);

    const cancelled = await request(server)
      .patch(`/api/v1/requests/${create.body.id}/cancel`)
      .set(EMP_HEADERS)
      .send({})
      .expect(200);
    expect(cancelled.body.status).toBe(RequestStatus.CANCELLED);

    const after = await readBalance();
    expect(after.pending_deductions).toBe(0);
    expect(after.available_balance).toBe(10);
    assertBalanceIntegrity(after);
  });

  // ---------------- TC-024 ----------------
  it('TC-024: manager denies request (full e2e), balance untouched, new request possible', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC024-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(5),
        days_requested: 3,
      })
      .expect(201);

    const denied = await request(server)
      .patch(`/api/v1/requests/${create.body.id}/deny`)
      .set(MGR_HEADERS)
      .send({
        manager_id: 'MGR001',
        rejection_reason: 'Insufficient team coverage',
      })
      .expect(200);
    expect(denied.body.status).toBe(RequestStatus.DENIED);
    expect(denied.body.rejection_reason).toBe('Insufficient team coverage');

    const b = await readBalance();
    expect(b.available_balance).toBe(10);
    expect(b.pending_deductions).toBe(0);
    assertBalanceIntegrity(b);

    const fresh = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC024-B')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(15),
        end_date: futureDate(17),
        days_requested: 3,
      })
      .expect(201);
    expect(fresh.body.status).toBe(RequestStatus.PENDING_APPROVAL);
  });

  // ---------------- TC-025 ----------------
  it('TC-025: approving an already-cancelled request rejects, no state change', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC025-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(5),
        days_requested: 3,
      })
      .expect(201);

    await request(server)
      .patch(`/api/v1/requests/${create.body.id}/cancel`)
      .set(EMP_HEADERS)
      .send({})
      .expect(200);

    const res = await request(server)
      .patch(`/api/v1/requests/${create.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' });
    expect([400, 409]).toContain(res.status);

    const after = await request(server).get(`/api/v1/requests/${create.body.id}`).set(EMP_HEADERS);
    expect(after.body.status).toBe(RequestStatus.CANCELLED);

    const b = await readBalance();
    assertBalanceIntegrity(b);
  });

  // ---------------- TC-026 ----------------
  it('TC-026: HCM timeout → SYNC_FAILED path, balance stays reserved', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    hcm.setMode('latency', { delay_ms: 1500 });

    const server = app.getHttpServer();
    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC026-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(5),
        days_requested: 3,
      })
      .expect(201);

    await request(server)
      .patch(`/api/v1/requests/${create.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' })
      .expect(200);

    const cur = await request(server).get(`/api/v1/requests/${create.body.id}`).set(EMP_HEADERS);
    expect([RequestStatus.SYNC_FAILED, RequestStatus.REQUIRES_REVIEW]).toContain(cur.body.status);

    const b = await readBalance();
    expect(b.pending_deductions).toBe(3);
    expect(b.available_balance).toBe(7);
    assertBalanceIntegrity(b);
  }, 20000);

  // ---------------- TC-027 ----------------
  it('TC-027: HCM returns malformed 200 → SYNC_FAILED, balance reserved, error logged', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    hcm.setMode('malformed');

    const server = app.getHttpServer();
    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC027-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(5),
        days_requested: 3,
      })
      .expect(201);

    await request(server)
      .patch(`/api/v1/requests/${create.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' })
      .expect(200);

    const cur = await request(server).get(`/api/v1/requests/${create.body.id}`).set(EMP_HEADERS);
    expect([RequestStatus.SYNC_FAILED, RequestStatus.REQUIRES_REVIEW]).toContain(cur.body.status);

    const b = await readBalance();
    expect(b.pending_deductions).toBe(3);
    expect(b.available_balance).toBe(7);
    assertBalanceIntegrity(b);

    const logs: Repository<SyncEventLog> = app.get(getRepositoryToken(SyncEventLog));
    const failures = await logs.find({ where: { status: 'FAILURE' } });
    expect(failures.length).toBeGreaterThanOrEqual(1);
    expect(failures.some((f) => (f.error_message || '').match(/reference_id|malformed/i))).toBe(
      true,
    );
  });

  // ---------------- TC-028 ----------------
  describe('TC-028: admin resolves REQUIRES_REVIEW', () => {
    async function getToRequiresReview(idempotencyKey: string): Promise<string> {
      hcm.setMode('rejection');
      const server = app.getHttpServer();
      const create = await request(server)
        .post('/api/v1/requests')
        .set(EMP_HEADERS)
        .set('Idempotency-Key', idempotencyKey)
        .send({
          employee_id: 'EMP001',
          location_id: 'LOC1',
          start_date: futureDate(3),
          end_date: futureDate(5),
          days_requested: 3,
        })
        .expect(201);
      await request(server)
        .patch(`/api/v1/requests/${create.body.id}/approve`)
        .set(MGR_HEADERS)
        .send({ manager_id: 'MGR001' })
        .expect(200);
      const got = await request(server).get(`/api/v1/requests/${create.body.id}`).set(EMP_HEADERS);
      expect(got.body.status).toBe(RequestStatus.REQUIRES_REVIEW);
      return create.body.id;
    }

    it('TC-028a: CANCEL restores balance', async () => {
      await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
      const id = await getToRequiresReview('TC028a-A');

      const res = await request(app.getHttpServer())
        .post(`/api/v1/admin/requests/${id}/resolve`)
        .set(ADMIN_HEADERS)
        .send({ action: 'CANCEL' })
        .expect(201);
      expect(res.body.status).toBe(RequestStatus.CANCELLED);

      const b = await readBalance();
      expect(b.pending_deductions).toBe(0);
      expect(b.available_balance).toBe(10);
      assertBalanceIntegrity(b);
    });

    it('TC-028b: RETRY re-attempts sync (succeeds when HCM recovers)', async () => {
      await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
      const id = await getToRequiresReview('TC028b-A');

      hcm.setMode('normal');
      hcm.state.setBalance('EMP001', 'LOC1', 'VACATION', 10);

      const res = await request(app.getHttpServer())
        .post(`/api/v1/admin/requests/${id}/resolve`)
        .set(ADMIN_HEADERS)
        .send({ action: 'RETRY' })
        .expect(201);
      expect(res.body.status).toBe(RequestStatus.CONFIRMED);

      const b = await readBalance();
      expect(b.pending_deductions).toBe(0);
      expect(b.confirmed_deductions).toBe(3);
      expect(b.available_balance).toBe(7);
      assertBalanceIntegrity(b);
    });

    it('TC-028c: FORCE_CONFIRM marks CONFIRMED and logs MANUAL_CONFIRM', async () => {
      await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
      const id = await getToRequiresReview('TC028c-A');

      const res = await request(app.getHttpServer())
        .post(`/api/v1/admin/requests/${id}/resolve`)
        .set(ADMIN_HEADERS)
        .send({ action: 'FORCE_CONFIRM' })
        .expect(201);
      expect(res.body.status).toBe(RequestStatus.CONFIRMED);

      const b = await readBalance();
      expect(b.pending_deductions).toBe(0);
      expect(b.confirmed_deductions).toBe(3);
      expect(b.available_balance).toBe(7);
      assertBalanceIntegrity(b);

      const logs: Repository<SyncEventLog> = app.get(getRepositoryToken(SyncEventLog));
      const all = await logs.find();
      expect(
        all.some(
          (e: SyncEventLog) =>
            (e.payload as { type?: string } | null)?.type === 'MANUAL_CONFIRM' &&
            e.request_id === id,
        ),
      ).toBe(true);
    });
  });

  // ---------------- TC-029 ----------------
  it('TC-029: sequential approvals that exceed balance: second fails', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    hcm.setMode('failure', { failure_rate: 1.0 });
    const server = app.getHttpServer();

    const a = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC029-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(9),
        days_requested: 6,
      })
      .expect(201);
    const b = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC029-B')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(15),
        end_date: futureDate(21),
        days_requested: 6,
      })
      .expect(201);

    await request(server)
      .patch(`/api/v1/requests/${a.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' })
      .expect(200);

    const res = await request(server)
      .patch(`/api/v1/requests/${b.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' });
    expect([400, 409]).toContain(res.status);
    expect(res.body.message).toMatch(/insufficient/i);

    const getB = await request(server).get(`/api/v1/requests/${b.body.id}`).set(EMP_HEADERS);
    expect(getB.body.status).toBe(RequestStatus.PENDING_APPROVAL);

    const bal = await readBalance();
    expect(bal.pending_deductions).toBe(6);
    expect(bal.available_balance).toBe(4);
    assertBalanceIntegrity(bal);
  });

  // ---------------- TC-030 ----------------
  it('TC-030: batch sync makes approved request unfulfillable → flagged, not auto-cancelled', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    hcm.setMode('failure', { failure_rate: 1.0 });
    const server = app.getHttpServer();

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC030-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(12),
        days_requested: 8,
      })
      .expect(201);

    await request(server)
      .patch(`/api/v1/requests/${create.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' })
      .expect(200);

    const mid = await readBalance();
    expect(mid.pending_deductions).toBe(8);
    expect(mid.available_balance).toBe(2);
    assertBalanceIntegrity(mid);

    const batch = await request(server)
      .post('/api/v1/hcm/batch-sync')
      .set(HCM_HEADERS)
      .send({
        records: [
          {
            employee_id: 'EMP001',
            location_id: 'LOC1',
            leave_type: 'VACATION',
            balance: 5,
          },
        ],
      });
    expect(batch.body.decreased).toBe(1);

    const report = await request(server)
      .get('/api/v1/admin/reconciliation-report')
      .set(ADMIN_HEADERS)
      .expect(200);
    expect(report.body.flaggedForReview.length).toBeGreaterThanOrEqual(1);
    const flag = report.body.flaggedForReview[0];
    expect(flag.request_ids).toContain(create.body.id);

    const reqState = await request(server)
      .get(`/api/v1/requests/${create.body.id}`)
      .set(EMP_HEADERS);
    expect(reqState.body.status).not.toBe(RequestStatus.CANCELLED);

    const bAfter = await readBalance();
    assertBalanceIntegrity(bAfter);
  });

  // ---------------- TC-031 ----------------
  it('TC-031: days_requested inconsistent with single-day date range is rejected', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();

    const res = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC031-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(5),
        end_date: futureDate(5),
        days_requested: 5,
      })
      .expect(400);
    expect(res.body.message).toMatch(/days_requested|range/i);
  });

  // ---------------- TC-032 ----------------
  it('TC-032: employee cannot view balances of another employee', async () => {
    await seedBalance(app, {
      employee_id: 'EMP002',
      hcm_balance: 10,
      available_balance: 10,
    });
    const res = await request(app.getHttpServer())
      .get('/api/v1/balances/EMP002')
      .set({ 'x-user-role': 'EMPLOYEE', 'x-employee-id': 'EMP001' });
    expect(res.status).toBe(403);
  });

  it('TC-032: employee can view their own balances', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const res = await request(app.getHttpServer())
      .get('/api/v1/balances/EMP001')
      .set(EMP_HEADERS)
      .expect(200);
    expect(res.body[0].hcm_balance).toBe(10);
    assertBalanceIntegrity(res.body[0]);
  });

  it('TC-032: manager can view any employee balances', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    await request(app.getHttpServer()).get('/api/v1/balances/EMP001').set(MGR_HEADERS).expect(200);
  });

  // ---------------- TC-033 ----------------
  it('TC-033: user cannot approve their own request (even with MANAGER role)', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC033-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(5),
        days_requested: 3,
      })
      .expect(201);

    const res = await request(server)
      .patch(`/api/v1/requests/${create.body.id}/approve`)
      .set({ 'x-user-role': 'MANAGER', 'x-employee-id': 'EMP001' })
      .send({ manager_id: 'EMP001' });
    expect(res.status).toBe(403);

    const b = await readBalance();
    expect(b.pending_deductions).toBe(0);
    expect(b.available_balance).toBe(10);
    assertBalanceIntegrity(b);
  });

  // ---------------- TC-034 ----------------
  it('TC-034: EMPLOYEE cannot access admin sync-events', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/sync-events')
      .set(EMP_HEADERS);
    expect(res.status).toBe(403);
  });

  it('TC-034: MANAGER cannot resolve admin requests', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/admin/requests/any-id/resolve')
      .set(MGR_HEADERS)
      .send({ action: 'CANCEL' });
    expect(res.status).toBe(403);
  });

  it('TC-034: ADMIN can access admin endpoints', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/sync-events')
      .set(ADMIN_HEADERS)
      .expect(200);
  });
});
