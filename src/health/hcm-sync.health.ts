import { Injectable } from '@nestjs/common';
import { HealthIndicatorResult, HealthIndicatorService } from '@nestjs/terminus';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';

const HOUR_MS = 3_600_000;
const DEGRADED_AFTER_HOURS = 24;
const UNHEALTHY_AFTER_HOURS = 48;

@Injectable()
export class HcmSyncHealthIndicator {
  constructor(
    @InjectRepository(BalanceLedger)
    private readonly balances: Repository<BalanceLedger>,
    private readonly healthIndicatorService: HealthIndicatorService,
  ) {}

  async isHealthy(key: string): Promise<HealthIndicatorResult> {
    const indicator = this.healthIndicatorService.check(key);

    const row = await this.balances
      .createQueryBuilder('b')
      .select('MAX(b.last_hcm_sync_at)', 'last_sync')
      .getRawOne<{ last_sync: string | Date | null }>();

    const lastSyncRaw = row?.last_sync ?? null;
    const lastSync = lastSyncRaw ? new Date(lastSyncRaw) : null;

    if (!lastSync) {
      return indicator.down({ message: 'No HCM sync recorded yet' });
    }

    const ageHours = (Date.now() - lastSync.getTime()) / HOUR_MS;
    const lastSyncIso = lastSync.toISOString();

    if (ageHours > UNHEALTHY_AFTER_HOURS) {
      return indicator.down({
        message: `Last sync was ${Math.floor(ageHours)} hours ago`,
        last_sync: lastSyncIso,
      });
    }

    if (ageHours > DEGRADED_AFTER_HOURS) {
      return indicator.up({
        message: `Last sync was ${Math.floor(ageHours)} hours ago`,
        last_sync: lastSyncIso,
      });
    }

    return indicator.up({ last_sync: lastSyncIso });
  }
}
