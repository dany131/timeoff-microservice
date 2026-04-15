import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { Logger } from '@nestjs/common';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { BalanceLedger } from './balance/entities/balance-ledger.entity';
import { TimeOffRequest } from './request/entities/time-off-request.entity';
import { SyncEventLog } from './sync/entities/sync-event-log.entity';
import { IdempotencyStore } from './idempotency/entities/idempotency-store.entity';
import { RequestStatus } from './common/enums/request-status.enum';

const logger = new Logger('Seed');

interface BalanceSeed {
  employee_id: string;
  location_id: string;
  leave_type: string;
  hcm_balance: number;
}

interface RequestSeed {
  employee_id: string;
  location_id: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  days_requested: number;
  status: RequestStatus;
  manager_id?: string;
  rejection_reason?: string;
  hcm_reference_id?: string;
  idempotency_key: string;
}

const BALANCE_SEEDS: BalanceSeed[] = [
  { employee_id: 'EMP001', location_id: 'LOC-NYC', leave_type: 'VACATION', hcm_balance: 15 },
  { employee_id: 'EMP001', location_id: 'LOC-NYC', leave_type: 'SICK', hcm_balance: 10 },
  { employee_id: 'EMP001', location_id: 'LOC-NYC', leave_type: 'PERSONAL', hcm_balance: 3 },
  { employee_id: 'EMP001', location_id: 'LOC-LON', leave_type: 'VACATION', hcm_balance: 20 },
  { employee_id: 'EMP001', location_id: 'LOC-LON', leave_type: 'SICK', hcm_balance: 10 },
  { employee_id: 'EMP001', location_id: 'LOC-LON', leave_type: 'PERSONAL', hcm_balance: 5 },
  { employee_id: 'EMP002', location_id: 'LOC-NYC', leave_type: 'VACATION', hcm_balance: 10 },
  { employee_id: 'EMP002', location_id: 'LOC-NYC', leave_type: 'SICK', hcm_balance: 8 },
  { employee_id: 'EMP002', location_id: 'LOC-NYC', leave_type: 'PERSONAL', hcm_balance: 3 },
  { employee_id: 'EMP003', location_id: 'LOC-LON', leave_type: 'VACATION', hcm_balance: 18 },
  { employee_id: 'EMP003', location_id: 'LOC-LON', leave_type: 'SICK', hcm_balance: 12 },
  { employee_id: 'EMP003', location_id: 'LOC-LON', leave_type: 'PERSONAL', hcm_balance: 4 },
];

const REQUEST_SEEDS: RequestSeed[] = [
  {
    employee_id: 'EMP001',
    location_id: 'LOC-NYC',
    leave_type: 'VACATION',
    start_date: '2026-03-16',
    end_date: '2026-03-18',
    days_requested: 3,
    status: RequestStatus.CONFIRMED,
    manager_id: 'MGR001',
    hcm_reference_id: 'HCM-REF-DEMO-001',
    idempotency_key: 'seed-emp001-confirmed-vacation',
  },
  {
    employee_id: 'EMP001',
    location_id: 'LOC-NYC',
    leave_type: 'VACATION',
    start_date: '2026-05-18',
    end_date: '2026-05-19',
    days_requested: 2,
    status: RequestStatus.PENDING_APPROVAL,
    idempotency_key: 'seed-emp001-pending-vacation',
  },
  {
    employee_id: 'EMP002',
    location_id: 'LOC-NYC',
    leave_type: 'SICK',
    start_date: '2026-04-22',
    end_date: '2026-04-22',
    days_requested: 1,
    status: RequestStatus.APPROVED_LOCAL,
    manager_id: 'MGR001',
    idempotency_key: 'seed-emp002-approved-sick',
  },
  {
    employee_id: 'EMP003',
    location_id: 'LOC-LON',
    leave_type: 'VACATION',
    start_date: '2026-04-06',
    end_date: '2026-04-10',
    days_requested: 5,
    status: RequestStatus.DENIED,
    manager_id: 'MGR002',
    rejection_reason: 'Insufficient team coverage',
    idempotency_key: 'seed-emp003-denied-vacation',
  },
];

function round2(value: number): number {
  return parseFloat(value.toFixed(2));
}

async function seed(): Promise<void> {
  const dbPath = process.env.DATABASE_PATH || './data/timeoff.sqlite';
  mkdirSync(dirname(dbPath), { recursive: true });

  const dataSource = new DataSource({
    type: 'sqlite',
    database: dbPath,
    entities: [BalanceLedger, TimeOffRequest, SyncEventLog, IdempotencyStore],
    synchronize: true,
    logging: false,
  });

  await dataSource.initialize();
  logger.log(`Connected to ${dbPath}`);

  const balanceRepo = dataSource.getRepository(BalanceLedger);
  const requestRepo = dataSource.getRepository(TimeOffRequest);

  const now = new Date();
  let balancesCreated = 0;
  let balancesSkipped = 0;

  for (const seed of BALANCE_SEEDS) {
    const existing = await balanceRepo.findOne({
      where: {
        employee_id: seed.employee_id,
        location_id: seed.location_id,
        leave_type: seed.leave_type,
      },
    });
    if (existing) {
      balancesSkipped += 1;
      continue;
    }
    const entity = balanceRepo.create({
      employee_id: seed.employee_id,
      location_id: seed.location_id,
      leave_type: seed.leave_type,
      hcm_balance: round2(seed.hcm_balance),
      pending_deductions: 0,
      confirmed_deductions: 0,
      available_balance: round2(seed.hcm_balance),
      version: 1,
      last_hcm_sync_at: now,
    });
    await balanceRepo.save(entity);
    balancesCreated += 1;
  }

  let requestsCreated = 0;
  let requestsSkipped = 0;

  for (const seed of REQUEST_SEEDS) {
    const existing = await requestRepo.findOne({
      where: { idempotency_key: seed.idempotency_key },
    });
    if (existing) {
      requestsSkipped += 1;
      continue;
    }
    const entity = requestRepo.create(seed);
    await requestRepo.save(entity);
    requestsCreated += 1;
  }

  logger.log(`Balances: ${balancesCreated} created, ${balancesSkipped} already present`);
  logger.log(`Requests: ${requestsCreated} created, ${requestsSkipped} already present`);
  logger.log('Employees seeded: EMP001 (Alice Johnson), EMP002 (Bob Smith), EMP003 (Carol Williams)');
  logger.log('Locations: LOC-NYC (New York), LOC-LON (London)');
  logger.log('Seed complete.');

  await dataSource.destroy();
}

seed().catch((err: unknown) => {
  logger.error('Seed failed', err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
