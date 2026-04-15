import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { RequestStatus } from '@common/enums/request-status.enum';
import { BatchReconciler } from '@hcm/batch-reconciler';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { SyncEventLog } from '@sync/entities/sync-event-log.entity';
import { SyncLoggerService } from '@sync/sync-logger.service';

describe('BatchReconciler', () => {
  let reconciler: BatchReconciler;
  let balanceRepo: Repository<BalanceLedger>;
  let requestRepo: Repository<TimeOffRequest>;
  let logRepo: Repository<SyncEventLog>;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'sqlite',
          database: ':memory:',
          entities: [BalanceLedger, TimeOffRequest, SyncEventLog],
          synchronize: true,
        }),
        TypeOrmModule.forFeature([BalanceLedger, TimeOffRequest, SyncEventLog]),
      ],
      providers: [
        BatchReconciler,
        SyncLoggerService,
        {
          provide: ConfigService,
          useValue: {
            get: <T>(_k: string, d: T): T => d,
          },
        },
      ],
    }).compile();

    reconciler = moduleRef.get(BatchReconciler);
    balanceRepo = moduleRef.get(getRepositoryToken(BalanceLedger));
    requestRepo = moduleRef.get(getRepositoryToken(TimeOffRequest));
    logRepo = moduleRef.get(getRepositoryToken(SyncEventLog));
  });

  afterEach(async () => {
    await balanceRepo.manager.connection.destroy();
  });

  async function seed(overrides: Partial<BalanceLedger> = {}): Promise<BalanceLedger> {
    return balanceRepo.save(
      balanceRepo.create({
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

  it('clean sync: match within tolerance', async () => {
    await seed({
      hcm_balance: 10,
      confirmed_deductions: 3,
      pending_deductions: 0,
      available_balance: 7,
    });
    const report = await reconciler.reconcile([
      {
        employee_id: 'EMP001',
        location_id: 'LOC1',
        leave_type: 'VACATION',
        balance: 7,
      },
    ]);
    expect(report.matched).toBe(1);
    const b = await balanceRepo.findOne({
      where: { employee_id: 'EMP001' },
    });
    expect(Number(b!.hcm_balance)).toBe(7);
    expect(Number(b!.confirmed_deductions)).toBe(0);
  });

  it('positive drift (bonus): increase accepted', async () => {
    await seed({
      hcm_balance: 10,
      confirmed_deductions: 2,
      available_balance: 8,
    });
    const report = await reconciler.reconcile([
      {
        employee_id: 'EMP001',
        location_id: 'LOC1',
        leave_type: 'VACATION',
        balance: 12,
      },
    ]);
    expect(report.increased).toBe(1);
    const b = await balanceRepo.findOne({ where: { employee_id: 'EMP001' } });
    expect(Number(b!.hcm_balance)).toBe(12);
    expect(Number(b!.confirmed_deductions)).toBe(0);
  });

  it('negative drift flags RECONCILIATION_DRIFT', async () => {
    await seed({
      hcm_balance: 10,
      confirmed_deductions: 2,
      available_balance: 8,
    });
    const report = await reconciler.reconcile([
      {
        employee_id: 'EMP001',
        location_id: 'LOC1',
        leave_type: 'VACATION',
        balance: 5,
      },
    ]);
    expect(report.decreased).toBe(1);
    const drifts = await logRepo.find();
    const neg = drifts.find((d) => d.payload?.type === 'NEGATIVE_DRIFT');
    expect(neg).toBeDefined();
  });

  it('negative drift pushing balance < 0 flags for HR review', async () => {
    await seed({
      hcm_balance: 10,
      pending_deductions: 8,
      confirmed_deductions: 0,
      available_balance: 2,
    });
    const req = await requestRepo.save({
      employee_id: 'EMP001',
      location_id: 'LOC1',
      leave_type: 'VACATION',
      start_date: '2030-01-01',
      end_date: '2030-01-08',
      days_requested: 8,
      status: RequestStatus.APPROVED_LOCAL,
      idempotency_key: 'k-flag',
    });

    const report = await reconciler.reconcile([
      {
        employee_id: 'EMP001',
        location_id: 'LOC1',
        leave_type: 'VACATION',
        balance: 3,
      },
    ]);
    expect(report.flaggedForReview.length).toBe(1);
    expect(report.flaggedForReview[0].request_ids).toContain(req.id);
  });

  it('new dimension creates ledger entry', async () => {
    await seed();
    const report = await reconciler.reconcile([
      {
        employee_id: 'EMP001',
        location_id: 'LOC1',
        leave_type: 'VACATION',
        balance: 10,
      },
      {
        employee_id: 'EMP001',
        location_id: 'LOC2',
        leave_type: 'SICK',
        balance: 5,
      },
    ]);
    expect(report.newEntries).toBe(1);
    const b2 = await balanceRepo.findOne({
      where: { employee_id: 'EMP001', location_id: 'LOC2', leave_type: 'SICK' },
    });
    expect(b2).toBeDefined();
  });

  it('local entry missing from batch → orphaned, not deleted', async () => {
    await seed({ location_id: 'LOC1' });
    await seed({ location_id: 'LOC_ORPHAN' });
    const report = await reconciler.reconcile([
      {
        employee_id: 'EMP001',
        location_id: 'LOC1',
        leave_type: 'VACATION',
        balance: 10,
      },
    ]);
    expect(report.orphaned).toBe(1);
    const orphan = await balanceRepo.findOne({
      where: { location_id: 'LOC_ORPHAN' },
    });
    expect(orphan).toBeDefined();
  });

  it('tolerance: ±0.5 treated as match', async () => {
    await seed({
      hcm_balance: 10,
      confirmed_deductions: 2,
      available_balance: 8,
    });
    // expected = 8, actual = 8.4 — within tolerance
    const report = await reconciler.reconcile([
      {
        employee_id: 'EMP001',
        location_id: 'LOC1',
        leave_type: 'VACATION',
        balance: 8.4,
      },
    ]);
    expect(report.matched).toBe(1);
  });

  it('duplicate dimension in batch: last-write-wins + warning logged', async () => {
    await seed();
    const report = await reconciler.reconcile([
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
    ]);
    expect(report.duplicates).toBe(1);
    const b = await balanceRepo.findOne({ where: { employee_id: 'EMP001' } });
    expect(Number(b!.hcm_balance)).toBe(12);
  });
});
