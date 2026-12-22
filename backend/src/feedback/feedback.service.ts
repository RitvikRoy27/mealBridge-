import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DonationFeedback } from './entities/donation-feedback.entity';
import { CreateFeedbackDto } from './dto/create-feedback.dto';
import {
  Donation,
  DonationStatus,
} from '../donations/entities/donation.entity';
import {
  DonationClaim,
  DonationClaimStatus,
} from '../donations/entities/donation-claim.entity';
import { User } from '../auth/entities/user.entity';
import { sanitizeUserForPublicOrParticipant } from '../common/sanitizers/response.sanitizer';

@Injectable()
export class FeedbackService {
  constructor(
    @InjectRepository(DonationFeedback)
    private readonly feedbackRepository: Repository<DonationFeedback>,
    @InjectRepository(Donation)
    private readonly donationRepository: Repository<Donation>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @Optional()
    @InjectRepository(DonationClaim)
    private readonly donationClaimsRepository?: Repository<DonationClaim>,
  ) {}

  async createFeedback(
    ngoId: string,
    createFeedbackDto: CreateFeedbackDto,
  ): Promise<DonationFeedback> {
    const { donationId, rating, comment } = createFeedbackDto;

    const donation = await this.donationRepository.findOne({
      where: { id: donationId },
    });

    if (!donation) {
      throw new NotFoundException('Donation not found');
    }

    const deliveredClaim = this.donationClaimsRepository
      ? await this.donationClaimsRepository.findOne({
          where: {
            donationId,
            ngoId,
            status: DonationClaimStatus.DELIVERED,
          },
        })
      : null;

    if (!deliveredClaim) {
      const anyClaim = this.donationClaimsRepository
        ? await this.donationClaimsRepository.findOne({
            where: { donationId, ngoId },
          })
        : null;

      if (anyClaim) {
        throw new BadRequestException(
          'Feedback can only be submitted for delivered donations',
        );
      }

      if (donation.claimedById !== ngoId) {
        throw new BadRequestException(
          'You can only provide feedback for donations you have claimed',
        );
      }

      if (donation.status !== DonationStatus.DELIVERED) {
        throw new BadRequestException(
          'Feedback can only be submitted for delivered donations',
        );
      }
    }

    const existingFeedback = await this.feedbackRepository.findOne({
      where: { donationId, ngoId },
    });

    if (existingFeedback) {
      throw new BadRequestException(
        'Feedback has already been submitted for this donation',
      );
    }

    const feedback = this.feedbackRepository.create({
      donationId,
      ngoId,
      rating,
      comment,
    });

    const savedFeedback = await this.feedbackRepository.save(feedback);

    // Update the donor's trustScore
    const donorId = donation.donorId;
    const { averageScore } = await this.getAverageRatingForDonor(donorId);

    await this.userRepository.update(donorId, {
      trustScore: averageScore,
    });

    return savedFeedback;
  }

  async getFeedbackForDonation(
    donationId: string,
  ): Promise<DonationFeedback[]> {
    const items = await this.feedbackRepository.find({
      where: { donationId },
      relations: ['ngo'],
    });
    return items.map((item) => ({
      ...item,
      ...(item.ngo
        ? {
            ngo: sanitizeUserForPublicOrParticipant(item.ngo, {
              includeContact: false,
            }) as any,
          }
        : {}),
    }));
  }

  async getAverageRatingForDonor(
    donorId: string,
  ): Promise<{ averageScore: number; totalReviews: number }> {
    // Find all donations created by this donor
    const donorDonations = await this.donationRepository.find({
      where: { donorId },
      select: ['id'], // Only fetch the IDs to optimize performance
    });

    if (donorDonations.length === 0) {
      // No donations mean no feedback
      return { averageScore: 0, totalReviews: 0 };
    }

    const donationIds = donorDonations.map((d) => d.id);

    // Fetch all feedback for these donations
    // Using QueryBuilder to handle the IN clause for UUIDs efficiently
    const queryBuilder = this.feedbackRepository.createQueryBuilder('feedback');

    const result = await queryBuilder
      .where('feedback.donationId IN (:...donationIds)', { donationIds })
      .select('AVG(feedback.rating)', 'averageScore')
      .addSelect('COUNT(feedback.id)', 'totalReviews')
      .getRawOne();

    const totalReviews = parseInt(result.totalReviews || '0', 10);
    const averageScore =
      totalReviews > 0
        ? parseFloat(parseFloat(result.averageScore).toFixed(1))
        : 0;

    return {
      averageScore,
      totalReviews,
    };
  }
}
