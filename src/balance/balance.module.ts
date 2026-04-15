import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HcmClientModule } from '@hcm/hcm-client.module';
import { BalanceController } from './balance.controller';
import { BalanceService } from './balance.service';
import { BalanceLedger } from './entities/balance-ledger.entity';

@Module({
  imports: [TypeOrmModule.forFeature([BalanceLedger]), HcmClientModule],
  controllers: [BalanceController],
  providers: [BalanceService],
  exports: [BalanceService, TypeOrmModule],
})
export class BalanceModule {}
