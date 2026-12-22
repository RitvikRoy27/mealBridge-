import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from '../../auth/entities/user.entity';

export enum BlacklistActionType {
  BLACKLISTED = 'BLACKLISTED',
  UNBLACKLISTED = 'UNBLACKLISTED',
}

@Entity('donor_blacklist_audit')
export class DonorBlacklistAudit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  donorId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'donorId' })
  donor?: User;

  @Column('uuid')
  adminId: string;

  @ManyToOne(() => User, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'adminId' })
  admin?: User;

  @Column({
    type: 'enum',
    enum: BlacklistActionType,
  })
  action: BlacklistActionType;

  @Column('text')
  reason: string;

  @CreateDateColumn()
  createdAt: Date;
}
