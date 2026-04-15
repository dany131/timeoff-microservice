import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

export class HcmBatchRecordDto {
  @ApiProperty({ description: 'Employee identifier', example: 'emp-123' })
  @IsString()
  employee_id: string;

  @ApiProperty({ description: 'Location identifier', example: 'loc-us-ny' })
  @IsString()
  location_id: string;

  @ApiProperty({ description: 'Leave type', example: 'VACATION' })
  @IsString()
  leave_type: string;

  @ApiProperty({
    description: 'Authoritative balance from HCM',
    example: 18.5,
  })
  @IsNumber()
  balance: number;
}

export class BatchSyncDto {
  @ApiProperty({
    description: 'Authoritative HCM balance records',
    type: [HcmBatchRecordDto],
  })
  @IsArray()
  @ArrayMinSize(1, { message: 'Empty batch payload rejected' })
  @ValidateNested({ each: true })
  @Type(() => HcmBatchRecordDto)
  records: HcmBatchRecordDto[];

  @ApiPropertyOptional({
    description: 'Optional batch source identifier',
    example: 'nightly-2026-04-15',
  })
  @IsOptional()
  @IsString()
  source?: string;
}

export class WebhookDto {
  @ApiProperty({
    description: 'HCM webhook event type',
    example: 'BALANCE_UPDATED',
  })
  @IsString()
  event_type: string;

  @ApiPropertyOptional({
    description: 'Free-form event payload from HCM',
    example: { employee_id: 'emp-123', balance: 22 },
  })
  @IsOptional()
  payload?: Record<string, unknown>;
}
