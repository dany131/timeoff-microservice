import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { RequestStatus } from '@common/enums/request-status.enum';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { createTestApp } from '../helpers/test-app.factory';
import { nextPort } from '../helpers/port';
import { ADMIN_HEADERS, EMP_HEADERS, MGR_HEADERS, futureDate, seedBalance } from '../helpers/seed';
import { MockHcmServer } from '../mock-hcm/mock-hcm-server';
import { assertBalanceIntegrity } from '../helpers/assertions';

describe('Request Lifecycle (TC-001, TC-002, TC-009, TC-010)', () => {
  let app: INestApplication;
  let hcm: MockHcmServer;
  let port: number;

  beforeAll(async () => {
    port = nextPort();
    hcm = new MockHcmServer(port);
    await hcm.start();
    app = await createTestApp(`http://localhost:${port}/api`);
  });

  afterAll(async () => {
    await app.close();
    await hcm.stop();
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

  it('TC-001: happy path full lifecycle (PENDING → APPROVED → SYNCING → CONFIRMED)', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC001-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(5),
        days_requested: 3,
      })
      .expect(201);

    expect(create.body.status).toBe(RequestStatus.PENDING_APPROVAL);
    const requestId = create.body.id;

    const approve = await request(server)
      .patch(`/api/v1/requests/${requestId}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' })
      .expect(200);

    expect(approve.body.status).toBe(RequestStatus.CONFIRMED);
    expect(approve.body.hcm_reference_id).toMatch(/^HCM-/);

    const balances = await request(server)
      .get('/api/v1/balances/EMP001')
      .set(EMP_HEADERS)
      .expect(200);
    const b = balances.body[0];
    expect(b.pending_deductions).toBe(0);
    expect(b.confirmed_deductions).toBe(3);
    expect(b.available_balance).toBe(7);
    assertBalanceIntegrity(b);

    expect(hcm.state.filings.length).toBe(1);

    const events = await request(server)
      .get('/api/v1/admin/sync-events?event_type=REALTIME_SUBMIT')
      .set(ADMIN_HEADERS)
      .expect(200);
    expect(events.body.length).toBeGreaterThanOrEqual(1);
  });

  it('TC-002: HCM rejects → SYNC_FAILED → REQUIRES_REVIEW, balance stays reserved', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC002-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(7),
        days_requested: 5,
      })
      .expect(201);

    hcm.setMode('rejection');

    const approve = await request(server)
      .patch(`/api/v1/requests/${create.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' })
      .expect(200);

    expect(approve.body.status).toBe(RequestStatus.REQUIRES_REVIEW);

    const balances = await request(server)
      .get('/api/v1/balances/EMP001')
      .set(EMP_HEADERS)
      .expect(200);
    expect(balances.body[0].pending_deductions).toBe(5);
    expect(balances.body[0].available_balance).toBe(5);
    assertBalanceIntegrity(balances.body[0]);
  });

  it('TC-009: idempotent POST returns the same request, no duplicates', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();
    const body = {
      employee_id: 'EMP001',
      location_id: 'LOC1',
      start_date: futureDate(10),
      end_date: futureDate(11),
      days_requested: 2,
    };

    const r1 = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC009-KEY')
      .send(body)
      .expect(201);

    const r2 = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC009-KEY')
      .send(body);

    expect(r2.body.id).toBe(r1.body.id);

    const repo: Repository<TimeOffRequest> = app.get(getRepositoryToken(TimeOffRequest));
    const all = await repo.find();
    expect(all.filter((r) => r.idempotency_key === 'TC009-KEY')).toHaveLength(1);
  });

  it('TC-010: cancel after APPROVED_LOCAL restores balance', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();

    hcm.setMode('failure', { failure_rate: 1.0 });

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC010-A')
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

    let cur = await request(server)
      .get(`/api/v1/requests/${create.body.id}`)
      .set(EMP_HEADERS)
      .expect(200);
    expect([RequestStatus.SYNC_FAILED, RequestStatus.REQUIRES_REVIEW]).toContain(cur.body.status);

    const mid = await request(server).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    expect(mid.body[0].available_balance).toBe(7);

    await request(server)
      .patch(`/api/v1/requests/${create.body.id}/cancel`)
      .set(EMP_HEADERS)
      .send({})
      .expect(200);

    const after = await request(server).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    expect(after.body[0].pending_deductions).toBe(0);
    expect(after.body[0].available_balance).toBe(10);
    assertBalanceIntegrity(after.body[0]);

    cur = await request(server).get(`/api/v1/requests/${create.body.id}`).set(EMP_HEADERS);
    expect(cur.body.status).toBe(RequestStatus.CANCELLED);
  });
});
