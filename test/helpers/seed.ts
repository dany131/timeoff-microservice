import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';

export interface SeedBalanceInput {
  employee_id?: string;
  location_id?: string;
  leave_type?: string;
  hcm_balance?: number;
  pending_deductions?: number;
  confirmed_deductions?: number;
  available_balance?: number;
  version?: number;
  last_hcm_sync_at?: Date;
}

export async function seedBalance(
  app: INestApplication,
  input: SeedBalanceInput = {},
): Promise<BalanceLedger> {
  const repo: Repository<BalanceLedger> = app.get(getRepositoryToken(BalanceLedger));
  const hcm = input.hcm_balance ?? 10;
  const pending = input.pending_deductions ?? 0;
  const confirmed = input.confirmed_deductions ?? 0;
  const entity = repo.create({
    employee_id: input.employee_id ?? 'EMP001',
    location_id: input.location_id ?? 'LOC1',
    leave_type: input.leave_type ?? 'VACATION',
    hcm_balance: hcm,
    pending_deductions: pending,
    confirmed_deductions: confirmed,
    available_balance: input.available_balance ?? hcm - pending - confirmed,
    version: input.version ?? 1,
    last_hcm_sync_at: input.last_hcm_sync_at ?? new Date(),
  });
  return repo.save(entity);
}

export function futureDate(daysFromNow: number = 7): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  return d.toISOString().slice(0, 10);
}

export function dateFrom(days: number): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export const EMP_HEADERS = {
  'x-user-role': 'EMPLOYEE',
  'x-employee-id': 'EMP001',
};
export const MGR_HEADERS = {
  'x-user-role': 'MANAGER',
  'x-employee-id': 'MGR001',
};
export const ADMIN_HEADERS = {
  'x-user-role': 'ADMIN',
  'x-employee-id': 'ADM001',
};
export const HCM_HEADERS = { 'x-hcm-api-key': 'test-api-key' };
