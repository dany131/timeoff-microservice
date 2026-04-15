import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { RequestStatus } from '@common/enums/request-status.enum';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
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

describe('Admin API', () => {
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
    const b: Repository<BalanceLedger> = app.get(getRepositoryToken(BalanceLedger));
    const r: Repository<TimeOffRequest> = app.get(getRepositoryToken(TimeOffRequest));
    await r.clear();
    await b.clear();
  });

  it('reconciliation-report returns the last run', async () => {
    await seedBalance(app);
    await request(app.getHttpServer())
      .post('/api/v1/hcm/batch-sync')
      .set(HCM_HEADERS)
      .send({
        records: [
          {
            employee_id: 'EMP001',
            location_id: 'LOC1',
            leave_type: 'VACATION',
            balance: 10,
          },
        ],
      });
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/reconciliation-report')
      .set(ADMIN_HEADERS)
      .expect(200);
    expect(res.body.matched).toBe(1);
  });

  it('admin can resolve REQUIRES_REVIEW requests', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    hcm.setMode('rejection');

    const create = await request(app.getHttpServer())
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'ADM-A')
      .send({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        start_date: futureDate(3),
        end_date: futureDate(5),
        days_requested: 3,
      })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/api/v1/requests/${create.body.id}/approve`)
      .set(MGR_HEADERS)
      .send({ manager_id: 'MGR001' })
      .expect(200);

    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/requests/${create.body.id}/resolve`)
      .set(ADMIN_HEADERS)
      .send({});
    expect(res.body.status).toBe(RequestStatus.CANCELLED);

    const b = await request(app.getHttpServer()).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    expect(b.body[0].pending_deductions).toBe(0);
    expect(b.body[0].available_balance).toBe(10);
  });

  it('sync-status endpoint returns healthy', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/hcm/sync-status')
      .set(ADMIN_HEADERS)
      .expect(200);
    expect(res.body.healthy).toBe(true);
  });
});
