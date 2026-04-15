import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HcmModule } from '@hcm/hcm.module';
import { RequestModule } from '@request/request.module';
import { SyncEventLog } from '@sync/entities/sync-event-log.entity';
import { AdminController } from './admin.controller';

@Module({
  imports: [TypeOrmModule.forFeature([SyncEventLog]), HcmModule, RequestModule],
  controllers: [AdminController],
})
export class AdminModule {}
