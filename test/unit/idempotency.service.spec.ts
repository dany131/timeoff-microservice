import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { IdempotencyStore } from '@idempotency/entities/idempotency-store.entity';
import { IdempotencyService } from '@idempotency/idempotency.service';

describe('IdempotencyService', () => {
  let service: IdempotencyService;
  let repo: Repository<IdempotencyStore>;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'sqlite',
          database: ':memory:',
          entities: [IdempotencyStore],
          synchronize: true,
        }),
        TypeOrmModule.forFeature([IdempotencyStore]),
      ],
      providers: [
        IdempotencyService,
        {
          provide: ConfigService,
          useValue: { get: <T>(_: string, d: T): T => d },
        },
      ],
    }).compile();

    service = moduleRef.get(IdempotencyService);
    repo = moduleRef.get(getRepositoryToken(IdempotencyStore));
  });

  afterEach(async () => {
    await repo.manager.connection.destroy();
  });

  it('stores and retrieves response', async () => {
    await service.store('k1', 201, { id: 'R1' }, '/requests');
    const got = await service.get('k1');
    expect(got!.response_status).toBe(201);
    expect((got!.response_body as { id: string }).id).toBe('R1');
  });

  it('returns null for missing key', async () => {
    const got = await service.get('missing');
    expect(got).toBeNull();
  });

  it('handles empty key gracefully', async () => {
    expect(await service.get('')).toBeNull();
    await service.store('', 200, {}, '/');
  });

  it('different key creates separate entry', async () => {
    await service.store('k1', 200, { id: 'A' }, '/');
    await service.store('k2', 200, { id: 'B' }, '/');
    expect(((await service.get('k1'))!.response_body as { id: string }).id).toBe('A');
    expect(((await service.get('k2'))!.response_body as { id: string }).id).toBe('B');
  });

  it('expired entries are not returned', async () => {
    await service.store('old', 200, { id: 'X' }, '/');
    // Fake the created_at
    await repo.update(
      { idempotency_key: 'old' },
      { created_at: new Date(Date.now() - 25 * 3600_000) },
    );
    const got = await service.get('old');
    expect(got).toBeNull();
  });
});
