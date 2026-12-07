import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('driver_application_notes')
@Index(['applicationId', 'createdAt'])
export class DriverApplicationNote {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') applicationId: string;
  @Column('uuid') authorId: string;
  @Column({ type: 'varchar', length: 1200 }) text: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}
