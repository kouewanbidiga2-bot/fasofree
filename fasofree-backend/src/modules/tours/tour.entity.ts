import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { CreateTour } from './tour.dto';

export type TourStatus = 'requested' | 'assigned' | 'completed';

@Entity('scheduled_tours')
export class Tour {
  @PrimaryColumn('uuid') id: string;
  @Index() @Column('uuid') ownerId: string;
  @Index() @Column({ type: 'uuid', nullable: true }) providerId: string | null;
  @Column({ type: 'varchar', length: 12, default: 'requested' })
  status: TourStatus;
  @Column('timestamptz') departureAt: Date;
  @Column('jsonb') details: Omit<CreateTour, 'id' | 'departureAt'>;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
}

@Entity('scheduled_tour_recipients')
@Index(['tourId', 'stopId'], { unique: true })
export class TourRecipient {
  // Identifiant aléatoire réservé au lien individuel envoyé au destinataire.
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') tourId: string;
  @Column('uuid') stopId: string;
  @Column({ type: 'timestamptz', nullable: true }) etaAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true })
  positionConfirmedAt: Date | null;
  @Index() @Column({ type: 'varchar', length: 12 }) sms:
    'pending' | 'sending' | 'sent' | 'failed' | 'disabled';
}
