import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { nextPort } from '../helpers/port';
import { EMP_HEADERS, seedBalance } from '../helpers/seed';
import { createTestApp } from '../helpers/test-app.factory';
import { MockHcmServer } from '../mock-hcm/mock-hcm-server';

describe('Balance API (TC-008, TC-011)', () => {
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
  });

  it('TC-011: stale balance returns stale=true when last_hcm_sync_at > 24h', async () => {
    await seedBalance(app, {
      last_hcm_sync_at: new Date(Date.now() - 25 * 3600_000),
    });
    const server = app.getHttpServer();
    const res = await request(server).get('/api/v1/balances/EMP001').set(EMP_HEADERS).expect(200);
    expect(res.body[0].stale).toBe(true);
    expect(res.body[0].last_hcm_sync_at).toBeDefined();
  });

  it('fresh balance returns stale=false', async () => {
    await seedBalance(app, { last_hcm_sync_at: new Date() });
    const res = await request(app.getHttpServer()).get('/api/v1/balances/EMP001').set(EMP_HEADERS);
    expect(res.body[0].stale).toBe(false);
  });

  it('on-demand sync refreshes hcm_balance from HCM', async () => {
    await seedBalance(app, {
      hcm_balance: 5,
      available_balance: 5,
      last_hcm_sync_at: new Date(Date.now() - 30 * 3600_000),
    });
    hcm.state.setBalance('EMP001', 'LOC1', 'VACATION', 9);

    const res = await request(app.getHttpServer())
      .post('/api/v1/balances/sync')
      .set(EMP_HEADERS)
      .send({ employee_id: 'EMP001' })
      .expect(201);
    expect(res.body.synced).toBe(1);
    expect(res.body.balances[0].hcm_balance).toBe(9);

    const after = await request(app.getHttpServer())
      .get('/api/v1/balances/EMP001')
      .set(EMP_HEADERS);
    expect(after.body[0].stale).toBe(false);
    expect(after.body[0].hcm_balance).toBe(9);
  });
});
