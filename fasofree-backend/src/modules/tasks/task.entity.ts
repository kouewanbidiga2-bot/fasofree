import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type TaskStatus = 'todo' | 'done';
export type TaskPriority = 'low' | 'normal' | 'high';

/** Tâche datée de l'équipe : visible dans le calendrier du dashboard. */
@Entity('team_tasks')
export class TeamTask {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Index() @Column('uuid') createdBy: string;
  @Index() @Column({ type: 'uuid', nullable: true }) assigneeId: string | null;
  @Column({ type: 'varchar', length: 160 }) title: string;
  @Column({ type: 'text', nullable: true }) notes: string | null;
  @Index() @Column('timestamptz') dueAt: Date;
  @Column({ type: 'varchar', length: 10, default: 'todo' })
  status: TaskStatus;
  @Column({ type: 'varchar', length: 10, default: 'normal' })
  priority: TaskPriority;
  @Column({ type: 'timestamptz', nullable: true }) reminderSentAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) doneAt: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
