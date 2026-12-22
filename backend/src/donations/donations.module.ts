import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';
import { DonationsService } from './donations.service';
import { DonationsController } from './donations.controller';
import { ClaimsController } from './claims.controller';
import { Donation } from './entities/donation.entity';
import { DonationClaim } from './entities/donation-claim.entity';
import { User } from '../auth/entities/user.entity';
import { AdminAuditLog } from '../admin/entities/admin-audit-log.entity';
import { CloudinaryService } from '../common/cloudinary.service';
import { AuthModule } from '../auth/auth.module';
import { EventsModule } from '../events/events.module';
import { RedisService } from '../common/redis.service';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([Donation, DonationClaim, User, AdminAuditLog]),
    AuthModule,
    EventsModule,
  ],
  controllers: [DonationsController, ClaimsController],
  providers: [DonationsService, CloudinaryService, RedisService],
  exports: [DonationsService],
})
export class DonationsModule {}
