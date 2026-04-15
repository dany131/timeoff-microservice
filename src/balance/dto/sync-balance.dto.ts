import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class SyncBalanceDto {
  @ApiProperty({ description: 'Employee to refresh from HCM', example: 'emp-123' })
  @IsString()
  employee_id: string;

  @ApiPropertyOptional({
    description: 'Restrict refresh to a single location',
    example: 'loc-us-ny',
  })
  @IsOptional()
  @IsString()
  location_id?: string;

  @ApiPropertyOptional({
    description: 'Restrict refresh to a single leave type',
    example: 'VACATION',
  })
  @IsOptional()
  @IsString()
  leave_type?: string;
}
