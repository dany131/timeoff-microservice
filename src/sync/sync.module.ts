import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BalanceModule } from '@balance/balance.module';
import { HcmClientModule } from '@hcm/hcm-client.module';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { RequestStateMachine } from '@request/request-state-machine';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { SyncEventLog } from './entities/sync-event-log.entity';
import { SyncLoggerService } from './sync-logger.service';
import { SyncService } from './sync.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([TimeOffRequest, BalanceLedger, SyncEventLog]),
    forwardRef(() => BalanceModule),
    HcmClientModule,
  ],
  providers: [SyncService, SyncLoggerService, RequestStateMachine],
  exports: [SyncService, SyncLoggerService, RequestStateMachine, TypeOrmModule],
})
export class SyncModule {}
