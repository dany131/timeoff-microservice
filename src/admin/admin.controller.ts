import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Roles } from '@common/decorators/roles.decorator';
import { UserRole } from '@common/enums/user-role.enum';
import { RoleGuard } from '@common/guards/role.guard';
import { BatchReconciler, ReconciliationReport } from '@hcm/batch-reconciler';
import { RequestService } from '@request/request.service';
import { TimeOffRequest } from '@request/entities/time-off-request.entity';
import { SyncEventLog } from '@sync/entities/sync-event-log.entity';

@ApiTags('Admin')
@Controller('api/v1/admin')
@UseGuards(RoleGuard)
export class AdminController {
  constructor(
    @InjectRepository(SyncEventLog)
    private readonly syncRepo: Repository<SyncEventLog>,
    private readonly reconciler: BatchReconciler,
    private readonly requestService: RequestService,
  ) {}

  @Get('sync-events')
  @ApiOperation({ summary: 'Query the sync event log (most recent first)' })
  @ApiQuery({ name: 'event_type', required: false, description: 'Filter by event type' })
  @ApiQuery({ name: 'employee_id', required: false, description: 'Filter by employee' })
  @ApiQuery({
    name: 'limit',
    required: false,
    description: 'Max records (capped at 500, default 100)',
  })
  @ApiResponse({ status: 200, description: 'Sync events' })
  @ApiResponse({ status: 403, description: 'Caller is not ADMIN' })
  @Roles(UserRole.ADMIN)
  async syncEvents(
    @Query('event_type') eventType?: string,
    @Query('employee_id') employeeId?: string,
    @Query('limit') limitStr?: string,
  ): Promise<SyncEventLog[]> {
    const limit = Math.min(parseInt(limitStr || '100', 10), 500);
    const qb = this.syncRepo.createQueryBuilder('e').orderBy('e.created_at', 'DESC').take(limit);
    if (eventType) qb.andWhere('e.event_type = :et', { et: eventType });
    if (employeeId) qb.andWhere('e.employee_id = :eid', { eid: employeeId });
    return qb.getMany();
  }

  @Get('reconciliation-report')
  @ApiOperation({ summary: 'Most recent batch reconciliation summary' })
  @ApiResponse({ status: 200, description: 'Last reconciliation report' })
  @Roles(UserRole.ADMIN)
  async lastReport(): Promise<ReconciliationReport | { message: string }> {
    return this.reconciler.getLastReport() || { message: 'No reconciliation has run yet' };
  }

  @Post('requests/:requestId/resolve')
  @ApiOperation({
    summary: 'Manually resolve a REQUIRES_REVIEW request via CANCEL, RETRY, or FORCE_CONFIRM',
  })
  @ApiParam({ name: 'requestId', description: 'Request UUID' })
  @ApiResponse({ status: 201, description: 'Resolution applied' })
  @ApiResponse({
    status: 400,
    description: 'Invalid action (must be CANCEL, RETRY, or FORCE_CONFIRM)',
  })
  @Roles(UserRole.ADMIN)
  async resolve(
    @Param('requestId') requestId: string,
    @Body() body: { action?: string } = {},
  ): Promise<TimeOffRequest> {
    const action = (body.action || 'CANCEL').toUpperCase();
    if (action !== 'CANCEL' && action !== 'RETRY' && action !== 'FORCE_CONFIRM') {
      throw new BadRequestException(
        `Invalid action: ${action}. Expected CANCEL, RETRY, or FORCE_CONFIRM`,
      );
    }
    return this.requestService.resolveReview(
      requestId,
      action as 'CANCEL' | 'RETRY' | 'FORCE_CONFIRM',
    );
  }
}
