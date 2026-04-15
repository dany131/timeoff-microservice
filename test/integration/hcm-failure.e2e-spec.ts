import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { RequestStatus } from '@common/enums/request-status.enum';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { SyncEventLog } from '@sync/entities/sync-event-log.entity';
import { nextPort } from '../helpers/port';
import { EMP_HEADERS, MGR_HEADERS, futureDate, seedBalance } from '../helpers/seed';
import { createTestApp } from '../helpers/test-app.factory';
import { MockHcmServer } from '../mock-hcm/mock-hcm-server';

describe('HCM Failure (TC-008)', () => {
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

  it('TC-008: HCM down with 5xx → retries → REQUIRES_REVIEW; balance stays reserved', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    hcm.state.setBalance('EMP001', 'LOC1', 'VACATION', 10);
    hcm.setMode('failure', { failure_rate: 1.0 });

    const server = app.getHttpServer();
    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC008-A')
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

    const final = await request(server).get(`/api/v1/requests/${create.body.id}`).set(EMP_HEADERS);
    expect(final.body.status).toBe(RequestStatus.REQUIRES_REVIEW);

    const bal = await request(server).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    expect(bal.body[0].pending_deductions).toBe(3);
    expect(bal.body[0].available_balance).toBe(7);

    const logs: Repository<SyncEventLog> = app.get(getRepositoryToken(SyncEventLog));
    const failures = await logs.find({ where: { status: 'FAILURE' } });
    expect(failures.length).toBeGreaterThanOrEqual(1);
  });
});
