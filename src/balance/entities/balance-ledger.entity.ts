import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity('balance_ledger')
@Unique(['employee_id', 'location_id', 'leave_type'])
export class BalanceLedger {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  employee_id: string;

  @Column()
  location_id: string;

  @Column({ default: 'VACATION' })
  leave_type: string;

  @Column('decimal', { precision: 10, scale: 2, default: 0, transformer: decimalTransformer() })
  hcm_balance: number;

  @Column('decimal', { precision: 10, scale: 2, default: 0, transformer: decimalTransformer() })
  pending_deductions: number;

  @Column('decimal', { precision: 10, scale: 2, default: 0, transformer: decimalTransformer() })
  confirmed_deductions: number;

  @Column('decimal', { precision: 10, scale: 2, default: 0, transformer: decimalTransformer() })
  available_balance: number;

  @Column({ default: 1 })
  version: number;

  @Column({ type: 'datetime', nullable: true })
  last_hcm_sync_at: Date;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

interface DecimalTransformer {
  to: (value: number) => number;
  from: (value: string | number) => number;
}

function decimalTransformer(): DecimalTransformer {
  return {
    to: (value: number): number => value,
    from: (value: string | number): number =>
      typeof value === 'string' ? parseFloat(value) : value,
  };
}
