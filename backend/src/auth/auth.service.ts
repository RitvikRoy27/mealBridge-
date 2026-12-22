import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  NotFoundException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { RegisterDto, LoginDto, UpdateProfileDto } from './dto/auth.dto';
import { User, UserRole } from './entities/user.entity';
import {
  Donation,
  DonationStatus,
} from '../donations/entities/donation.entity';
import {
  DonationClaim,
  DonationClaimStatus,
} from '../donations/entities/donation-claim.entity';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private usersRepository: Repository<User>,
    @InjectRepository(Donation)
    private donationsRepository: Repository<Donation>,
    private jwtService: JwtService,
    @Optional()
    @InjectRepository(DonationClaim)
    private donationClaimsRepository?: Repository<DonationClaim>,
  ) {}

  async register(registerDto: RegisterDto) {
    if (registerDto.role === UserRole.ADMIN) {
      throw new ForbiddenException(
        'Administrator accounts cannot be self-registered',
      );
    }

    const existingUser = await this.usersRepository.findOne({
      where: { email: registerDto.email },
    });

    if (existingUser) {
      throw new ConflictException('Email already exists');
    }

    const hashedPassword = await bcrypt.hash(registerDto.password, 10);

    const user = this.usersRepository.create({
      ...registerDto,
      password: hashedPassword,
    });

    await this.usersRepository.save(user);

    const token = this.jwtService.sign({
      sub: user.id,
      email: user.email,
      role: user.role,
    });

    return {
      success: true,
      data: {
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          isVerified: user.isVerified,
        },
      },
      message: 'User registered successfully',
    };
  }

  async login(loginDto: LoginDto) {
    const user = await this.usersRepository.findOne({
      where: { email: loginDto.email },
    });

    if (!user || !(await bcrypt.compare(loginDto.password, user.password))) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.isActive === false) {
      throw new ForbiddenException(
        'Your account has been suspended. Please contact an administrator.',
      );
    }

    const token = this.jwtService.sign({
      sub: user.id,
      email: user.email,
      role: user.role,
    });

    return {
      success: true,
      data: {
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          isVerified: user.isVerified,
        },
      },
      message: 'Login successful',
    };
  }

  private async getImpactStats(userId: string, role: string) {
    if (role === UserRole.ADMIN) {
      const totalDonations = await this.donationsRepository.count();
      const delivered = this.donationClaimsRepository
        ? await this.donationClaimsRepository.count({
            where: { status: DonationClaimStatus.DELIVERED },
          })
        : await this.donationsRepository.count({
            where: { status: DonationStatus.DELIVERED },
          });
      return {
        totalDonations,
        mealsProvided: delivered * 10,
        kgSaved: delivered * 5,
      };
    }

    if (role === 'VOLUNTEER') {
      if (this.donationClaimsRepository) {
        const claims = await this.donationClaimsRepository.find({
          where: {
            volunteerId: userId,
            status: DonationClaimStatus.DELIVERED,
          },
        });
        return {
          totalDonations: claims.length,
          mealsProvided: claims.length * 10,
          kgSaved: claims.length * 5,
        };
      }
      const deliveries = await this.donationsRepository.find({
        where: { volunteerId: userId, status: DonationStatus.DELIVERED },
      });
      return {
        totalDonations: deliveries.length,
        mealsProvided: deliveries.length * 10,
        kgSaved: deliveries.length * 5,
      };
    }

    if (role === 'NGO') {
      if (this.donationClaimsRepository) {
        const claims = await this.donationClaimsRepository.find({
          where: { ngoId: userId },
        });
        const delivered = claims.filter(
          (c) => c.status === DonationClaimStatus.DELIVERED,
        ).length;
        return {
          totalDonations: claims.length,
          mealsProvided: delivered * 10,
          kgSaved: delivered * 5,
        };
      }
      const claimed = await this.donationsRepository.find({
        where: { claimedById: userId },
      });
      const delivered = claimed.filter(
        (d) => d.status === DonationStatus.DELIVERED,
      ).length;
      return {
        totalDonations: claimed.length,
        mealsProvided: delivered * 10,
        kgSaved: delivered * 5,
      };
    }

    // DONOR
    const donations = await this.donationsRepository.find({
      where: { donorId: userId },
    });
    const delivered = donations.filter(
      (d) =>
        d.status === DonationStatus.DELIVERED ||
        d.status === DonationStatus.PARTIALLY_DELIVERED,
    ).length;
    return {
      totalDonations: donations.length,
      mealsProvided: delivered * 10,
      kgSaved: delivered * 5,
    };
  }

  // Shared badge catalog - must match donations.service.ts checkAndAwardBadges
  private static readonly BADGE_RULES = [
    {
      threshold: 10,
      badge: 'Newcomer',
      emoji: '🌱',
      description: 'Earned 10 karma points',
    },
    {
      threshold: 50,
      badge: 'Local Hero',
      emoji: '🦸',
      description: 'Earned 50 karma points',
    },
    {
      threshold: 150,
      badge: 'Champion',
      emoji: '🏆',
      description: 'Earned 150 karma points',
    },
    {
      threshold: 300,
      badge: 'Legend',
      emoji: '⭐',
      description: 'Earned 300 karma points',
    },
    {
      threshold: 500,
      badge: 'Superhero',
      emoji: '💫',
      description: 'Earned 500 karma points',
    },
  ];

  async getProfile(userId: string) {
    const user = await this.usersRepository.findOne({
      where: { id: userId },
    });

    if (!user) {
      throw new NotFoundException({
        success: false,
        message: 'User not found',
        statusCode: 404,
      });
    }

    const userWithoutPassword = { ...user } as any;
    delete userWithoutPassword.password;
    if (user.role !== UserRole.ADMIN) {
      delete userWithoutPassword.blacklistReason;
      delete userWithoutPassword.blacklistedBy;
      delete userWithoutPassword.unblacklistedBy;
    }
    const impactStats = await this.getImpactStats(userId, user.role);
    const karma = user.karmaPoints || 0;

    // Recompute earned badges from karma (catches any missed saves)
    const earnedBadgeNames: string[] = [];
    for (const rule of AuthService.BADGE_RULES) {
      if (karma >= rule.threshold) {
        earnedBadgeNames.push(`${rule.emoji} ${rule.badge}`);
      }
    }

    // Merge with stored badges and persist if new ones found
    const storedBadges = user.badges || [];
    const mergedBadges = [...new Set([...storedBadges, ...earnedBadgeNames])];
    if (mergedBadges.length > storedBadges.length) {
      user.badges = mergedBadges;
      await this.usersRepository.save(user);
    }

    // Build full badge catalog with earned/unearned status
    const badgeCatalog = AuthService.BADGE_RULES.map((rule, index) => ({
      id: String(index + 1),
      name: rule.badge,
      icon: rule.emoji,
      description: rule.description,
      earned: karma >= rule.threshold,
      requirement: rule.threshold,
    }));

    return {
      ...userWithoutPassword,
      karmaPoints: karma,
      badges: mergedBadges,
      badgeCatalog,
      level: this.calculateLevel(karma),
      nextLevelPoints: this.getNextLevelPoints(karma),
      impactStats,
    };
  }

  async updateProfile(userId: string, updateData: UpdateProfileDto) {
    const allowedUpdates: Partial<User> = {};
    if (updateData.name !== undefined) allowedUpdates.name = updateData.name;
    if (updateData.phone !== undefined) allowedUpdates.phone = updateData.phone;
    if (updateData.organizationName !== undefined)
      allowedUpdates.organizationName = updateData.organizationName;
    if (updateData.organizationType !== undefined)
      allowedUpdates.organizationType = updateData.organizationType;
    if (updateData.address !== undefined)
      allowedUpdates.address = updateData.address;
    if (updateData.latitude !== undefined)
      allowedUpdates.latitude = updateData.latitude;
    if (updateData.longitude !== undefined)
      allowedUpdates.longitude = updateData.longitude;
    if (updateData.vehicleType !== undefined)
      allowedUpdates.vehicleType = updateData.vehicleType;
    if (updateData.vehicleNumber !== undefined)
      allowedUpdates.vehicleNumber = updateData.vehicleNumber;
    if (updateData.isAvailable !== undefined)
      allowedUpdates.isAvailable = updateData.isAvailable;

    if (Object.keys(allowedUpdates).length > 0) {
      await this.usersRepository.update(userId, allowedUpdates);
    }

    const updatedProfile = await this.getProfile(userId);

    return {
      success: true,
      data: updatedProfile,
      message: 'Profile updated successfully',
    };
  }

  private calculateLevel(karmaPoints: number): number {
    if (karmaPoints < 100) return 1;
    if (karmaPoints < 250) return 2;
    if (karmaPoints < 500) return 3;
    if (karmaPoints < 1000) return 4;
    return 5;
  }

  private getNextLevelPoints(karmaPoints: number): number {
    if (karmaPoints < 100) return 100 - karmaPoints;
    if (karmaPoints < 250) return 250 - karmaPoints;
    if (karmaPoints < 500) return 500 - karmaPoints;
    if (karmaPoints < 1000) return 1000 - karmaPoints;
    return 0;
  }
}
