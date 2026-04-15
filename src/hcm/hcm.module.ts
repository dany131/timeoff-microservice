import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { SyncModule } from '@sync/sync.module';
import { BatchReconciler } from './batch-reconciler';
import { HcmClientModule } from './hcm-client.module';
import { HcmController } from './hcm.controller';

@Module({
  imports: [TypeOrmModule.forFeature([BalanceLedger, TimeOffRequest]), HcmClientModule, SyncModule],
  controllers: [HcmController],
  providers: [BatchReconciler],
  exports: [BatchReconciler],
})
export class HcmModule {}
