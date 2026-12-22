import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { Donation } from './donation.entity';
import { decimalNumericTransformer } from '../../common/transformers/numeric.transformer';

export enum DonationClaimStatus {
  CLAIMED = 'CLAIMED',
  PICKED_UP = 'PICKED_UP',
  DELIVERED = 'DELIVERED',
  CANCELLED = 'CANCELLED',
  EXPIRED = 'EXPIRED',
}

@Entity('donation_claim')
export class DonationClaim {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  donationId: string;

  @ManyToOne(() => Donation, (donation) => donation.claims, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'donationId' })
  donation: Donation;

  @Column('uuid')
  ngoId: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'ngoId' })
  ngo: User;

  @Column({ type: 'uuid', nullable: true })
  volunteerId: string | null;

  @ManyToOne(() => User, { nullable: true })
  @JoinColumn({ name: 'volunteerId' })
  volunteer: User | null;

  @Column('decimal', {
    precision: 10,
    scale: 2,
    transformer: decimalNumericTransformer,
  })
  quantity: number;

  @Column({
    type: 'enum',
    enum: DonationClaimStatus,
    enumName: 'donation_claim_status_enum',
    default: DonationClaimStatus.CLAIMED,
  })
  status: DonationClaimStatus;

  @Column({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  claimedAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  estimatedPickupTime: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  expiresAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  pickedUpAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  deliveredAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  cancelledAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  expiredAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
