import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('sync_event_log')
@Index(['event_type', 'created_at'])
export class SyncEventLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  event_type: string;

  @Column({ nullable: true })
  employee_id: string;

  @Column({ nullable: true })
  request_id: string;

  @Column()
  direction: string;

  @Column({ type: 'simple-json', nullable: true })
  payload: Record<string, unknown> | null;

  @Column({ nullable: true })
  hcm_response_code: number;

  @Column()
  status: string;

  @Column({ nullable: true, type: 'text' })
  error_message: string;

  @CreateDateColumn()
  created_at: Date;
}
