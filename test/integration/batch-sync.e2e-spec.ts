import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { SyncEventLog } from '@sync/entities/sync-event-log.entity';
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
import { assertBalanceIntegrity } from '../helpers/assertions';

describe('Batch Sync Scenarios (TC-004–TC-007, TC-012, TC-017, TC-018)', () => {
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
    const repo: Repository<BalanceLedger> = app.get(getRepositoryToken(BalanceLedger));
    await repo.clear();
    const reqRepo: Repository<TimeOffRequest> = app.get(getRepositoryToken(TimeOffRequest));
    await reqRepo.clear();
  });

  it('TC-004: batch arriving while request is APPROVED_LOCAL preserves pending_deductions', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    hcm.state.setBalance('EMP001', 'LOC1', 'VACATION', 10);
    hcm.setMode('failure', { failure_rate: 1.0 });
    const server = app.getHttpServer();

    const create = await request(server)
      .post('/api/v1/requests')
      .set(EMP_HEADERS)
      .set('Idempotency-Key', 'TC004-A')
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

    const batchRes = await request(server)
      .post('/api/v1/hcm/batch-sync')
      .set(HCM_HEADERS)
      .send({
        records: [
          {
            employee_id: 'EMP001',
            location_id: 'LOC1',
            leave_type: 'VACATION',
            balance: 12,
          },
        ],
      })
      .expect(201);

    expect(batchRes.body.increased).toBe(1);

    const balances = await request(server).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    expect(balances.body[0].hcm_balance).toBe(12);
    expect(balances.body[0].pending_deductions).toBe(3);
    expect(balances.body[0].available_balance).toBe(9);
    assertBalanceIntegrity(balances.body[0]);
  });

  it('TC-005: batch shows increase (anniversary bonus)', async () => {
    await seedBalance(app, {
      hcm_balance: 10,
      confirmed_deductions: 2,
      available_balance: 8,
    });
    const server = app.getHttpServer();

    const res = await request(server)
      .post('/api/v1/hcm/batch-sync')
      .set(HCM_HEADERS)
      .send({
        records: [
          {
            employee_id: 'EMP001',
            location_id: 'LOC1',
            leave_type: 'VACATION',
            balance: 12,
          },
        ],
      })
      .expect(201);
    expect(res.body.increased).toBe(1);

    const b = await request(server).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    expect(b.body[0].hcm_balance).toBe(12);
    expect(b.body[0].confirmed_deductions).toBe(0);
    expect(b.body[0].available_balance).toBe(12);
    assertBalanceIntegrity(b.body[0]);
  });

  it('TC-006: batch shows unexpected decrease → drift flagged', async () => {
    await seedBalance(app, {
      hcm_balance: 10,
      confirmed_deductions: 2,
      available_balance: 8,
    });
    const server = app.getHttpServer();

    const res = await request(server)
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
    expect(res.body.decreased).toBe(1);

    const events = await request(server)
      .get('/api/v1/admin/sync-events?event_type=RECONCILIATION')
      .set(ADMIN_HEADERS);
    const found = events.body.find(
      (e: SyncEventLog) => (e.payload as { type?: string } | null)?.type === 'NEGATIVE_DRIFT',
    );
    expect(found).toBeDefined();
  });

  it('TC-007: new dimension creates new ledger entry', async () => {
    await seedBalance(app, {
      location_id: 'LOC1',
      hcm_balance: 10,
      available_balance: 10,
    });
    const server = app.getHttpServer();
    const res = await request(server)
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
          {
            employee_id: 'EMP001',
            location_id: 'LOC2',
            leave_type: 'VACATION',
            balance: 5,
          },
        ],
      });
    expect(res.body.newEntries).toBe(1);

    const b = await request(server).get('/api/v1/balances/EMP001/LOC2').set(EMP_HEADERS);
    expect(b.body[0].hcm_balance).toBe(5);
  });

  it('TC-012: post-confirmation batch matches, resets confirmed_deductions', async () => {
    await seedBalance(app, {
      hcm_balance: 10,
      confirmed_deductions: 3,
      available_balance: 7,
    });
    const server = app.getHttpServer();
    const res = await request(server)
      .post('/api/v1/hcm/batch-sync')
      .set(HCM_HEADERS)
      .send({
        records: [
          {
            employee_id: 'EMP001',
            location_id: 'LOC1',
            leave_type: 'VACATION',
            balance: 7,
          },
        ],
      });
    expect(res.body.matched).toBe(1);

    const b = await request(server).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    expect(b.body[0].hcm_balance).toBe(7);
    expect(b.body[0].confirmed_deductions).toBe(0);
    expect(b.body[0].available_balance).toBe(7);
    assertBalanceIntegrity(b.body[0]);
  });

  it('TC-017: empty batch rejected with 400, no mutations', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();
    await request(server)
      .post('/api/v1/hcm/batch-sync')
      .set(HCM_HEADERS)
      .send({ records: [] })
      .expect(400);

    const b = await request(server).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    expect(b.body[0].hcm_balance).toBe(10);
  });

  it('TC-018: duplicate dimension in batch: last-write-wins + BATCH_DUPLICATE warning', async () => {
    await seedBalance(app, { hcm_balance: 10, available_balance: 10 });
    const server = app.getHttpServer();
    const res = await request(server)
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
          {
            employee_id: 'EMP001',
            location_id: 'LOC1',
            leave_type: 'VACATION',
            balance: 12,
          },
        ],
      });
    expect(res.body.duplicates).toBe(1);
    const b = await request(server).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    expect(b.body[0].hcm_balance).toBe(12);

    const logs: Repository<SyncEventLog> = app.get(getRepositoryToken(SyncEventLog));
    const dupe = await logs.find();
    expect(
      dupe.some(
        (e: SyncEventLog) => (e.payload as { type?: string } | null)?.type === 'BATCH_DUPLICATE',
      ),
    ).toBe(true);
  });
});
