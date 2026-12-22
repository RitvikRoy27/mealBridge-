import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Donation } from '../donations/entities/donation.entity';
import { DonationClaim } from '../donations/entities/donation-claim.entity';
import { User } from '../auth/entities/user.entity';
import { ExpiryAlertService } from './expiry-alert.service';
import { EmailService } from '../common/email.service';
import { EventsModule } from '../events/events.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Donation, DonationClaim, User]),
    EventsModule,
  ],
  providers: [ExpiryAlertService, EmailService],
})
export class ExpiryModule {}
