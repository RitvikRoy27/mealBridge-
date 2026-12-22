import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { DataSource } from 'typeorm';
import { User } from './auth/entities/user.entity';
import { Donation } from './donations/entities/donation.entity';
import { DonationClaim } from './donations/entities/donation-claim.entity';
import { SupportTicket } from './admin/entities/support-ticket.entity';
import { FlaggedDonation } from './admin/entities/flagged-donation.entity';
import { AdminAuditLog } from './admin/entities/admin-audit-log.entity';
import { DonorBlacklistAudit } from './admin/entities/donor-blacklist-audit.entity';
import { DonationFeedback } from './feedback/entities/donation-feedback.entity';
import { UserNotification } from './notifications/entities/user-notification.entity';

function loadEnvIfPresent(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../.env'),
    path.resolve(__dirname, '../../.env'),
  ];

  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim();
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
    break;
  }
}

loadEnvIfPresent();

const dbSslEnabled = (process.env.DB_SSL || 'false') === 'true';

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DATABASE_HOST || 'localhost',
  port: parseInt(process.env.DATABASE_PORT || '5432', 10),
  username: process.env.POSTGRES_USER || 'postgres',
  password: process.env.POSTGRES_PASSWORD || 'postgres',
  database: process.env.POSTGRES_DB || 'surplus_db',
  entities: [
    User,
    Donation,
    DonationClaim,
    SupportTicket,
    FlaggedDonation,
    AdminAuditLog,
    DonorBlacklistAudit,
    DonationFeedback,
    UserNotification,
  ],
  migrations: [path.join(__dirname, 'migrations', '*{.ts,.js}')],
  synchronize: false,
  ssl: dbSslEnabled ? { rejectUnauthorized: false } : false,
});
