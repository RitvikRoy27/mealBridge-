import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';
import { DonationClaim } from './donation-claim.entity';
import { decimalNumericTransformer } from '../../common/transformers/numeric.transformer';

export enum DonationStatus {
  AVAILABLE = 'AVAILABLE',
  PARTIALLY_CLAIMED = 'PARTIALLY_CLAIMED',
  FULLY_CLAIMED = 'FULLY_CLAIMED',
  PARTIALLY_DELIVERED = 'PARTIALLY_DELIVERED',
  DELIVERED = 'DELIVERED',
  EXPIRED = 'EXPIRED',
  CANCELLED = 'CANCELLED',
  // Legacy compatibility statuses retained in enum; new workflows use PARTIALLY_CLAIMED / FULLY_CLAIMED
  CLAIMED = 'CLAIMED',
  PICKED_UP = 'PICKED_UP',
}

@Entity()
export class Donation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string; // Name of the food item

  @Column()
  donorName: string; // Name of the donor

  @Column({ nullable: true })
  description: string; // Food description

  @Column('simple-json', { nullable: true })
  hygiene: any; // Hygiene checklist

  @Column('float', { nullable: true })
  donorTrustScore: number; // Donor trust score

  @Column()
  foodType: string; // Type of food (e.g., 'cooked', 'raw')

  @Column('decimal', {
    precision: 10,
    scale: 2,
    transformer: decimalNumericTransformer,
  })
  quantity: number;

  @Column('decimal', {
    precision: 10,
    scale: 2,
    default: 0,
    transformer: decimalNumericTransformer,
  })
  claimedQuantity: number;

  @Column('decimal', {
    precision: 10,
    scale: 2,
    default: 0,
    transformer: decimalNumericTransformer,
  })
  pickedUpQuantity: number;

  @Column('decimal', {
    precision: 10,
    scale: 2,
    default: 0,
    transformer: decimalNumericTransformer,
  })
  deliveredQuantity: number;

  @OneToMany(() => DonationClaim, (claim) => claim.donation)
  claims: DonationClaim[];

  @Column()
  unit: string; // e.g., "kg", "plates", "servings"

  @Column()
  preparationTime: string;

  // Location Data (optional when donor omits coordinates)
  @Column('float', { nullable: true })
  latitude: number | null;

  @Column('float', { nullable: true })
  longitude: number | null;

  @Column({ nullable: true })
  address: string;

  @Column('simple-array', { nullable: true })
  imageUrls: string[];

  @Column({ nullable: true })
  specialInstructions: string;

  @Column({
    type: 'enum',
    enum: DonationStatus,
    default: DonationStatus.AVAILABLE,
  })
  status: DonationStatus;

  @Column()
  donorId: string;

  // ✅ Relation to donor (for gamification - awards karma)
  @ManyToOne(() => User, { nullable: true })
  @JoinColumn({ name: 'donorId' })
  donor: User;

  @Column({ nullable: true })
  claimedById: string | null;

  // ✅ NEW: Volunteer who picks up/delivers the food
  @Column({ nullable: true })
  volunteerId: string | null;

  @Column({ type: 'timestamp', nullable: true })
  claimedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  estimatedPickupTime: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  expiryTime: Date;

  // ✅ NEW: Timestamps for workflow tracking
  @Column({ type: 'timestamp', nullable: true })
  pickedUpAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  deliveredAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  cancelledAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;
}
