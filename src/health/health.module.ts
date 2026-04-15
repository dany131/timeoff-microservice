import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { HealthController } from './health.controller';
import { HcmSyncHealthIndicator } from './hcm-sync.health';

@Module({
  imports: [TerminusModule, TypeOrmModule.forFeature([BalanceLedger])],
  controllers: [HealthController],
  providers: [HcmSyncHealthIndicator],
})
export class HealthModule {}
