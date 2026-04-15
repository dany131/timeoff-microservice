import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CallerId } from '@common/decorators/auth-headers.decorator';
import { Roles } from '@common/decorators/roles.decorator';
import { PaginationDto } from '@common/dto/pagination.dto';
import { UserRole } from '@common/enums/user-role.enum';
import { RoleGuard } from '@common/guards/role.guard';
import { IdempotencyInterceptor } from '@common/interceptors/idempotency.interceptor';
import { ApproveRequestDto, CancelRequestDto, DenyRequestDto } from './dto/approve-request.dto';
import { CreateRequestDto } from './dto/create-request.dto';
import { TimeOffRequest } from './entities/time-off-request.entity';
import { RequestService } from './request.service';

@ApiTags('Requests')
@Controller('api/v1/requests')
@UseGuards(RoleGuard)
export class RequestController {
  constructor(private readonly requestService: RequestService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a time-off request (state: PENDING_APPROVAL, no balance reservation)',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated key for safe retries (24h TTL)',
  })
  @ApiResponse({ status: 201, description: 'Request created' })
  @ApiResponse({
    status: 400,
    description:
      'Validation failure: past start date, end<start, zero days, or no balance for dimension',
  })
  @ApiResponse({
    status: 409,
    description: 'Overlapping non-cancelled request exists for these dates',
  })
  @Roles(UserRole.EMPLOYEE, UserRole.ADMIN)
  @UseInterceptors(IdempotencyInterceptor)
  async create(
    @Body() dto: CreateRequestDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<TimeOffRequest> {
    const created = await this.requestService.create(dto, idempotencyKey);
    return created;
  }

  @Get('team')
  @ApiOperation({ summary: "List a manager's pending team requests" })
  @ApiQuery({ name: 'managerId', description: 'Manager identifier' })
  @ApiResponse({ status: 200, description: 'Pending team requests' })
  @Roles(UserRole.MANAGER, UserRole.ADMIN)
  async team(@Query('managerId') managerId: string): Promise<TimeOffRequest[]> {
    return this.requestService.listTeamPending(managerId);
  }

  @Get(':requestId')
  @ApiOperation({ summary: 'Get a single time-off request by ID' })
  @ApiParam({ name: 'requestId', description: 'Request UUID' })
  @ApiResponse({ status: 200, description: 'Request found' })
  @ApiResponse({ status: 404, description: 'Request not found' })
  @Roles(UserRole.EMPLOYEE, UserRole.MANAGER, UserRole.ADMIN)
  async get(@Param('requestId') requestId: string): Promise<TimeOffRequest> {
    return this.requestService.findById(requestId);
  }

  @Get()
  @ApiOperation({ summary: 'List requests for an employee (paginated)' })
  @ApiQuery({ name: 'employeeId', description: 'Employee identifier' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiResponse({ status: 200, description: 'Paginated requests' })
  @Roles(UserRole.EMPLOYEE, UserRole.MANAGER, UserRole.ADMIN)
  async list(
    @Query('employeeId') employeeId: string,
    @Query() pagination: PaginationDto,
  ): Promise<{ items: TimeOffRequest[]; total: number }> {
    return this.requestService.list(employeeId, pagination.page, pagination.limit);
  }

  @Patch(':requestId/approve')
  @ApiOperation({
    summary: 'Approve a request — transitions PENDING_APPROVAL → APPROVED_LOCAL → SYNCING_TO_HCM',
  })
  @ApiParam({ name: 'requestId', description: 'Request UUID' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated key for safe retries (24h TTL)',
  })
  @ApiResponse({ status: 200, description: 'Request approved' })
  @ApiResponse({
    status: 403,
    description: 'Manager attempted to approve their own request',
  })
  @ApiResponse({ status: 409, description: 'Insufficient available balance' })
  @Roles(UserRole.MANAGER, UserRole.ADMIN)
  @UseInterceptors(IdempotencyInterceptor)
  async approve(
    @Param('requestId') requestId: string,
    @Body() dto: ApproveRequestDto,
    @CallerId() callerId?: string,
  ): Promise<TimeOffRequest> {
    const existing = await this.requestService.findById(requestId);
    if (callerId && callerId === existing.employee_id) {
      throw new ForbiddenException('Managers cannot approve their own requests');
    }
    return this.requestService.approve(requestId, dto.manager_id || callerId);
  }

  @Patch(':requestId/deny')
  @ApiOperation({
    summary: 'Deny a request — transitions PENDING_APPROVAL → DENIED',
  })
  @ApiParam({ name: 'requestId', description: 'Request UUID' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated key for safe retries (24h TTL)',
  })
  @ApiResponse({ status: 200, description: 'Request denied' })
  @Roles(UserRole.MANAGER, UserRole.ADMIN)
  @UseInterceptors(IdempotencyInterceptor)
  async deny(
    @Param('requestId') requestId: string,
    @Body() dto: DenyRequestDto,
  ): Promise<TimeOffRequest> {
    return this.requestService.deny(requestId, dto.manager_id, dto.rejection_reason);
  }

  @Patch(':requestId/cancel')
  @ApiOperation({
    summary:
      'Cancel a request — restores pending_deductions when cancelling from APPROVED_LOCAL or SYNC_FAILED',
  })
  @ApiParam({ name: 'requestId', description: 'Request UUID' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated key for safe retries (24h TTL)',
  })
  @ApiResponse({ status: 200, description: 'Request cancelled' })
  @ApiResponse({
    status: 409,
    description: 'Request is in a state that cannot be cancelled',
  })
  @Roles(UserRole.EMPLOYEE, UserRole.ADMIN)
  @UseInterceptors(IdempotencyInterceptor)
  async cancel(
    @Param('requestId') requestId: string,
    @Body() _dto: CancelRequestDto,
  ): Promise<TimeOffRequest> {
    return this.requestService.cancel(requestId);
  }
}
