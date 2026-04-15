import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { round2 } from '@common/utils/money';
import { BalanceLedger } from './entities/balance-ledger.entity';
import { BalanceResponseDto } from './dto/balance-response.dto';

@Injectable()
export class BalanceService {
  constructor(
    @InjectRepository(BalanceLedger)
    private readonly repo: Repository<BalanceLedger>,
    private readonly config: ConfigService,
  ) {}

  private stalenessHours(): number {
    return this.config.get<number>('BALANCE_STALENESS_THRESHOLD_HOURS', 24);
  }

  private toDto(b: BalanceLedger): BalanceResponseDto {
    return {
      employee_id: b.employee_id,
      location_id: b.location_id,
      leave_type: b.leave_type,
      hcm_balance: round2(Number(b.hcm_balance)),
      pending_deductions: round2(Number(b.pending_deductions)),
      confirmed_deductions: round2(Number(b.confirmed_deductions)),
      available_balance: round2(Number(b.available_balance)),
      version: b.version,
      last_hcm_sync_at: b.last_hcm_sync_at || null,
      stale: this.isStale(b),
    };
  }

  /** Returns true if last_hcm_sync_at is older than the configured staleness threshold. */
  isStale(b: BalanceLedger): boolean {
    if (!b.last_hcm_sync_at) return true;
    const ageHours = (Date.now() - new Date(b.last_hcm_sync_at).getTime()) / 3600_000;
    return ageHours > this.stalenessHours();
  }

  /** Returns all balance records for an employee. Throws NotFoundException if none exist. */
  async getBalances(employeeId: string): Promise<BalanceResponseDto[]> {
    const rows = await this.repo.find({ where: { employee_id: employeeId } });
    if (rows.length === 0) {
      throw new NotFoundException(`No balance records found for employee ${employeeId}`);
    }
    return rows.map((r) => this.toDto(r));
  }

  /** Returns balance records for a (employee, location) pair. Throws NotFoundException if none exist. */
  async getBalancesByLocation(
    employeeId: string,
    locationId: string,
  ): Promise<BalanceResponseDto[]> {
    const rows = await this.repo.find({
      where: { employee_id: employeeId, location_id: locationId },
    });
    if (rows.length === 0) {
      throw new NotFoundException(`No balance records for ${employeeId} at ${locationId}`);
    }
    return rows.map((r) => this.toDto(r));
  }

  /** Loads the BalanceLedger row for a specific (employee, location, leave_type) tuple or null. */
  async getBalance(
    employeeId: string,
    locationId: string,
    leaveType: string,
  ): Promise<BalanceLedger | null> {
    return this.repo.findOne({
      where: {
        employee_id: employeeId,
        location_id: locationId,
        leave_type: leaveType,
      },
    });
  }

  /** Returns staleness status and timestamp for a specific balance dimension. */
  async checkStaleness(
    employeeId: string,
    locationId: string,
    leaveType: string,
  ): Promise<{ stale: boolean; last_hcm_sync_at: Date | null }> {
    const b = await this.getBalance(employeeId, locationId, leaveType);
    if (!b) return { stale: true, last_hcm_sync_at: null };
    return { stale: this.isStale(b), last_hcm_sync_at: b.last_hcm_sync_at };
  }

  /** Persists a balance using an optimistic version check; throws ConflictException on concurrent modification. */
  async saveWithLock(balance: BalanceLedger): Promise<BalanceLedger> {
    const expectedVersion = balance.version;
    const prev = expectedVersion - 1;
    const result = await this.repo
      .createQueryBuilder()
      .update(BalanceLedger)
      .set({
        hcm_balance: balance.hcm_balance,
        pending_deductions: balance.pending_deductions,
        confirmed_deductions: balance.confirmed_deductions,
        available_balance: balance.available_balance,
        version: expectedVersion,
        last_hcm_sync_at: balance.last_hcm_sync_at,
      })
      .where('id = :id AND version = :prev', { id: balance.id, prev })
      .execute();
    if (!result.affected || result.affected === 0) {
      throw new ConflictException('Balance was modified concurrently (optimistic lock failure)');
    }
    return balance;
  }

  /** Upserts a balance row with the latest HCM-reported value and recomputes available_balance. */
  async updateFromHcm(
    employeeId: string,
    locationId: string,
    leaveType: string,
    hcmBalance: number,
  ): Promise<BalanceLedger> {
    let b = await this.getBalance(employeeId, locationId, leaveType);
    if (!b) {
      b = this.repo.create({
        employee_id: employeeId,
        location_id: locationId,
        leave_type: leaveType,
        hcm_balance: round2(hcmBalance),
        pending_deductions: 0,
        confirmed_deductions: 0,
        available_balance: round2(hcmBalance),
        version: 1,
        last_hcm_sync_at: new Date(),
      });
      return this.repo.save(b);
    }
    b.hcm_balance = round2(hcmBalance);
    b.available_balance = round2(
      hcmBalance - Number(b.pending_deductions) - Number(b.confirmed_deductions),
    );
    b.last_hcm_sync_at = new Date();
    b.version += 1;
    return this.saveWithLock(b);
  }

  /** Creates a brand-new balance ledger row with no pending or confirmed deductions. */
  async create(
    employeeId: string,
    locationId: string,
    leaveType: string,
    hcmBalance: number,
  ): Promise<BalanceLedger> {
    const b = this.repo.create({
      employee_id: employeeId,
      location_id: locationId,
      leave_type: leaveType,
      hcm_balance: round2(hcmBalance),
      pending_deductions: 0,
      confirmed_deductions: 0,
      available_balance: round2(hcmBalance),
      version: 1,
      last_hcm_sync_at: new Date(),
    });
    return this.repo.save(b);
  }

  /** Serialises a BalanceLedger entity to the public API shape (numbers rounded, stale flag set). */
  toResponseDto(b: BalanceLedger): BalanceResponseDto {
    return this.toDto(b);
  }
}
