import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { seedBalance } from '../helpers/seed';
import { createTestApp } from '../helpers/test-app.factory';

describe('Health endpoint', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    const repo: Repository<BalanceLedger> = app.get(getRepositoryToken(BalanceLedger));
    await repo.clear();
  });

  it('returns 503 with hcm_sync down when no sync has ever been recorded', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(503);
    expect(res.body.statusCode).toBe(503);
    expect(res.body.message.hcm_sync.status).toBe('down');
    expect(res.body.message.hcm_sync.message).toMatch(/No HCM sync/i);
  });

  it('returns 200 with database up and hcm_sync up when sync is fresh', async () => {
    await seedBalance(app, { last_hcm_sync_at: new Date() });
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.info.database.status).toBe('up');
    expect(res.body.info.hcm_sync.status).toBe('up');
    expect(res.body.info.hcm_sync.last_sync).toBeDefined();
  });

  it('reports hcm_sync up with a degraded message when last sync is > 24h old', async () => {
    await seedBalance(app, { last_hcm_sync_at: new Date(Date.now() - 25 * 3600_000) });
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(res.body.info.hcm_sync.status).toBe('up');
    expect(res.body.info.hcm_sync.message).toMatch(/hours ago/);
  });

  it('reports hcm_sync down when last sync is > 48h old', async () => {
    await seedBalance(app, { last_hcm_sync_at: new Date(Date.now() - 49 * 3600_000) });
    const res = await request(app.getHttpServer()).get('/api/v1/health').expect(503);
    expect(res.body.statusCode).toBe(503);
    expect(res.body.message.hcm_sync.status).toBe('down');
    expect(res.body.message.hcm_sync.message).toMatch(/hours ago/);
  });
});
