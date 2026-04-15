import { INestApplication } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { FindOptionsWhere, Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { EMP_HEADERS } from './seed';

export interface BalanceShape {
  hcm_balance: number | string;
  pending_deductions: number | string;
  confirmed_deductions: number | string;
  available_balance: number | string;
}

const EPSILON = 0.01;

export function assertBalanceIntegrity(balance: BalanceShape): void {
  const hcm = Number(balance.hcm_balance);
  const pending = Number(balance.pending_deductions);
  const confirmed = Number(balance.confirmed_deductions);
  const available = Number(balance.available_balance);
  const expected = hcm - pending - confirmed;
  const diff = Math.abs(available - expected);
  if (diff > EPSILON) {
    throw new Error(
      `Balance integrity violated: available=${available} != hcm(${hcm}) - pending(${pending}) - confirmed(${confirmed}) = ${expected}`,
    );
  }
}

export async function assertApiBalanceIntegrity(
  app: INestApplication,
  employeeId: string,
  headers: Record<string, string> = EMP_HEADERS,
): Promise<void> {
  const res = await request(app.getHttpServer()).get(`/api/v1/balances/${employeeId}`).set(headers);
  if (res.status !== 200) return;
  for (const b of res.body) {
    assertBalanceIntegrity(b);
  }
}

export async function assertRepoBalanceIntegrity(
  app: INestApplication,
  where: Partial<BalanceLedger> = {},
): Promise<void> {
  const repo: Repository<BalanceLedger> = app.get(getRepositoryToken(BalanceLedger));
  const rows = await repo.find({ where: where as FindOptionsWhere<BalanceLedger> });
  for (const b of rows) {
    assertBalanceIntegrity(b);
  }
}
