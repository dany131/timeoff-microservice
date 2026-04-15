import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

@Entity('idempotency_store')
export class IdempotencyStore {
  @PrimaryColumn()
  idempotency_key: string;

  @Column()
  response_status: number;

  @Column({ type: 'simple-json' })
  response_body: unknown;

  @Column({ nullable: true })
  endpoint: string;

  @CreateDateColumn()
  created_at: Date;
}
