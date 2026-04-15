import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { RequestStatus } from '@common/enums/request-status.enum';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { nextPort } from '../helpers/port';
import { EMP_HEADERS, MGR_HEADERS, futureDate, seedBalance } from '../helpers/seed';
import { createTestApp } from '../helpers/test-app.factory';
import { MockHcmServer } from '../mock-hcm/mock-hcm-server';

describe('Concurrency (TC-003)', () => {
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
    hcm.state.setBalance('EMP001', 'LOC1', 'VACATION', 10);
    const balRepo: Repository<BalanceLedger> = app.get(getRepositoryToken(BalanceLedger));
    const reqRepo: Repository<TimeOffRequest> = app.get(getRepositoryToken(TimeOffRequest));
    await reqRepo.clear();
    await balRepo.clear();
  });

  it('TC-003: two concurrent approvals, insufficient combined balance → second fails', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();

    hcm.setMode('failure', { failure_rate: 1.0 });

    const reqA = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC003-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(9),
        days_requested: 6,
      })
      .expect(201);

    const reqB = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC003-B')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(15),
        end_date: futureDate(21),
        days_requested: 6,
      })
      .expect(201);

    const [resA, resB] = await Promise.all([
      request(server)
        .patch(`/api/v1/requests/${reqA.body.id}/approve`)
        .set(MGR_HEADERS)
        .send({ manager_id: 'MGR001' }),
      request(server)
        .patch(`/api/v1/requests/${reqB.body.id}/approve`)
        .set(MGR_HEADERS)
        .send({ manager_id: 'MGR001' }),
    ]);

    const results = [resA, resB];
    const approved = results.filter((r) => r.status === 200).length;
    const rejected = results.filter((r) => r.status === 400 || r.status === 409).length;

    expect(approved).toBe(1);
    expect(rejected).toBe(1);

    const bals = await request(server).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    const b = bals.body[0];
    const pending = b.pending_deductions;
    const confirmed = b.confirmed_deductions;
    const available = b.available_balance;
    expect(pending + available).toBe(b.hcm_balance - confirmed);

    const reqRepo: Repository<TimeOffRequest> = app.get(getRepositoryToken(TimeOffRequest));
    const all = await reqRepo.find();
    const approvedLocal = all.filter((r) =>
      [
        RequestStatus.APPROVED_LOCAL,
        RequestStatus.SYNCING_TO_HCM,
        RequestStatus.CONFIRMED,
        RequestStatus.SYNC_FAILED,
        RequestStatus.REQUIRES_REVIEW,
      ].includes(r.status),
    );
    expect(approvedLocal.length).toBe(1);
  });

  it('rapid sequential approvals properly serialize via optimistic locking', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();
    hcm.setMode('failure', { failure_rate: 1.0 });

    const creates = [];
    for (let i = 0; i < 4; i++) {
      creates.push(
        request(server)
          .post('/api/v1/requests')
          .set(EMP_HEADERS)
          .set('Idempotency-Key', `SEQ-${i}`)
          .send({
            employee_id: 'EMP001',
            location_id: 'LOC1',
            start_date: futureDate(3 + i * 10),
            end_date: futureDate(5 + i * 10),
            days_requested: 3,
          }),
      );
    }
    const createdResults = await Promise.all(creates);
    const ids = createdResults.map((r) => r.body.id);

    const results = [];
    for (const id of ids) {
      results.push(
        await request(server)
          .patch(`/api/v1/requests/${id}/approve`)
          .set(MGR_HEADERS)
          .send({ manager_id: 'MGR001' }),
      );
    }
    const approved = results.filter((r) => r.status === 200).length;
    expect(approved).toBeLessThanOrEqual(3);
    const rejected = results.filter((r) => r.status === 400).length;
    expect(rejected).toBeGreaterThanOrEqual(1);
  });
});
