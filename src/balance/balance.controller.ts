import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CallerId, CallerRole } from '@common/decorators/auth-headers.decorator';
import { Roles } from '@common/decorators/roles.decorator';
import { UserRole } from '@common/enums/user-role.enum';
import { RoleGuard } from '@common/guards/role.guard';
import { IdempotencyInterceptor } from '@common/interceptors/idempotency.interceptor';
import { BalanceService } from './balance.service';
import { BalanceResponseDto } from './dto/balance-response.dto';
import { SyncBalanceDto } from './dto/sync-balance.dto';
import { HcmApiClient } from '@hcm/hcm-api.client';

@ApiTags('Balances')
@Controller('api/v1/balances')
@UseGuards(RoleGuard)
export class BalanceController {
  constructor(
    private readonly service: BalanceService,
    private readonly hcm: HcmApiClient,
  ) {}

  private ensureOwnerOrPrivileged(paramEmployeeId: string, role?: string, callerId?: string): void {
    if (role === UserRole.MANAGER || role === UserRole.ADMIN) return;
    if (callerId && callerId === paramEmployeeId) return;
    throw new ForbiddenException(`Employees may only view their own balances`);
  }

  @Get(':employeeId')
  @ApiOperation({
    summary: 'List all balances for an employee across locations and leave types',
  })
  @ApiParam({ name: 'employeeId', description: 'Employee identifier' })
  @ApiResponse({
    status: 200,
    description: 'Balances returned',
    type: [BalanceResponseDto],
  })
  @ApiResponse({ status: 403, description: 'Caller is not the owner or privileged' })
  @Roles(UserRole.EMPLOYEE, UserRole.MANAGER, UserRole.ADMIN)
  async getAll(
    @Param('employeeId') employeeId: string,
    @CallerRole() role?: string,
    @CallerId() callerId?: string,
  ): Promise<BalanceResponseDto[]> {
    this.ensureOwnerOrPrivileged(employeeId, role, callerId);
    return this.service.getBalances(employeeId);
  }

  @Get(':employeeId/:locationId')
  @ApiOperation({ summary: 'Get balances for a specific employee + location' })
  @ApiParam({ name: 'employeeId', description: 'Employee identifier' })
  @ApiParam({ name: 'locationId', description: 'Location identifier' })
  @ApiResponse({
    status: 200,
    description: 'Balances returned',
    type: [BalanceResponseDto],
  })
  @ApiResponse({ status: 403, description: 'Caller is not the owner or privileged' })
  @Roles(UserRole.EMPLOYEE, UserRole.MANAGER, UserRole.ADMIN)
  async getByLocation(
    @Param('employeeId') employeeId: string,
    @Param('locationId') locationId: string,
    @CallerRole() role?: string,
    @CallerId() callerId?: string,
  ): Promise<BalanceResponseDto[]> {
    this.ensureOwnerOrPrivileged(employeeId, role, callerId);
    return this.service.getBalancesByLocation(employeeId, locationId);
  }

  @Post('sync')
  @ApiOperation({
    summary: 'Trigger an on-demand HCM real-time balance refresh',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated key for safe retries (24h TTL)',
  })
  @ApiResponse({
    status: 201,
    description: 'Refreshed balances written through to the local ledger',
  })
  @ApiResponse({ status: 502, description: 'HCM real-time API failure' })
  @Roles(UserRole.EMPLOYEE, UserRole.ADMIN)
  @UseInterceptors(IdempotencyInterceptor)
  async sync(
    @Body() dto: SyncBalanceDto,
  ): Promise<{ synced: number; balances: BalanceResponseDto[] }> {
    const response = await this.hcm.getBalance(dto.employee_id);
    const updated: BalanceResponseDto[] = [];
    for (const rec of response.balances) {
      if (dto.location_id && rec.location_id !== dto.location_id) continue;
      if (dto.leave_type && rec.leave_type !== dto.leave_type) continue;
      const b = await this.service.updateFromHcm(
        dto.employee_id,
        rec.location_id,
        rec.leave_type,
        rec.balance,
      );
      updated.push(this.service.toResponseDto(b));
    }
    return { synced: updated.length, balances: updated };
  }
}
