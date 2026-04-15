import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminModule } from '@admin/admin.module';
import { BalanceModule } from '@balance/balance.module';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { HcmModule } from '@hcm/hcm.module';
import { IdempotencyModule } from '@idempotency/idempotency.module';
import { IdempotencyStore } from '@idempotency/entities/idempotency-store.entity';
import { HealthModule } from './health/health.module';
import { RequestModule } from '@request/request.module';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { SyncEventLog } from '@sync/entities/sync-event-log.entity';
import { SyncModule } from '@sync/sync.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env' }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'sqlite',
        database:
          process.env.NODE_ENV === 'test'
            ? ':memory:'
            : config.get<string>('DATABASE_PATH', './data/timeoff.sqlite'),
        entities: [BalanceLedger, TimeOffRequest, SyncEventLog, IdempotencyStore],
        synchronize: true,
        logging: false,
      }),
    }),
    IdempotencyModule,
    BalanceModule,
    RequestModule,
    SyncModule,
    HcmModule,
    AdminModule,
    HealthModule,
  ],
})
export class AppModule {}
