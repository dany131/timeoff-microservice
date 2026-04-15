import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { RequestStatus } from '@common/enums/request-status.enum';

@Entity('time_off_request')
@Index(['employee_id', 'location_id', 'leave_type', 'status'])
export class TimeOffRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  employee_id: string;

  @Column()
  location_id: string;

  @Column({ default: 'VACATION' })
  leave_type: string;

  @Column({ type: 'date' })
  start_date: string;

  @Column({ type: 'date' })
  end_date: string;

  @Column('decimal', {
    precision: 10,
    scale: 2,
    transformer: {
      to: (v: number) => v,
      from: (v: string | number) => (typeof v === 'string' ? parseFloat(v) : v),
    },
  })
  days_requested: number;

  @Column({ type: 'varchar', default: RequestStatus.PENDING_APPROVAL })
  status: RequestStatus;

  @Column({ nullable: true })
  hcm_reference_id: string;

  @Column({ nullable: true })
  rejection_reason: string;

  @Column({ nullable: true })
  manager_id: string;

  @Column({ unique: true })
  idempotency_key: string;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
