import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BalanceModule } from '@balance/balance.module';
import { SyncModule } from '@sync/sync.module';
import { TimeOffRequest } from './entities/time-off-request.entity';
import { RequestController } from './request.controller';
import { RequestService } from './request.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([TimeOffRequest]),
    forwardRef(() => BalanceModule),
    forwardRef(() => SyncModule),
  ],
  controllers: [RequestController],
  providers: [RequestService],
  exports: [RequestService, TypeOrmModule],
})
export class RequestModule {}
