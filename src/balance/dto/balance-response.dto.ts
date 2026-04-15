import { ApiProperty } from '@nestjs/swagger';

export class BalanceResponseDto {
  @ApiProperty({ description: 'Employee identifier', example: 'emp-123' })
  employee_id: string;

  @ApiProperty({ description: 'Location identifier', example: 'loc-us-ny' })
  location_id: string;

  @ApiProperty({
    description: 'Leave type',
    example: 'VACATION',
  })
  leave_type: string;

  @ApiProperty({
    description: 'Last balance value received from HCM',
    example: 20.5,
  })
  hcm_balance: number;

  @ApiProperty({
    description: 'Sum of APPROVED_LOCAL request days not yet accepted by HCM',
    example: 2,
  })
  pending_deductions: number;

  @ApiProperty({
    description: 'Days accepted by HCM but not yet reflected in the next batch update',
    example: 1,
  })
  confirmed_deductions: number;

  @ApiProperty({
    description: 'hcm_balance - pending_deductions - confirmed_deductions',
    example: 17.5,
  })
  available_balance: number;

  @ApiProperty({
    description: 'Optimistic locking version',
    example: 4,
  })
  version: number;

  @ApiProperty({
    description: 'Timestamp of last successful HCM sync',
    example: '2026-04-15T03:00:00.000Z',
    nullable: true,
  })
  last_hcm_sync_at: Date | null;

  @ApiProperty({
    description: 'True when last_hcm_sync_at exceeds staleness threshold',
    example: false,
  })
  stale: boolean;
}
