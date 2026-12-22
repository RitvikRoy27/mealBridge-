import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
} from 'typeorm';
import { DonationStatus } from '../../donations/entities/donation.entity';

@Entity('admin_audit_log')
export class AdminAuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  adminId: string;

  @Column({ type: 'uuid' })
  donationId: string;

  @Column({ type: 'enum', enum: DonationStatus })
  previousStatus: DonationStatus;

  @Column({ type: 'enum', enum: DonationStatus })
  newStatus: DonationStatus;

  @Column({ type: 'text' })
  reason: string;

  @CreateDateColumn()
  createdAt: Date;
}
