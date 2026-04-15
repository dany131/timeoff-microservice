import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class ApproveRequestDto {
  @ApiPropertyOptional({
    description: 'Manager identifier (falls back to X-Employee-Id header)',
    example: 'mgr-001',
  })
  @IsOptional()
  @IsString()
  manager_id?: string;

  @ApiPropertyOptional({ description: 'Optional approver note' })
  @IsOptional()
  @IsString()
  note?: string;
}

export class DenyRequestDto {
  @ApiPropertyOptional({
    description: 'Manager identifier',
    example: 'mgr-001',
  })
  @IsOptional()
  @IsString()
  manager_id?: string;

  @ApiPropertyOptional({
    description: 'Reason shown to the employee',
    example: 'Coverage gap on requested dates',
  })
  @IsOptional()
  @IsString()
  rejection_reason?: string;
}

export class CancelRequestDto {
  @ApiPropertyOptional({
    description: 'Optional cancellation reason',
    example: 'Plans changed',
  })
  @IsOptional()
  @IsString()
  reason?: string;
}
