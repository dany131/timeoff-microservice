import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class CreateRequestDto {
  @ApiProperty({ description: 'Employee identifier', example: 'emp-123' })
  @IsString()
  employee_id: string;

  @ApiProperty({ description: 'Location identifier', example: 'loc-us-ny' })
  @IsString()
  location_id: string;

  @ApiPropertyOptional({
    description: 'Leave type (defaults to VACATION)',
    example: 'VACATION',
  })
  @IsOptional()
  @IsString()
  leave_type?: string;

  @ApiProperty({ description: 'Start date (YYYY-MM-DD)', example: '2026-05-01' })
  @IsDateString()
  start_date: string;

  @ApiProperty({ description: 'End date (YYYY-MM-DD)', example: '2026-05-03' })
  @IsDateString()
  end_date: string;

  @ApiProperty({
    description: 'Days requested (supports half-day precision)',
    example: 3,
  })
  @Type(() => Number)
  @IsNumber()
  @Min(0.01, { message: 'days_requested must be greater than 0' })
  days_requested: number;

  @ApiPropertyOptional({
    description: 'Optional in-body idempotency key (header Idempotency-Key takes precedence)',
    example: 'req-2026-04-15-001',
  })
  @IsOptional()
  @IsString()
  idempotency_key?: string;
}
