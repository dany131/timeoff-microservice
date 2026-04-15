import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminModule } from '@admin/admin.module';
import { BalanceModule } from '@balance/balance.module';
import { BalanceLedger } from '@balance/entities/balance-ledger.entity';
import { AllExceptionsFilter } from '@common/filters/http-exception.filter';
import { CorrelationIdInterceptor } from '@common/interceptors/correlation-id.interceptor';
import { HcmModule } from '@hcm/hcm.module';
import { IdempotencyStore } from '@idempotency/entities/idempotency-store.entity';
import { IdempotencyModule } from '@idempotency/idempotency.module';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { RequestModule } from '@request/request.module';
import { SyncEventLog } from '@sync/entities/sync-event-log.entity';
import { SyncModule } from '@sync/sync.module';
import { HealthModule } from '../../src/health/health.module';

export async function createTestApp(
  hcmBaseUrl: string = 'http://localhost:4000/api',
): Promise<INestApplication> {
  process.env.SYNC_TEST_IMMEDIATE = 'true';
  process.env.HCM_API_BASE_URL = hcmBaseUrl;
  process.env.HCM_API_KEY = 'test-api-key';
  process.env.NODE_ENV = 'test';

  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      TypeOrmModule.forRoot({
        type: 'sqlite',
        database: ':memory:',
        entities: [BalanceLedger, TimeOffRequest, SyncEventLog, IdempotencyStore],
        synchronize: true,
        logging: false,
      }),
      IdempotencyModule,
      BalanceModule,
      RequestModule,
      SyncModule,
      HcmModule,
      AdminModule,
      HealthModule,
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalInterceptors(new CorrelationIdInterceptor());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.init();
  return app;
}
