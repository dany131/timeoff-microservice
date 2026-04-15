import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BalanceService } from '@balance/balance.service';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';

describe('BalanceService', () => {
  let service: BalanceService;
  let repo: Repository<BalanceLedger>;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'sqlite',
          database: ':memory:',
          entities: [BalanceLedger],
          synchronize: true,
        }),
        TypeOrmModule.forFeature([BalanceLedger]),
      ],
      providers: [
        BalanceService,
        {
          provide: ConfigService,
          useValue: { get: <T>(_: string, d: T): T => d },
        },
      ],
    }).compile();

    service = moduleRef.get(BalanceService);
    repo = moduleRef.get(getRepositoryToken(BalanceLedger));
  });

  afterEach(async () => {
    await repo.manager.connection.destroy();
  });

  async function seed(overrides: Partial<BalanceLedger> = {}): Promise<BalanceLedger> {
    return repo.save(
      repo.create({
        employee_id: 'EMP001',
        location_id: 'LOC1',
        leave_type: 'VACATION',
        hcm_balance: 10,
        pending_deductions: 0,
        confirmed_deductions: 0,
        available_balance: 10,
        version: 1,
        last_hcm_sync_at: new Date(),
        ...overrides,
      }),
    );
  }

  it('getBalances returns stale flag based on last_hcm_sync_at', async () => {
    const longAgo = new Date(Date.now() - 30 * 3600_000);
    await seed({ last_hcm_sync_at: longAgo });
    const balances = await service.getBalances('EMP001');
    expect(balances).toHaveLength(1);
    expect(balances[0].stale).toBe(true);
  });

  it('getBalances returns stale=false when recent', async () => {
    await seed({ last_hcm_sync_at: new Date() });
    const balances = await service.getBalances('EMP001');
    expect(balances[0].stale).toBe(false);
  });

  it('getBalances throws NotFound when no records', async () => {
    await expect(service.getBalances('NONE')).rejects.toThrow();
  });

  it('available_balance computed correctly', async () => {
    await seed({
      hcm_balance: 10,
      pending_deductions: 2,
      confirmed_deductions: 3,
      available_balance: 5,
    });
    const dto = (await service.getBalances('EMP001'))[0];
    expect(dto.available_balance).toBe(5);
  });

  it('saveWithLock throws on version mismatch', async () => {
    const b = await seed({ version: 1 });
    b.version = 5; // wrong
    await expect(service.saveWithLock(b)).rejects.toThrow();
  });

  it('saveWithLock succeeds on version match', async () => {
    const b = await seed({ version: 1 });
    b.version = 2;
    b.hcm_balance = 20;
    await expect(service.saveWithLock(b)).resolves.toBeTruthy();
    const reloaded = await service.getBalance('EMP001', 'LOC1', 'VACATION');
    expect(reloaded!.hcm_balance).toBe(20);
    expect(reloaded!.version).toBe(2);
  });

  it('updateFromHcm creates new entry if missing', async () => {
    const b = await service.updateFromHcm('EMP002', 'LOC2', 'VACATION', 15);
    expect(b.hcm_balance).toBe(15);
    expect(b.available_balance).toBe(15);
  });

  it('updateFromHcm recalculates available using pending/confirmed', async () => {
    await seed({
      hcm_balance: 10,
      pending_deductions: 2,
      confirmed_deductions: 1,
      available_balance: 7,
    });
    const b = await service.updateFromHcm('EMP001', 'LOC1', 'VACATION', 20);
    expect(b.hcm_balance).toBe(20);
    expect(b.available_balance).toBe(17);
  });
});
