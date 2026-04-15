import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { CorrelationLogger } from '@common/logger/correlation.logger';
import { correlationStorage } from '@common/context/correlation-context';
import { EMP_HEADERS, seedBalance } from '../helpers/seed';
import { createTestApp } from '../helpers/test-app.factory';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('Correlation ID interceptor', () => {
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
    await seedBalance(app);
  });

  it('generates a UUID correlation id when none is provided', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/balances/EMP001')
      .set(EMP_HEADERS)
      .expect(200);

    const cid = res.headers['x-correlation-id'];
    expect(cid).toBeDefined();
    expect(UUID_RE.test(cid)).toBe(true);
  });

  it('echoes back a provided X-Correlation-Id header', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/balances/EMP001')
      .set({ ...EMP_HEADERS, 'x-correlation-id': 'test-123' })
      .expect(200);

    expect(res.headers['x-correlation-id']).toBe('test-123');
  });

  it('falls back to a generated UUID when the header is blank', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/balances/EMP001')
      .set({ ...EMP_HEADERS, 'x-correlation-id': '   ' })
      .expect(200);

    expect(UUID_RE.test(res.headers['x-correlation-id'])).toBe(true);
  });
});

describe('CorrelationLogger', () => {
  let stdoutSpy: jest.SpyInstance;
  let stderrSpy: jest.SpyInstance;

  beforeEach(() => {
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
    stderrSpy.mockRestore();
  });

  const allOutput = (): string =>
    [...stdoutSpy.mock.calls, ...stderrSpy.mock.calls].map((c) => String(c[0])).join('');

  it('prefixes string messages with the active correlation id', () => {
    const logger = new CorrelationLogger();
    correlationStorage.run({ correlationId: 'cid-abc' }, () => {
      logger.log('hello-log');
      logger.warn('hello-warn');
      logger.error('hello-error');
      logger.debug('hello-debug');
      logger.verbose('hello-verbose');
    });

    const out = allOutput();
    expect(out).toContain('[cid=cid-abc] hello-log');
    expect(out).toContain('[cid=cid-abc] hello-warn');
    expect(out).toContain('[cid=cid-abc] hello-error');
  });

  it('leaves messages untouched when no correlation id is active', () => {
    const logger = new CorrelationLogger();
    logger.log('no-cid');
    logger.warn('no-cid-warn');

    const out = allOutput();
    expect(out).toContain('no-cid');
    expect(out).not.toContain('[cid=');
  });

  it('does not modify non-string messages', () => {
    const logger = new CorrelationLogger();
    correlationStorage.run({ correlationId: 'cid-obj' }, () => {
      logger.log({ foo: 'bar' });
    });
    const out = allOutput();
    expect(out).not.toContain('[cid=cid-obj]');
  });
});
