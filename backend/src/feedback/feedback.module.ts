import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FeedbackService } from './feedback.service';
import { FeedbackController } from './feedback.controller';
import { DonationFeedback } from './entities/donation-feedback.entity';
import { Donation } from '../donations/entities/donation.entity';
import { DonationClaim } from '../donations/entities/donation-claim.entity';
import { User } from '../auth/entities/user.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([DonationFeedback, Donation, DonationClaim, User]),
  ],
  controllers: [FeedbackController],
  providers: [FeedbackService],
  exports: [FeedbackService],
})
export class FeedbackModule {}
