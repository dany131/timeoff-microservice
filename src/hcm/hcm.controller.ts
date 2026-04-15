import { BadRequestException, Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Roles } from '@common/decorators/roles.decorator';
import { SyncDirection, SyncEventType, SyncStatus } from '@common/enums/sync-event-type.enum';
import { UserRole } from '@common/enums/user-role.enum';
import { RoleGuard } from '@common/guards/role.guard';
import { SyncLoggerService } from '@sync/sync-logger.service';
import { BatchReconciler, ReconciliationReport } from './batch-reconciler';
import { BatchSyncDto, WebhookDto } from './dto/batch-sync.dto';

@ApiTags('HCM Integration')
@ApiSecurity('HCM-API-Key')
@Controller('api/v1/hcm')
@UseGuards(RoleGuard)
export class HcmController {
  constructor(
    private readonly reconciler: BatchReconciler,
    private readonly syncLogger: SyncLoggerService,
  ) {}

  @Post('batch-sync')
  @ApiOperation({
    summary: 'Receive batch balance update from HCM and run the reconciliation algorithm',
  })
  @ApiResponse({
    status: 201,
    description: 'Reconciliation report (matches, drifts, new entries, orphans)',
  })
  @ApiResponse({ status: 400, description: 'Empty batch payload rejected' })
  @ApiResponse({ status: 401, description: 'Missing or invalid X-API-Key' })
  @Roles(UserRole.HCM_API_KEY, UserRole.ADMIN)
  async batchSync(@Body() dto: BatchSyncDto): Promise<ReconciliationReport> {
    if (!dto || !Array.isArray(dto.records) || dto.records.length === 0) {
      throw new BadRequestException('Empty batch payload rejected');
    }
    const report = await this.reconciler.reconcile(dto.records);
    return report;
  }

  @Post('webhook')
  @ApiOperation({
    summary: 'Receive realtime HCM event notifications (logged for processing)',
  })
  @ApiResponse({ status: 201, description: 'Event acknowledged and logged' })
  @ApiResponse({ status: 401, description: 'Missing or invalid X-API-Key' })
  @Roles(UserRole.HCM_API_KEY, UserRole.ADMIN)
  async webhook(@Body() dto: WebhookDto): Promise<{ acknowledged: boolean }> {
    await this.syncLogger.log({
      event_type: SyncEventType.WEBHOOK,
      direction: SyncDirection.INBOUND,
      status: SyncStatus.SUCCESS,
      payload: { event_type: dto.event_type, payload: dto.payload },
    });
    return { acknowledged: true };
  }

  @Get('sync-status')
  @ApiOperation({ summary: 'HCM integration health check + last reconciliation summary' })
  @ApiResponse({ status: 200, description: 'Sync status snapshot' })
  @Roles(UserRole.ADMIN)
  async status(): Promise<{
    healthy: boolean;
    last_reconciliation: ReconciliationReport | null;
    checked_at: Date;
  }> {
    return {
      healthy: true,
      last_reconciliation: this.reconciler.getLastReport(),
      checked_at: new Date(),
    };
  }
}
