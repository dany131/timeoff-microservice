import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { RequestStatus } from '@common/enums/request-status.enum';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { nextPort } from '../helpers/port';
import { EMP_HEADERS, MGR_HEADERS, dateFrom, futureDate, seedBalance } from '../helpers/seed';
import { createTestApp } from '../helpers/test-app.factory';
import { MockHcmServer } from '../mock-hcm/mock-hcm-server';
import { assertBalanceIntegrity } from '../helpers/assertions';

describe('Edge cases (TC-013 → TC-020)', () => {
  let app: INestApplication;
  let hcm: MockHcmServer;

  beforeAll(async () => {
    const port = nextPort();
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
    const bal: Repository<BalanceLedger> = app.get(getRepositoryToken(BalanceLedger));
    const reqRepo: Repository<TimeOffRequest> = app.get(getRepositoryToken(TimeOffRequest));
    await reqRepo.clear();
    await bal.clear();
  });

  it('TC-013: request for nonexistent balance dimension returns 400', async () => {
    await seedBalance(app, { leave_type: 'VACATION' });
    const server = app.getHttpServer();
    const res = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC013-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        leave_type: 'SICK',
        start_date: futureDate(3),
        end_date: futureDate(5),
        days_requested: 2,
      })
      .expect(400);
    expect(res.body.message).toMatch(/No balance record found/);
  });

  it('TC-014: start date in the past rejected', async () => {
    await seedBalance(app);
    const res = await request(app.getHttpServer())
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC014-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: dateFrom(-2),
        end_date: dateFrom(3),
        days_requested: 5,
      })
      .expect(400);
    expect(res.body.message).toMatch(/past/i);
  });

  it('TC-015: end date before start date rejected', async () => {
    await seedBalance(app);
    await request(app.getHttpServer())
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC015-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(10),
        end_date: futureDate(8),
        days_requested: 2,
      })
      .expect(400);
  });

  it('TC-016: overlapping dates rejected with 409', async () => {
    await seedBalance(app, { hcm_balance: 20, available_balance: 20 });
    const server = app.getHttpServer();

    await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC016-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(5),
        end_date: futureDate(7),
        days_requested: 3,
      })
      .expect(201);

    const res = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC016-B')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(6),
        end_date: futureDate(8),
        days_requested: 3,
      })
      .expect(409);
    expect(res.body.message).toMatch(/Overlapping/i);
  });

  it('TC-019: days_requested = 0 rejected', async () => {
    await seedBalance(app);
    await request(app.getHttpServer())
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC019-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(3),
        days_requested: 0,
      })
      .expect(400);
  });

  it('TC-019b: days_requested negative rejected', async () => {
    await seedBalance(app);
    await request(app.getHttpServer())
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC019-B')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(3),
        days_requested: -2,
      })
      .expect(400);
  });

  it('TC-020: half-day precision: 0.5 days ends at 9.5 (no floating point drift)', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    hcm.state.setBalance('EMP001', 'LOC1', 'VACATION', 10);
    const server = app.getHttpServer();

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC020-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(3),
        days_requested: 0.5,
      })
      .expect(201);

    const approved = await request(server)
      .patch(`/api/v1/requests/${create.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' })
      .expect(200);
    expect(approved.body.status).toBe(RequestStatus.CONFIRMED);

    const b = await request(server).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    expect(b.body[0].available_balance).toBe(9.5);
    expect(b.body[0].confirmed_deductions).toBe(0.5);
    expect(b.body[0].pending_deductions).toBe(0);
    assertBalanceIntegrity(b.body[0]);
  });
});
