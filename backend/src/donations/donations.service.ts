import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, EntityManager } from 'typeorm';
import { Cron } from '@nestjs/schedule';
import {
  CreateDonationDto,
  ClaimDonationDto,
  CreateClaimDto,
  GetDonationsQueryDto,
  GetClaimsQueryDto,
} from './dto/donations.dto';
import { Donation, DonationStatus } from './entities/donation.entity';
import {
  DonationClaim,
  DonationClaimStatus,
} from './entities/donation-claim.entity';
import { User, UserRole } from '../auth/entities/user.entity';
import { AdminAuditLog } from '../admin/entities/admin-audit-log.entity';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { EventsGateway } from '../events/events.gateway';
import { RedisService } from '../common/redis.service';
import {
  parseFiniteNumber,
  roundToTwoDecimals,
} from '../common/transformers/numeric.transformer';
import {
  DonationRequesterContext,
  sanitizeDonationResponse,
  sanitizeClaimResponse,
} from '../common/sanitizers/response.sanitizer';

export interface PaginatedDonationsResult<T = any> {
  data: T[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_RADIUS_METERS = 5000;
const MAX_RADIUS_METERS = 500_000;
const DONATIONS_CACHE_TTL_SECONDS = 60;

const ALLOWED_CLAIM_TRANSITIONS: Record<
  DonationClaimStatus,
  DonationClaimStatus[]
> = {
  [DonationClaimStatus.CLAIMED]: [
    DonationClaimStatus.PICKED_UP,
    DonationClaimStatus.CANCELLED,
  ],
  [DonationClaimStatus.PICKED_UP]: [DonationClaimStatus.DELIVERED],
  [DonationClaimStatus.DELIVERED]: [],
  [DonationClaimStatus.CANCELLED]: [],
  [DonationClaimStatus.EXPIRED]: [],
};

const ADMIN_OVERRIDE_TARGETS: DonationStatus[] = [
  DonationStatus.AVAILABLE,
  DonationStatus.EXPIRED,
];

interface PendingNotification {
  title: string;
  message: string;
  type: string;
  targetUserIds?: string[];
}

@Injectable()
export class DonationsService {
  private readonly logger = new Logger(DonationsService.name);
  private postgisAvailable: boolean | null = null;

  constructor(
    @InjectRepository(Donation)
    private donationsRepository: Repository<Donation>,
    @InjectRepository(User)
    private usersRepository: Repository<User>,
    @Inject(CACHE_MANAGER)
    private cacheManager: Record<string, any>,
    private eventsGateway: EventsGateway,
    private redisService: RedisService,
    @Optional()
    @InjectRepository(DonationClaim)
    private donationClaimsRepository?: Repository<DonationClaim>,
  ) {}

  private getClaimRepo(manager?: EntityManager): Repository<DonationClaim> {
    if (manager && typeof manager.getRepository === 'function') {
      return manager.getRepository(DonationClaim);
    }
    if (this.donationClaimsRepository) {
      return this.donationClaimsRepository;
    }
    return this.donationsRepository.manager.getRepository(DonationClaim);
  }

  private async loadClaimsForDonation(
    manager: EntityManager,
    donationId: string,
  ): Promise<DonationClaim[]> {
    if (typeof manager.createQueryBuilder === 'function') {
      return await manager
        .createQueryBuilder(DonationClaim, 'claim')
        .where('claim.donationId = :donationId', { donationId })
        .orderBy('claim.id', 'ASC')
        .setLock('pessimistic_write')
        .getMany();
    }
    if (typeof manager.find === 'function') {
      const found = await manager.find(DonationClaim, {
        where: { donationId },
      });
      return Array.isArray(found) ? found : [];
    }
    return [];
  }

  private recomputeDonationState(
    donation: Donation,
    claims: DonationClaim[],
    now: Date = new Date(),
  ): { remainingQuantity: number } {
    const totalQty = roundToTwoDecimals(
      parseFiniteNumber(donation.quantity, 'donation quantity'),
    );

    const activeOrDelivered = claims.filter(
      (c) =>
        c.status === DonationClaimStatus.CLAIMED ||
        c.status === DonationClaimStatus.PICKED_UP ||
        c.status === DonationClaimStatus.DELIVERED,
    );

    const rawClaimedSum = roundToTwoDecimals(
      activeOrDelivered.reduce(
        (sum, c) =>
          sum + roundToTwoDecimals(parseFiniteNumber(c.quantity, 'claim qty')),
        0,
      ),
    );

    if (rawClaimedSum > totalQty + 0.001) {
      throw new ConflictException(
        'Requested claim quantity exceeds remaining donation quantity',
      );
    }

    const claimedSum = Math.min(totalQty, rawClaimedSum);
    const pickedUpSum = Math.min(
      totalQty,
      roundToTwoDecimals(
        claims
          .filter(
            (c) =>
              c.status === DonationClaimStatus.PICKED_UP ||
              c.status === DonationClaimStatus.DELIVERED,
          )
          .reduce(
            (sum, c) =>
              sum +
              roundToTwoDecimals(parseFiniteNumber(c.quantity, 'claim qty')),
            0,
          ),
      ),
    );
    const deliveredSum = Math.min(
      totalQty,
      roundToTwoDecimals(
        claims
          .filter((c) => c.status === DonationClaimStatus.DELIVERED)
          .reduce(
            (sum, c) =>
              sum +
              roundToTwoDecimals(parseFiniteNumber(c.quantity, 'claim qty')),
            0,
          ),
      ),
    );

    const openClaims = claims.filter(
      (c) =>
        c.status === DonationClaimStatus.CLAIMED ||
        c.status === DonationClaimStatus.PICKED_UP,
    );
    const remainingQuantity = Math.max(
      0,
      roundToTwoDecimals(totalQty - claimedSum),
    );

    donation.claimedQuantity = claimedSum;
    donation.pickedUpQuantity = pickedUpSum;
    donation.deliveredQuantity = deliveredSum;

    // Never reopen an already EXPIRED or CANCELLED donation.
    if (
      donation.status === DonationStatus.EXPIRED ||
      donation.status === DonationStatus.CANCELLED
    ) {
      return { remainingQuantity };
    }

    const parentExpiredByTime =
      Boolean(donation.expiryTime) && new Date(donation.expiryTime) <= now;

    if (
      deliveredSum > 0 &&
      remainingQuantity === 0 &&
      openClaims.length === 0
    ) {
      donation.status = DonationStatus.DELIVERED;
      if (!donation.deliveredAt) {
        donation.deliveredAt = now;
      }
    } else if (parentExpiredByTime) {
      donation.status = DonationStatus.EXPIRED;
    } else if (deliveredSum > 0) {
      donation.status = DonationStatus.PARTIALLY_DELIVERED;
    } else if (claimedSum === 0) {
      donation.status = DonationStatus.AVAILABLE;
    } else if (remainingQuantity > 0) {
      donation.status = DonationStatus.PARTIALLY_CLAIMED;
    } else {
      donation.status = DonationStatus.FULLY_CLAIMED;
    }

    // Preserve legacy compatibility columns safely when single-claim or empty
    if (activeOrDelivered.length === 0) {
      if (donation.status === DonationStatus.AVAILABLE) {
        donation.claimedById = null;
        donation.volunteerId = null;
        donation.claimedAt = null;
        donation.estimatedPickupTime = null;
        (donation as any).pickedUpAt = null;
        (donation as any).deliveredAt = null;
      }
    } else if (activeOrDelivered.length === 1) {
      const sole = activeOrDelivered[0];
      donation.claimedById = sole.ngoId;
      donation.volunteerId = sole.volunteerId ?? null;
      donation.claimedAt = sole.claimedAt;
      donation.estimatedPickupTime = sole.estimatedPickupTime ?? null;
      if (sole.pickedUpAt) donation.pickedUpAt = sole.pickedUpAt;
      if (sole.deliveredAt) donation.deliveredAt = sole.deliveredAt;
    }

    return { remainingQuantity };
  }

  private async selectNearestAvailableVolunteer(
    manager: EntityManager,
    donation: Donation,
  ): Promise<User | null> {
    try {
      const availableVolunteers =
        typeof manager.find === 'function'
          ? await manager.find(User, {
              where: {
                role: UserRole.VOLUNTEER,
                isAvailable: true,
              } as any,
            })
          : await this.usersRepository.find({
              where: {
                role: UserRole.VOLUNTEER,
                isAvailable: true,
              } as any,
            });

      const eligibleVolunteers = (availableVolunteers || []).filter(
        (v) => v && v.isActive !== false,
      );

      if (eligibleVolunteers.length === 0) return null;

      if (
        donation.latitude !== null &&
        donation.latitude !== undefined &&
        donation.longitude !== null &&
        donation.longitude !== undefined &&
        Number.isFinite(Number(donation.latitude)) &&
        Number.isFinite(Number(donation.longitude))
      ) {
        const dLatOrigin = Number(donation.latitude);
        const dLonOrigin = Number(donation.longitude);
        const withDistance = eligibleVolunteers.map((v: any) => {
          const vLat = Number(v.latitude) || 0;
          const vLon = Number(v.longitude) || 0;
          const dLat = (vLat - dLatOrigin) * (Math.PI / 180);
          const dLon = (vLon - dLonOrigin) * (Math.PI / 180);
          const a =
            Math.sin(dLat / 2) ** 2 +
            Math.cos(dLatOrigin * (Math.PI / 180)) *
              Math.cos(vLat * (Math.PI / 180)) *
              Math.sin(dLon / 2) ** 2;
          return {
            volunteer: v,
            dist: 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)),
          };
        });
        withDistance.sort(
          (a, b) =>
            a.dist - b.dist ||
            String(a.volunteer.id).localeCompare(String(b.volunteer.id)),
        );
        return withDistance[0].volunteer;
      }

      const sorted = [...eligibleVolunteers].sort((a, b) =>
        String(a.id).localeCompare(String(b.id)),
      );
      return sorted[0];
    } catch (e) {
      this.logger.warn(
        'Auto-assign volunteer lookup failed (non-critical):',
        e,
      );
      return null;
    }
  }

  private async lockUsersInDeterministicOrder(
    manager: EntityManager,
    userIds: Array<string | null | undefined>,
    alreadyLocked?: Map<string, User>,
  ): Promise<Map<string, User>> {
    const map = new Map<string, User>(alreadyLocked || []);
    const uniqueToLock = Array.from(
      new Set(
        userIds.filter((id): id is string => Boolean(id) && !map.has(id!)),
      ),
    ).sort((a, b) => a.localeCompare(b));

    for (const uid of uniqueToLock) {
      const u = await manager.findOne(User, {
        where: { id: uid },
        lock: { mode: 'pessimistic_write' },
      });
      if (u) {
        map.set(uid, u);
      }
    }
    return map;
  }

  private async clearDonationCache(): Promise<void> {
    try {
      if (this.redisService) {
        await this.redisService.bumpNamespaceVersion();
        await this.redisService.deleteKeysByPattern('donations:list:*');
      }
    } catch (error) {
      this.logger.warn(
        'Failed to invalidate Redis donation cache, continuing safely',
        error,
      );
    }

    try {
      if (typeof this.cacheManager?.clear === 'function') {
        await this.cacheManager.clear();
      } else if (typeof this.cacheManager?.reset === 'function') {
        await this.cacheManager.reset();
      }
    } catch (error) {
      this.logger.warn(
        'Failed to clear cache manager, entries will expire naturally',
        error,
      );
    }
  }

  private async isPostgisAvailable(): Promise<boolean> {
    if (this.postgisAvailable !== null) {
      return this.postgisAvailable;
    }
    try {
      const manager = this.donationsRepository.manager;
      if (typeof manager?.query === 'function') {
        const rows = await manager.query(
          `SELECT 1 FROM pg_extension WHERE extname = 'postgis' LIMIT 1`,
        );
        this.postgisAvailable = Array.isArray(rows) && rows.length > 0;
        return this.postgisAvailable;
      }
    } catch {
      this.postgisAvailable = false;
    }
    return false;
  }

  async create(createDonationDto: CreateDonationDto, userId: string) {
    this.validateFoodSafety(createDonationDto);

    const hasLat =
      createDonationDto.latitude !== undefined &&
      createDonationDto.latitude !== null;
    const hasLng =
      createDonationDto.longitude !== undefined &&
      createDonationDto.longitude !== null;
    if (hasLat !== hasLng) {
      throw new BadRequestException(
        'Both latitude and longitude must be provided together',
      );
    }

    const normalizedQuantity = roundToTwoDecimals(
      parseFiniteNumber(createDonationDto.quantity, 'quantity'),
    );
    if (normalizedQuantity <= 0) {
      throw new BadRequestException('Quantity must be greater than 0');
    }

    const { saved, pendingNotifications } =
      await this.donationsRepository.manager.transaction(async (manager) => {
        const notifications: PendingNotification[] = [];

        const donor = await manager.findOne(User, {
          where: { id: userId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!donor) {
          throw new NotFoundException('Donor account not found');
        }
        if (donor.isActive === false) {
          throw new ForbiddenException('Your account is currently inactive.');
        }
        if (donor.role !== UserRole.DONOR) {
          throw new ForbiddenException('Only donors can create donations');
        }
        if (donor.isBlacklisted) {
          throw new ForbiddenException(
            'Your donor account has been blacklisted and cannot create new donations.',
          );
        }

        const authoritativeDonorName =
          donor.organizationName || donor.name || createDonationDto.donorName;

        const donation = this.donationsRepository.create({
          ...createDonationDto,
          latitude: hasLat ? Number(createDonationDto.latitude) : null,
          longitude: hasLng ? Number(createDonationDto.longitude) : null,
          donorName: authoritativeDonorName,
          quantity: normalizedQuantity,
          claimedQuantity: 0,
          pickedUpQuantity: 0,
          deliveredQuantity: 0,
          donorId: donor.id,
          status: DonationStatus.AVAILABLE,
        });

        const persistedDonation = await manager.save(donation);

        donor.karmaPoints = (donor.karmaPoints || 0) + 10;
        const newBadges = this.checkAndAwardBadges(donor);
        if (newBadges.length > 0) {
          donor.badges = [...new Set([...(donor.badges || []), ...newBadges])];
          for (const badge of newBadges) {
            notifications.push({
              title: 'New Badge Earned!',
              message: `Congratulations! You earned the ${badge} badge.`,
              type: 'new_food_nearby',
              targetUserIds: [donor.id],
            });
          }
        }
        await manager.save(donor);

        notifications.push({
          title: 'New Donation Available',
          message: `${persistedDonation.name || 'A new food donation'} (${normalizedQuantity} ${persistedDonation.unit}) is now available for pickup.`,
          type: 'new_food_nearby',
        });

        return {
          saved: persistedDonation,
          pendingNotifications: notifications,
        };
      });

    await this.clearDonationCache();
    this.eventsGateway.emitDonationCreated(saved);
    for (const notification of pendingNotifications) {
      this.eventsGateway.emitNotification(notification);
    }

    return sanitizeDonationResponse(saved, { userId, role: UserRole.DONOR });
  }

  private validateFoodSafety(createDonationDto: CreateDonationDto) {
    const now = new Date();
    const expiryDate = new Date(createDonationDto.expiryTime);
    const preparationDate = new Date(createDonationDto.preparationTime);

    if (expiryDate <= now) {
      throw new BadRequestException(
        'Donation expiry time cannot be in the past',
      );
    }

    if (preparationDate > now) {
      throw new BadRequestException('Preparation time cannot be in the future');
    }

    const highRiskFoodTypes = ['cooked', 'dairy', 'meat', 'poultry', 'seafood'];
    const foodTypeLower = createDonationDto.foodType.toLowerCase();
    const isHighRisk = highRiskFoodTypes.some((type) =>
      foodTypeLower.includes(type),
    );

    if (isHighRisk) {
      const minSafeWindowHours = 2;
      const safeLimit = new Date(
        now.getTime() + minSafeWindowHours * 60 * 60 * 1000,
      );

      if (expiryDate < safeLimit) {
        throw new BadRequestException(
          `High-risk food (${createDonationDto.foodType}) must have at least ${minSafeWindowHours} hours of safe consumption window remaining.`,
        );
      }
    }
  }

  @Cron('*/5 * * * *')
  async handleExpiredDonations(): Promise<number> {
    this.logger.log('Running expiry cron job...');
    try {
      const expiredCount = await this.expireOverdueDonations();
      if (expiredCount === 0) {
        this.logger.log('No expired donations or claims found.');
      } else {
        this.logger.log(
          `Expired ${expiredCount} overdue donation(s)/claim(s).`,
        );
      }
      return expiredCount;
    } catch (error) {
      this.logger.error('Expiry cron job failed', error);
      return 0;
    }
  }

  /**
   * Atomically handles:
   * 1) Parent donation expiry (expires parent donation + any unpicked CLAIMED claims without reopening quantity)
   * 2) Optional individual claim expiry (expires overdue CLAIMED claims and releases quantity ONLY if parent donation is still valid)
   * Executed with SKIP LOCKED row-level locks in strict Donation -> DonationClaim order; side effects run post-commit.
   */
  async expireOverdueDonations(now: Date = new Date()): Promise<number> {
    const { expiredCount, pendingNotifications } =
      await this.donationsRepository.manager.transaction(async (manager) => {
        const notifications: PendingNotification[] = [];
        const processedDonationIds = new Set<string>();
        let count = 0;

        // A. Expire overdue parent donations (never touch DELIVERED or already EXPIRED)
        let overdueDonations: Donation[] = [];
        if (typeof manager.createQueryBuilder === 'function') {
          overdueDonations = await manager
            .createQueryBuilder(Donation, 'donation')
            .where('donation.status NOT IN (:...terminalStatuses)', {
              terminalStatuses: [
                DonationStatus.DELIVERED,
                DonationStatus.EXPIRED,
                DonationStatus.CANCELLED,
              ],
            })
            .andWhere('donation.expiryTime <= :now', { now })
            .orderBy('donation.id', 'ASC')
            .setLock('pessimistic_write')
            .setOnLocked('skip_locked')
            .getMany();
        } else if (typeof manager.find === 'function') {
          const rows = await manager.find(Donation, {
            where: {
              status: In([
                DonationStatus.AVAILABLE,
                DonationStatus.PARTIALLY_CLAIMED,
                DonationStatus.FULLY_CLAIMED,
                DonationStatus.PARTIALLY_DELIVERED,
                DonationStatus.CLAIMED,
              ]),
            },
          });
          overdueDonations = rows.filter(
            (d) => d.expiryTime && new Date(d.expiryTime) <= now,
          );
        }

        for (const donation of overdueDonations) {
          if (
            donation.status === DonationStatus.DELIVERED ||
            donation.status === DonationStatus.EXPIRED ||
            donation.status === DonationStatus.CANCELLED ||
            !donation.expiryTime ||
            new Date(donation.expiryTime) > now
          ) {
            continue;
          }

          processedDonationIds.add(donation.id);

          const claims = await this.loadClaimsForDonation(manager, donation.id);
          const unpickedClaims = claims.filter(
            (c) => c.status === DonationClaimStatus.CLAIMED,
          );
          const affectedNgoIds = new Set<string>();

          for (const claim of unpickedClaims) {
            claim.status = DonationClaimStatus.EXPIRED;
            claim.expiredAt = now;
            if (claim.ngoId) affectedNgoIds.add(claim.ngoId);
          }
          if (unpickedClaims.length > 0) {
            await manager.save(unpickedClaims);
          } else if (donation.claimedById) {
            affectedNgoIds.add(donation.claimedById);
          }

          donation.status = DonationStatus.EXPIRED;
          await manager.save(donation);
          count += 1;

          const targetUsers = [donation.donorId, ...affectedNgoIds].filter(
            (uid): uid is string => Boolean(uid),
          );
          notifications.push({
            title: 'Donation Expired',
            message: `Donation "${donation.name || 'Food listing'}" passed its expiry time and is now expired.`,
            type: 'near_expiry',
            targetUserIds: targetUsers.length ? targetUsers : undefined,
          });
        }

        // B. Optional individual claim expiry while parent donation may still be valid
        let candidateDonationIds: string[] = [];
        if (typeof manager.createQueryBuilder === 'function') {
          const rows = await manager
            .createQueryBuilder(DonationClaim, 'claim')
            .select('DISTINCT claim.donationId', 'donationId')
            .where('claim.status = :status', {
              status: DonationClaimStatus.CLAIMED,
            })
            .andWhere('claim.expiresAt IS NOT NULL')
            .andWhere('claim.expiresAt <= :now', { now })
            .getRawMany<{ donationId: string }>();
          candidateDonationIds = rows
            .map((r) => r.donationId)
            .filter((did) => Boolean(did) && !processedDonationIds.has(did))
            .sort((a, b) => a.localeCompare(b));
        }

        for (const donationId of candidateDonationIds) {
          const donation =
            typeof manager.createQueryBuilder === 'function'
              ? await manager
                  .createQueryBuilder(Donation, 'donation')
                  .where('donation.id = :id', { id: donationId })
                  .setLock('pessimistic_write')
                  .setOnLocked('skip_locked')
                  .getOne()
              : await manager.findOne(Donation, { where: { id: donationId } });

          if (
            !donation ||
            donation.status === DonationStatus.CANCELLED ||
            donation.status === DonationStatus.DELIVERED
          ) {
            continue;
          }

          const allClaims = await this.loadClaimsForDonation(
            manager,
            donation.id,
          );
          const parentExpired =
            donation.status === DonationStatus.EXPIRED ||
            (Boolean(donation.expiryTime) &&
              new Date(donation.expiryTime) <= now);

          const claimsToExpire = allClaims.filter((c) => {
            if (c.status !== DonationClaimStatus.CLAIMED) return false;
            if (parentExpired) return true;
            return Boolean(c.expiresAt) && new Date(c.expiresAt!) <= now;
          });

          if (claimsToExpire.length === 0) continue;

          for (const claim of claimsToExpire) {
            claim.status = DonationClaimStatus.EXPIRED;
            claim.expiredAt = now;
            notifications.push({
              title: parentExpired
                ? 'Donation Claim Expired'
                : 'Claim Released After Timeout',
              message: parentExpired
                ? `Your claim for "${donation.name}" expired because the donation reached its expiry time.`
                : `Your unpicked claim of ${claim.quantity} ${donation.unit} for "${donation.name}" expired and was returned to available quantity.`,
              type: 'near_expiry',
              targetUserIds: [claim.ngoId, donation.donorId].filter(
                (uid): uid is string => Boolean(uid),
              ),
            });
          }

          await manager.save(claimsToExpire);

          if (parentExpired) {
            donation.status = DonationStatus.EXPIRED;
            await manager.save(donation);
          } else {
            this.recomputeDonationState(donation, allClaims, now);
            await manager.save(donation);
          }

          count += claimsToExpire.length;
        }

        return {
          expiredCount: count,
          pendingNotifications: notifications,
        };
      });

    if (expiredCount > 0) {
      await this.clearDonationCache();
      for (const notification of pendingNotifications) {
        this.eventsGateway.emitNotification(notification);
      }
    }

    return expiredCount;
  }

  async findAll(
    queryOrLat?: GetDonationsQueryDto | number,
    longitude?: number,
    radiusKm?: number,
    statusFilter?: string[],
  ): Promise<PaginatedDonationsResult> {
    const query: GetDonationsQueryDto =
      typeof queryOrLat === 'object' && queryOrLat !== null
        ? queryOrLat
        : {
            latitude: queryOrLat as number | undefined,
            longitude,
            radius: radiusKm,
            status: statusFilter?.join(','),
          };

    const hasLat = query.latitude !== undefined && query.latitude !== null;
    const hasLng = query.longitude !== undefined && query.longitude !== null;
    if (hasLat !== hasLng) {
      throw new BadRequestException(
        'Both latitude and longitude must be provided together',
      );
    }

    let lat: number | undefined;
    let lon: number | undefined;
    let radiusMeters: number | undefined;

    if (hasLat && hasLng) {
      lat = Number(query.latitude);
      lon = Number(query.longitude);
      if (
        !Number.isFinite(lat) ||
        lat < -90 ||
        lat > 90 ||
        !Number.isFinite(lon) ||
        lon < -180 ||
        lon > 180
      ) {
        throw new BadRequestException(
          'Invalid latitude or longitude coordinates',
        );
      }

      if (query.radiusMeters !== undefined && query.radiusMeters !== null) {
        radiusMeters = Number(query.radiusMeters);
      } else if (query.radius !== undefined && query.radius !== null) {
        radiusMeters = Number(query.radius) * 1000;
      } else {
        radiusMeters = DEFAULT_RADIUS_METERS;
      }

      if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) {
        throw new BadRequestException('Search radius must be positive');
      }
      radiusMeters = Math.min(radiusMeters, MAX_RADIUS_METERS);
    }

    const page = Math.max(
      DEFAULT_PAGE,
      Math.floor(Number(query.page || DEFAULT_PAGE)),
    );
    const rawLimit = Math.floor(Number(query.limit || DEFAULT_LIMIT));
    const limit = Math.min(MAX_LIMIT, Math.max(1, rawLimit));

    const defaultStatuses = [
      DonationStatus.AVAILABLE,
      DonationStatus.PARTIALLY_CLAIMED,
      DonationStatus.FULLY_CLAIMED,
      DonationStatus.PARTIALLY_DELIVERED,
      DonationStatus.DELIVERED,
      DonationStatus.CLAIMED,
      DonationStatus.PICKED_UP,
    ];
    const requestedStatuses = query.status
      ? query.status
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((s) =>
            Object.values(DonationStatus).includes(s as DonationStatus),
          )
      : defaultStatuses;
    const statuses = Array.from(
      new Set(requestedStatuses.length ? requestedStatuses : defaultStatuses),
    ).sort();

    const normalizedFoodType =
      query.foodType && query.foodType.trim().toLowerCase() !== 'all'
        ? query.foodType.trim().toLowerCase()
        : undefined;

    const geoKey =
      lat !== undefined && lon !== undefined && radiusMeters !== undefined
        ? `${lat.toFixed(5)},${lon.toFixed(5)},${Math.round(radiusMeters)}`
        : 'none';
    const version = await this.redisService.getNamespaceVersion();
    const cacheKey = `donations:list:v${version}:s=${statuses.join(',')}:ft=${normalizedFoodType || 'all'}:geo=${geoKey}:p=${page}:l=${limit}`;

    const cached =
      await this.redisService.getJson<PaginatedDonationsResult>(cacheKey);
    if (cached && Array.isArray(cached.data) && cached.meta) {
      return cached;
    }

    try {
      await this.expireOverdueDonations();
    } catch (error) {
      this.logger.warn('Failed inline overdue expiry check', error);
    }

    const qb = this.donationsRepository
      .createQueryBuilder('donation')
      .where('donation.status IN (:...statuses)', { statuses });

    if (normalizedFoodType) {
      qb.andWhere('LOWER(donation.foodType) = :foodType', {
        foodType: normalizedFoodType,
      });
    }

    if (lat !== undefined && lon !== undefined && radiusMeters !== undefined) {
      qb.andWhere(
        'donation.latitude IS NOT NULL AND donation.longitude IS NOT NULL',
      );

      const usePostgis = await this.isPostgisAvailable();
      if (usePostgis) {
        const pointExpr = `ST_SetSRID(ST_MakePoint(donation.longitude, donation.latitude), 4326)::geography`;
        const targetExpr = `ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography`;
        qb.andWhere(`ST_DWithin(${pointExpr}, ${targetExpr}, :radiusMeters)`, {
          lat,
          lon,
          radiusMeters,
        })
          .addSelect(`ST_Distance(${pointExpr}, ${targetExpr})`, 'distance')
          .orderBy('distance', 'ASC')
          .addOrderBy('donation.id', 'ASC');
      } else {
        const latDelta = radiusMeters / 111_320;
        const cosLat = Math.max(
          0.01,
          Math.abs(Math.cos((lat * Math.PI) / 180)),
        );
        const lonDelta = Math.min(180, radiusMeters / (111_320 * cosLat));

        qb.andWhere('donation.latitude BETWEEN :minLat AND :maxLat', {
          minLat: lat - latDelta,
          maxLat: lat + latDelta,
        }).andWhere('donation.longitude BETWEEN :minLon AND :maxLon', {
          minLon: lon - lonDelta,
          maxLon: lon + lonDelta,
        });

        const haversineMetersExpr = `(6371000 * acos(LEAST(1.0, GREATEST(-1.0, cos(radians(:lat)) * cos(radians(donation.latitude)) * cos(radians(donation.longitude) - radians(:lon)) + sin(radians(:lat)) * sin(radians(donation.latitude))))))`;
        qb.andWhere(`${haversineMetersExpr} <= :radiusMeters`, {
          lat,
          lon,
          radiusMeters,
        })
          .addSelect(haversineMetersExpr, 'distance')
          .orderBy('distance', 'ASC')
          .addOrderBy('donation.id', 'ASC');
      }
    } else {
      qb.orderBy('donation.createdAt', 'DESC').addOrderBy(
        'donation.id',
        'DESC',
      );
    }

    const total = await qb.clone().orderBy().getCount();
    const rows = await qb
      .offset((page - 1) * limit)
      .limit(limit)
      .getMany();

    const sanitizedData = rows.map((d) => sanitizeDonationResponse(d, null));
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    const result: PaginatedDonationsResult = {
      data: sanitizedData,
      meta: {
        total,
        page,
        limit,
        totalPages,
      },
    };

    const ttlSeconds = parseInt(
      process.env.DONATIONS_CACHE_TTL_SECONDS ||
        String(DONATIONS_CACHE_TTL_SECONDS),
      10,
    );
    await this.redisService.setJson(
      cacheKey,
      result,
      Number.isFinite(ttlSeconds) && ttlSeconds > 0
        ? ttlSeconds
        : DONATIONS_CACHE_TTL_SECONDS,
    );

    return result;
  }

  async findOneById(id: string, requester: DonationRequesterContext) {
    if (!requester?.userId) {
      throw new ForbiddenException('Authentication required');
    }

    const requestingUser = await this.usersRepository.findOne({
      where: { id: requester.userId },
      select: ['id', 'role', 'isActive', 'isVerified'],
    });
    if (!requestingUser || requestingUser.isActive === false) {
      throw new ForbiddenException('Your account is currently inactive.');
    }

    let donation: Donation | null = null;
    try {
      donation = await this.donationsRepository.findOne({
        where: { id },
        relations: ['donor'],
      });
    } catch (error: any) {
      if (error?.code === '22P02') {
        throw new NotFoundException('Donation not found');
      }
      throw error;
    }

    if (!donation) {
      throw new NotFoundException('Donation not found');
    }

    const claims = await this.getClaimRepo().find({
      where: { donationId: donation.id },
      relations: ['ngo', 'volunteer'],
      order: { claimedAt: 'ASC', id: 'ASC' },
    });

    const effectiveRequester: DonationRequesterContext = {
      userId: requestingUser.id,
      role: requestingUser.role,
    };

    const isClaimParticipant = claims.some(
      (c) =>
        c.ngoId === requestingUser.id || c.volunteerId === requestingUser.id,
    );
    const isParticipant =
      donation.donorId === requestingUser.id ||
      donation.claimedById === requestingUser.id ||
      donation.volunteerId === requestingUser.id ||
      isClaimParticipant;

    const remainingQuantity = Math.max(
      0,
      roundToTwoDecimals(
        Number(donation.quantity || 0) - Number(donation.claimedQuantity || 0),
      ),
    );
    const isDiscoverableForNgo =
      requestingUser.role === UserRole.NGO &&
      remainingQuantity > 0 &&
      donation.status !== DonationStatus.EXPIRED &&
      donation.status !== DonationStatus.CANCELLED &&
      donation.status !== DonationStatus.DELIVERED;

    if (
      donation.status !== DonationStatus.AVAILABLE &&
      !isDiscoverableForNgo &&
      requestingUser.role !== UserRole.ADMIN &&
      !isParticipant
    ) {
      throw new ForbiddenException(
        'You are not authorized to view details for this donation',
      );
    }

    const shouldLoadLegacyParticipants =
      requestingUser.role === UserRole.ADMIN || isParticipant;

    if (shouldLoadLegacyParticipants) {
      const participantSelect: (keyof User)[] = [
        'id',
        'name',
        'organizationName',
        'organizationType',
        'role',
        'isVerified',
        'isActive',
        'address',
        'phone',
        'email',
        'trustScore',
        'vehicleType',
        'vehicleNumber',
      ];

      if (donation.claimedById) {
        (donation as any).claimedBy = await this.usersRepository.findOne({
          where: { id: donation.claimedById },
          select: participantSelect,
        });
      }

      if (donation.volunteerId) {
        (donation as any).volunteer = await this.usersRepository.findOne({
          where: { id: donation.volunteerId },
          select: participantSelect,
        });
      }
    }

    (donation as any).claims = claims;

    return sanitizeDonationResponse(donation, effectiveRequester);
  }

  private async _createClaimInternal(
    id: string,
    claimDto: ClaimDonationDto | CreateClaimDto,
    userId: string,
  ) {
    let parsedEstimatedPickupTime: Date | null = null;
    if (claimDto?.estimatedPickupTime) {
      const parsedDate = new Date(claimDto.estimatedPickupTime);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new BadRequestException('Invalid estimated pickup time');
      }
      parsedEstimatedPickupTime = parsedDate;
    }

    const rawExpiresIn = (claimDto as ClaimDonationDto)?.expiresInMinutes;
    let expiresInMinutes: number | null = null;
    if (rawExpiresIn !== undefined && rawExpiresIn !== null) {
      const parsedMinutes = Number(rawExpiresIn);
      if (!Number.isFinite(parsedMinutes) || parsedMinutes <= 0) {
        throw new BadRequestException(
          'Claim expiry duration must be a positive number of minutes',
        );
      }
      expiresInMinutes = parsedMinutes;
    }

    const rawRequestedQuantity = (claimDto as ClaimDonationDto)?.quantity;
    if (rawRequestedQuantity !== undefined && rawRequestedQuantity !== null) {
      const parsedQty = Number(rawRequestedQuantity);
      if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
        throw new BadRequestException(
          'Requested claim quantity must be greater than 0',
        );
      }
    }

    const {
      savedClaim,
      savedDonation,
      remainingQuantity,
      volunteerAssignedPayload,
      pendingNotifications,
    } = await this.donationsRepository.manager.transaction(
      async (transactionalEntityManager) => {
        const notifications: PendingNotification[] = [];

        // Consistent Lock Order: 1. Parent Donation -> 2. User -> 3. DonationClaim[]
        const donation = await transactionalEntityManager.findOne(Donation, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!donation) {
          throw new NotFoundException('Donation not found');
        }

        const user = await transactionalEntityManager.findOne(User, {
          where: { id: userId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!user) {
          throw new NotFoundException('User not found');
        }

        if (user.role !== UserRole.NGO) {
          throw new ForbiddenException('Only NGOs can claim donations');
        }
        if (user.isActive === false) {
          throw new ForbiddenException(
            'Your NGO account is currently inactive.',
          );
        }
        if (!user.isVerified) {
          throw new ForbiddenException(
            'Your NGO account is not yet verified. Please wait for admin approval before claiming donations.',
          );
        }

        const now = new Date();
        if (
          donation.status === DonationStatus.EXPIRED ||
          (donation.expiryTime && new Date(donation.expiryTime) <= now)
        ) {
          throw new BadRequestException(
            'This donation has expired and can no longer be claimed.',
          );
        }

        if (donation.status === DonationStatus.CANCELLED) {
          throw new ConflictException(
            'This donation has been cancelled by the donor and can no longer be claimed.',
          );
        }

        if (donation.status === DonationStatus.DELIVERED) {
          throw new ConflictException('Donation has already been delivered');
        }

        const donationQuantity = roundToTwoDecimals(
          parseFiniteNumber(donation.quantity, 'donation quantity'),
        );
        if (donationQuantity <= 0) {
          throw new BadRequestException(
            'Donation quantity must be greater than 0',
          );
        }

        const existingClaims = await this.loadClaimsForDonation(
          transactionalEntityManager,
          donation.id,
        );
        const currentClaimedSum = roundToTwoDecimals(
          existingClaims
            .filter(
              (c) =>
                c.status === DonationClaimStatus.CLAIMED ||
                c.status === DonationClaimStatus.PICKED_UP ||
                c.status === DonationClaimStatus.DELIVERED,
            )
            .reduce(
              (sum, c) =>
                sum +
                roundToTwoDecimals(parseFiniteNumber(c.quantity, 'claim qty')),
              0,
            ),
        );
        const availableRemaining = Math.max(
          0,
          roundToTwoDecimals(donationQuantity - currentClaimedSum),
        );

        const requestedQty =
          rawRequestedQuantity !== undefined && rawRequestedQuantity !== null
            ? roundToTwoDecimals(
                parseFiniteNumber(rawRequestedQuantity, 'requested quantity'),
              )
            : availableRemaining;

        if (requestedQty <= 0) {
          if (availableRemaining <= 0) {
            throw new ConflictException(
              'Donation is already fully claimed with 0 remaining quantity',
            );
          }
          throw new BadRequestException(
            'Requested claim quantity must be greater than 0',
          );
        }

        if (availableRemaining <= 0 || requestedQty > availableRemaining) {
          throw new ConflictException(
            availableRemaining <= 0
              ? 'Donation already claimed'
              : `Only ${availableRemaining} ${donation.unit} remaining available to claim`,
          );
        }

        const assignedVolunteer = await this.selectNearestAvailableVolunteer(
          transactionalEntityManager,
          donation,
        );

        let claimExpiresAt: Date | null = null;
        if (expiresInMinutes !== null) {
          const requestedExpiry = new Date(
            now.getTime() + expiresInMinutes * 60_000,
          );
          claimExpiresAt = donation.expiryTime
            ? new Date(
                Math.min(
                  requestedExpiry.getTime(),
                  new Date(donation.expiryTime).getTime(),
                ),
              )
            : requestedExpiry;
        }

        const claimRepo = this.getClaimRepo(transactionalEntityManager);
        const claimEntity = claimRepo.create({
          donationId: donation.id,
          ngoId: user.id,
          volunteerId: assignedVolunteer?.id ?? null,
          quantity: requestedQty,
          status: DonationClaimStatus.CLAIMED,
          claimedAt: now,
          estimatedPickupTime: parsedEstimatedPickupTime,
          expiresAt: claimExpiresAt,
        });

        const persistedClaim =
          await transactionalEntityManager.save(claimEntity);

        const updatedClaims = [...existingClaims, persistedClaim];
        const { remainingQuantity: nextRemaining } =
          this.recomputeDonationState(donation, updatedClaims, now);

        user.karmaPoints = (user.karmaPoints || 0) + 10;
        const newBadges = this.checkAndAwardBadges(user);
        if (newBadges.length > 0) {
          user.badges = [...new Set([...(user.badges || []), ...newBadges])];
          for (const badge of newBadges) {
            notifications.push({
              title: 'New Badge Earned!',
              message: `Congratulations! You earned the ${badge} badge.`,
              type: 'new_food_nearby',
              targetUserIds: [user.id],
            });
          }
        }

        await transactionalEntityManager.save(user);
        const persistedDonation =
          await transactionalEntityManager.save(donation);
        persistedDonation.claims = updatedClaims;

        let assignmentPayload: {
          volunteerId: string;
          donationId: string;
          claimId: string;
          quantity: number;
          unit: string;
          donationName: string;
          donorAddress: string;
          ngoName: string;
        } | null = null;

        if (assignedVolunteer) {
          assignmentPayload = {
            volunteerId: assignedVolunteer.id,
            donationId: persistedDonation.id,
            claimId: persistedClaim.id,
            quantity: requestedQty,
            unit: persistedDonation.unit,
            donationName: persistedDonation.name,
            donorAddress: persistedDonation.address || 'See donation details',
            ngoName: user.organizationName || user.name || 'NGO',
          };
          notifications.push({
            title: '🚗 Pickup Assignment',
            message: `You've been assigned to pick up ${requestedQty} ${persistedDonation.unit} of "${persistedDonation.name}".`,
            type: 'pickup_assigned',
            targetUserIds: [assignedVolunteer.id],
          });
        }

        notifications.push({
          title: 'Donation Claimed',
          message: `${user.organizationName || user.name || 'An NGO'} claimed ${requestedQty} ${persistedDonation.unit} of "${persistedDonation.name}" (${nextRemaining} ${persistedDonation.unit} remaining).`,
          type: 'food_claimed',
          targetUserIds: persistedDonation.donorId
            ? [persistedDonation.donorId]
            : undefined,
        });

        persistedClaim.donation = persistedDonation;
        persistedClaim.ngo = user;
        persistedClaim.volunteer = assignedVolunteer;

        return {
          savedClaim: persistedClaim,
          savedDonation: persistedDonation,
          remainingQuantity: nextRemaining,
          volunteerAssignedPayload: assignmentPayload,
          pendingNotifications: notifications,
        };
      },
    );

    await this.clearDonationCache();
    if (volunteerAssignedPayload) {
      this.eventsGateway.emitVolunteerAssigned(volunteerAssignedPayload);
    }
    this.eventsGateway.emitDonationClaimed({
      donationId: savedDonation.id,
      claimId: savedClaim.id,
      claimedBy: userId,
      claimedQuantity: savedDonation.claimedQuantity,
      remainingQuantity,
      status: savedDonation.status,
    });
    for (const notification of pendingNotifications) {
      this.eventsGateway.emitNotification(notification);
    }

    return {
      savedClaim,
      savedDonation,
      remainingQuantity,
    };
  }

  async createClaim(
    donationId: string,
    createClaimDto: CreateClaimDto | ClaimDonationDto,
    userId: string,
  ) {
    const { savedClaim } = await this._createClaimInternal(
      donationId,
      createClaimDto,
      userId,
    );
    return sanitizeClaimResponse(savedClaim, {
      userId,
      role: UserRole.NGO,
    });
  }

  // Legacy full/partial claim entrypoint kept for backward compatibility (PATCH /donations/:id/claim)
  async claim(
    id: string,
    claimDto: ClaimDonationDto,
    userId: string,
  ): Promise<
    Donation & {
      claimId: string;
      claimedQuantity: number;
      pickedUpQuantity: number;
      deliveredQuantity: number;
      remainingQuantity: number;
    }
  > {
    const { savedDonation, savedClaim } = await this._createClaimInternal(
      id,
      claimDto,
      userId,
    );
    const sanitized = sanitizeDonationResponse(savedDonation, {
      userId,
      role: UserRole.NGO,
    }) as any;
    return {
      ...sanitized,
      claimId: savedClaim.id,
    };
  }

  async cancelClaim(claimId: string, userId: string) {
    const existingRef = await this.getClaimRepo().findOne({
      where: { id: claimId },
      select: ['id', 'donationId'],
    });
    if (!existingRef) {
      throw new NotFoundException('Claim not found');
    }

    const {
      savedClaim,
      savedDonation,
      remainingQuantity,
      pendingNotifications,
      requesterRole,
    } = await this.donationsRepository.manager.transaction(async (manager) => {
      const notifications: PendingNotification[] = [];

      // Lock Order: Donation -> Claims -> Acting User
      const donation = await manager.findOne(Donation, {
        where: { id: existingRef.donationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!donation) {
        throw new NotFoundException('Donation not found');
      }

      const lockedClaims = await this.loadClaimsForDonation(
        manager,
        donation.id,
      );
      const claim = lockedClaims.find((c) => c.id === claimId);
      if (!claim) {
        throw new NotFoundException('Claim not found');
      }

      const requestingUser = await manager.findOne(User, {
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!requestingUser) {
        throw new NotFoundException('User not found');
      }
      if (requestingUser.isActive === false) {
        throw new ForbiddenException('Your account is currently inactive.');
      }

      if (requestingUser.role === UserRole.NGO) {
        if (!requestingUser.isVerified) {
          throw new ForbiddenException('Your NGO account is not verified.');
        }
        if (claim.ngoId !== userId) {
          throw new ForbiddenException(
            'You are not authorized to cancel another NGO claim',
          );
        }
      } else if (requestingUser.role === UserRole.DONOR) {
        if (requestingUser.isBlacklisted) {
          throw new ForbiddenException(
            'Your donor account has been blacklisted and cannot modify donation claims.',
          );
        }
        if (donation.donorId !== userId) {
          throw new ForbiddenException(
            'You are not authorized to cancel claims for this donation',
          );
        }
      } else {
        throw new ForbiddenException(
          'Only the owning NGO or donor can cancel an unpicked claim',
        );
      }

      if (claim.status !== DonationClaimStatus.CLAIMED) {
        throw new BadRequestException(
          `Cannot cancel claim in ${claim.status} state`,
        );
      }

      const now = new Date();
      if (
        donation.status === DonationStatus.EXPIRED ||
        (donation.expiryTime && new Date(donation.expiryTime) <= now)
      ) {
        throw new BadRequestException(
          'Cannot release a claim for an expired donation',
        );
      }

      if (donation.status === DonationStatus.CANCELLED) {
        throw new BadRequestException(
          'Cannot modify a claim for a cancelled donation',
        );
      }

      claim.status = DonationClaimStatus.CANCELLED;
      claim.cancelledAt = now;
      const persistedClaim = await manager.save(claim);

      const { remainingQuantity: nextRemaining } = this.recomputeDonationState(
        donation,
        lockedClaims,
        now,
      );
      const persistedDonation = await manager.save(donation);
      persistedClaim.donation = persistedDonation;

      const targets = [donation.donorId, claim.ngoId, claim.volunteerId].filter(
        (uid): uid is string => Boolean(uid),
      );
      notifications.push({
        title: 'Claim Cancelled',
        message: `A claim of ${claim.quantity} ${donation.unit} on "${donation.name}" was cancelled (${nextRemaining} ${donation.unit} now available).`,
        type: 'food_claimed',
        targetUserIds: targets.length ? targets : undefined,
      });

      return {
        savedClaim: persistedClaim,
        savedDonation: persistedDonation,
        remainingQuantity: nextRemaining,
        pendingNotifications: notifications,
        requesterRole: requestingUser.role,
      };
    });

    await this.clearDonationCache();
    this.eventsGateway.emitDonationClaimed({
      donationId: savedDonation.id,
      claimId: savedClaim.id,
      claimedBy: savedClaim.ngoId,
      claimedQuantity: savedDonation.claimedQuantity,
      remainingQuantity,
      status: savedDonation.status,
    });
    for (const notification of pendingNotifications) {
      this.eventsGateway.emitNotification(notification);
    }

    return sanitizeClaimResponse(savedClaim, {
      userId,
      role: requesterRole,
    });
  }

  /**
   * Soft-cancels a donation listing before any claim has been picked up or delivered.
   * Allowed for the owning DONOR or an active ADMIN across AVAILABLE, PARTIALLY_CLAIMED,
   * FULLY_CLAIMED, and legacy CLAIMED states. Atomically closes open unpicked claims.
   */
  async cancelDonation(id: string, userId: string) {
    const {
      savedDonation,
      cancelledClaimIds,
      affectedUserIds,
      pendingNotifications,
      requesterRole,
      auditReason,
    } = await this.donationsRepository.manager.transaction(async (manager) => {
      const notifications: PendingNotification[] = [];

      // Lock Order: Donation -> User -> DonationClaim[]
      let donation: Donation | null = null;
      try {
        donation = await manager.findOne(Donation, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
      } catch (error: any) {
        if (error?.code === '22P02') {
          throw new NotFoundException('Donation not found');
        }
        throw error;
      }

      if (!donation) {
        throw new NotFoundException('Donation not found');
      }

      const actingUser = await manager.findOne(User, {
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!actingUser || actingUser.isActive === false) {
        throw new ForbiddenException('Your account is currently inactive.');
      }

      const isOwnerDonor =
        actingUser.role === UserRole.DONOR &&
        donation.donorId === actingUser.id;
      const isActiveAdmin = actingUser.role === UserRole.ADMIN;

      if (!isOwnerDonor && !isActiveAdmin) {
        throw new ForbiddenException(
          'Only the donor who created this donation or an administrator can cancel it',
        );
      }

      if (isOwnerDonor && actingUser.isBlacklisted) {
        throw new ForbiddenException(
          'Your donor account has been blacklisted and cannot cancel listings directly. Contact an administrator for review.',
        );
      }

      const oldStatus = donation.status;
      if (
        oldStatus === DonationStatus.DELIVERED ||
        oldStatus === DonationStatus.EXPIRED ||
        oldStatus === DonationStatus.CANCELLED
      ) {
        throw new BadRequestException(
          `Cannot cancel donation in terminal state ${oldStatus}`,
        );
      }

      const lockedClaims = await this.loadClaimsForDonation(
        manager,
        donation.id,
      );

      const hasPickedUpOrDelivered =
        oldStatus === DonationStatus.PICKED_UP ||
        oldStatus === DonationStatus.PARTIALLY_DELIVERED ||
        lockedClaims.some(
          (c) =>
            c.status === DonationClaimStatus.PICKED_UP ||
            c.status === DonationClaimStatus.DELIVERED,
        );

      if (hasPickedUpOrDelivered) {
        throw new BadRequestException(
          'Cannot cancel donation listing once food has been picked up or delivered',
        );
      }

      const now = new Date();
      const claimsToCancel = lockedClaims.filter(
        (c) => c.status === DonationClaimStatus.CLAIMED,
      );
      const affectedNgos = new Set<string>();
      const affectedVolunteers = new Set<string>();

      for (const claim of claimsToCancel) {
        claim.status = DonationClaimStatus.CANCELLED;
        claim.cancelledAt = now;
        if (claim.ngoId) affectedNgos.add(claim.ngoId);
        if (claim.volunteerId) affectedVolunteers.add(claim.volunteerId);
      }

      if (claimsToCancel.length > 0) {
        await manager.save(claimsToCancel);
      }

      donation.status = DonationStatus.CANCELLED;
      donation.cancelledAt = now;
      this.recomputeDonationState(donation, lockedClaims, now);

      const persistedDonation = await manager.save(donation);
      (persistedDonation as any).claims = lockedClaims;

      if (isActiveAdmin) {
        const logEntity = manager.create(AdminAuditLog, {
          adminId: actingUser.id,
          donationId: persistedDonation.id,
          previousStatus: oldStatus,
          newStatus: DonationStatus.CANCELLED,
          reason: 'Listing cancelled via donation cancellation endpoint',
        });
        await manager.save(logEntity);
      }

      const ngoList = Array.from(affectedNgos);
      if (ngoList.length > 0) {
        notifications.push({
          title: 'Donation Cancelled by Donor',
          message: `Donation "${persistedDonation.name}" was cancelled before pickup. Your claim has been closed.`,
          type: 'food_claimed',
          targetUserIds: ngoList,
        });
      }

      const volunteerList = Array.from(affectedVolunteers);
      if (volunteerList.length > 0) {
        notifications.push({
          title: 'Pickup Cancelled',
          message: `Assigned pickup for "${persistedDonation.name}" was cancelled by the donor before pickup.`,
          type: 'food_claimed',
          targetUserIds: volunteerList,
        });
      }

      const combinedAffected = Array.from(
        new Set([persistedDonation.donorId, ...ngoList, ...volunteerList]),
      );

      return {
        savedDonation: persistedDonation,
        cancelledClaimIds: claimsToCancel.map((c) => c.id),
        affectedUserIds: combinedAffected,
        pendingNotifications: notifications,
        requesterRole: actingUser.role,
        auditReason: isActiveAdmin ? 'admin' : 'donor',
      };
    });

    this.logger.log(
      `DONATION_CANCELLED donationId=${savedDonation.id} by=${auditReason}:${userId} cancelledClaims=${cancelledClaimIds.length}`,
    );

    await this.clearDonationCache();
    this.eventsGateway.emitDonationCancelled?.({
      donationId: savedDonation.id,
      status: savedDonation.status,
      cancelledClaimIds,
      affectedUserIds,
    });
    for (const notification of pendingNotifications) {
      this.eventsGateway.emitNotification(notification);
    }

    return sanitizeDonationResponse(savedDonation, {
      userId,
      role: requesterRole,
    });
  }

  async updateClaimStatus(
    claimId: string,
    status: DonationClaimStatus,
    userId: string,
  ) {
    if (status === DonationClaimStatus.CANCELLED) {
      return this.cancelClaim(claimId, userId);
    }

    const existingRef = await this.getClaimRepo().findOne({
      where: { id: claimId },
      select: ['id', 'donationId'],
    });
    if (!existingRef) {
      throw new NotFoundException('Claim not found');
    }

    const {
      savedClaim,
      savedDonation,
      remainingQuantity,
      pendingNotifications,
      requesterRole,
      karmaAwarded,
      donorKarmaAwarded,
    } = await this.donationsRepository.manager.transaction(async (manager) => {
      const notifications: PendingNotification[] = [];

      // Strict Lock Order: Donation -> Claims -> Users (UUID-sorted)
      const donation = await manager.findOne(Donation, {
        where: { id: existingRef.donationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!donation) {
        throw new NotFoundException('Donation not found');
      }

      const lockedClaims = await this.loadClaimsForDonation(
        manager,
        donation.id,
      );
      const claim = lockedClaims.find((c) => c.id === claimId);
      if (!claim) {
        throw new NotFoundException('Claim not found');
      }

      const userMap = await this.lockUsersInDeterministicOrder(manager, [
        userId,
        claim.ngoId,
        donation.donorId,
      ]);

      const requestingUser = userMap.get(userId);
      if (!requestingUser) {
        throw new NotFoundException('User not found');
      }
      if (requestingUser.isActive === false) {
        throw new ForbiddenException('Your account is currently inactive.');
      }

      if (requestingUser.role !== UserRole.VOLUNTEER) {
        throw new ForbiddenException(
          requestingUser.role === UserRole.ADMIN
            ? 'Administrators must use the audited admin override endpoint to modify donation status'
            : 'Only the assigned volunteer can confirm pickup or delivery',
        );
      }

      if (!claim.volunteerId || claim.volunteerId !== userId) {
        throw new ForbiddenException('You are not assigned to this claim');
      }

      const oldClaimStatus = claim.status;
      const allowedTargets = ALLOWED_CLAIM_TRANSITIONS[oldClaimStatus] ?? [];
      if (!allowedTargets.includes(status)) {
        if (
          oldClaimStatus === DonationClaimStatus.DELIVERED ||
          oldClaimStatus === DonationClaimStatus.CANCELLED ||
          oldClaimStatus === DonationClaimStatus.EXPIRED
        ) {
          throw new BadRequestException(
            `Claim is in terminal state ${oldClaimStatus} and cannot transition to ${status}`,
          );
        }
        throw new BadRequestException(
          `Invalid claim status transition from ${oldClaimStatus} to ${status}`,
        );
      }

      const now = new Date();
      if (donation.status === DonationStatus.CANCELLED) {
        throw new BadRequestException(
          'Cannot update a claim for a cancelled donation',
        );
      }
      if (
        status === DonationClaimStatus.PICKED_UP &&
        (donation.status === DonationStatus.EXPIRED ||
          (donation.expiryTime && new Date(donation.expiryTime) <= now))
      ) {
        throw new BadRequestException(
          'Cannot pick up a claim for an expired donation',
        );
      }

      let awardedVol = 0;
      let awardedDonor = 0;

      if (status === DonationClaimStatus.PICKED_UP) {
        claim.pickedUpAt = now;
        claim.status = DonationClaimStatus.PICKED_UP;
      } else if (status === DonationClaimStatus.DELIVERED) {
        claim.deliveredAt = now;
        claim.status = DonationClaimStatus.DELIVERED;

        const usersToSave: User[] = [];
        const claimedNgo = userMap.get(claim.ngoId);
        if (claimedNgo) {
          claimedNgo.karmaPoints = (claimedNgo.karmaPoints || 0) + 20;
          const ngoBadges = this.checkAndAwardBadges(claimedNgo);
          if (ngoBadges.length > 0) {
            claimedNgo.badges = [
              ...new Set([...(claimedNgo.badges || []), ...ngoBadges]),
            ];
          }
          usersToSave.push(claimedNgo);
        }

        requestingUser.karmaPoints = (requestingUser.karmaPoints || 0) + 50;
        awardedVol = 50;
        const volBadges = this.checkAndAwardBadges(requestingUser);
        if (volBadges.length > 0) {
          requestingUser.badges = [
            ...new Set([...(requestingUser.badges || []), ...volBadges]),
          ];
        }
        if (!usersToSave.includes(requestingUser)) {
          usersToSave.push(requestingUser);
        }

        const donor = userMap.get(donation.donorId);
        if (donor) {
          donor.karmaPoints = (donor.karmaPoints || 0) + 30;
          awardedDonor = 30;
          const donorBadges = this.checkAndAwardBadges(donor);
          if (donorBadges.length > 0) {
            donor.badges = [
              ...new Set([...(donor.badges || []), ...donorBadges]),
            ];
          }
          if (!usersToSave.includes(donor)) {
            usersToSave.push(donor);
          }
        }

        if (usersToSave.length > 0) {
          await manager.save(usersToSave);
        }

        const targets = [
          donation.donorId,
          claim.ngoId,
          claim.volunteerId,
        ].filter((uid): uid is string => Boolean(uid));

        notifications.push({
          title: 'Delivery Confirmed',
          message: `Delivery of ${claim.quantity} ${donation.unit} for "${donation.name}" has been confirmed!`,
          type: 'delivery_confirmed',
          targetUserIds: targets.length ? targets : undefined,
        });
      }

      const persistedClaim = await manager.save(claim);
      const { remainingQuantity: nextRemaining } = this.recomputeDonationState(
        donation,
        lockedClaims,
        now,
      );
      const persistedDonation = await manager.save(donation);
      persistedClaim.donation = persistedDonation;

      return {
        savedClaim: persistedClaim,
        savedDonation: persistedDonation,
        remainingQuantity: nextRemaining,
        pendingNotifications: notifications,
        requesterRole: requestingUser.role,
        karmaAwarded: awardedVol,
        donorKarmaAwarded: awardedDonor,
      };
    });

    await this.clearDonationCache();
    this.eventsGateway.emitDonationClaimed({
      donationId: savedDonation.id,
      claimId: savedClaim.id,
      claimedBy: savedClaim.ngoId,
      claimedQuantity: savedDonation.claimedQuantity,
      remainingQuantity,
      status: savedDonation.status,
    });
    for (const notification of pendingNotifications) {
      this.eventsGateway.emitNotification(notification);
    }

    const sanitized = sanitizeClaimResponse(savedClaim, {
      userId,
      role: requesterRole,
    }) as Record<string, any>;
    return {
      ...sanitized,
      karmaAwarded,
      donorKarmaAwarded,
    };
  }

  // Legacy endpoint adapter for PATCH /donations/:id/status & /deliver
  async updateStatus(id: string, status: DonationStatus, userId: string) {
    const claims = await this.getClaimRepo().find({
      where: { donationId: id },
      order: { claimedAt: 'ASC' },
    });

    if (claims.length === 0) {
      throw new BadRequestException('No active claims exist for this donation');
    }

    // Map legacy donation statuses to individual claim transitions cleanly when unambiguous
    const requester = await this.usersRepository.findOne({
      where: { id: userId },
      select: ['id', 'role'],
    });
    if (!requester) {
      throw new NotFoundException('User not found');
    }
    if (requester.role === UserRole.ADMIN) {
      throw new ForbiddenException(
        'Administrators must use the audited admin override endpoint to modify donation status',
      );
    }

    if (status === DonationStatus.AVAILABLE) {
      const targetClaim =
        requester.role === UserRole.NGO
          ? claims.find(
              (c) =>
                c.ngoId === userId && c.status === DonationClaimStatus.CLAIMED,
            )
          : claims.filter((c) => c.status === DonationClaimStatus.CLAIMED)
                .length === 1
            ? claims.find((c) => c.status === DonationClaimStatus.CLAIMED)
            : undefined;

      if (!targetClaim) {
        if (
          claims.filter((c) => c.status === DonationClaimStatus.CLAIMED)
            .length > 1
        ) {
          throw new BadRequestException(
            'Multiple active claims exist for this donation; cancel individual claims via DELETE /claims/:claimId',
          );
        }
        const blockedClaim = claims.find(
          (c) =>
            c.ngoId === userId ||
            requester.role === UserRole.DONOR ||
            c.volunteerId === userId,
        );
        if (blockedClaim) {
          return this.cancelClaim(blockedClaim.id, userId);
        }
        throw new ForbiddenException(
          'You are not authorized to update this donation status',
        );
      }

      const cancelled = await this.cancelClaim(targetClaim.id, userId);
      return (cancelled as any).donation || cancelled;
    }

    const mappedClaimStatus =
      status === DonationStatus.PICKED_UP
        ? DonationClaimStatus.PICKED_UP
        : status === DonationStatus.DELIVERED
          ? DonationClaimStatus.DELIVERED
          : null;

    if (!mappedClaimStatus) {
      throw new BadRequestException(
        `Invalid donation status transition to ${status}`,
      );
    }

    let matchingClaims = claims.filter(
      (c) =>
        c.status === DonationClaimStatus.CLAIMED ||
        c.status === DonationClaimStatus.PICKED_UP,
    );

    if (requester.role === UserRole.VOLUNTEER) {
      const volClaims = matchingClaims.filter((c) => c.volunteerId === userId);
      if (volClaims.length === 0) {
        const terminalOrAny = claims[0];
        if (!terminalOrAny) {
          throw new ForbiddenException(
            'You are not authorized to update this donation status',
          );
        }
        const res = await this.updateClaimStatus(
          terminalOrAny.id,
          mappedClaimStatus,
          userId,
        );
        return (res as any).donation
          ? {
              ...(res as any).donation,
              karmaAwarded: (res as any).karmaAwarded,
            }
          : res;
      }
      matchingClaims = volClaims;
    }

    if (matchingClaims.length > 1) {
      throw new BadRequestException(
        'Multiple active claims exist; update the specific claim via PATCH /claims/:claimId/status',
      );
    }

    const target = matchingClaims[0] || claims[0];
    const updatedClaim = await this.updateClaimStatus(
      target.id,
      mappedClaimStatus,
      userId,
    );
    const parent = (updatedClaim as any).donation || {};
    return {
      ...parent,
      claimId: (updatedClaim as any).id,
      karmaAwarded: (updatedClaim as any).karmaAwarded || 0,
      donorKarmaAwarded: (updatedClaim as any).donorKarmaAwarded || 0,
    };
  }

  async adminOverrideStatus(
    id: string,
    targetStatus: DonationStatus,
    reason: string,
    adminId: string,
  ) {
    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (!trimmedReason || trimmedReason.length < 5) {
      throw new BadRequestException(
        'An explicit audit reason (minimum 5 characters) is required for admin overrides',
      );
    }

    if (!ADMIN_OVERRIDE_TARGETS.includes(targetStatus)) {
      throw new BadRequestException(
        `Admin override only supports transitioning to: ${ADMIN_OVERRIDE_TARGETS.join(', ')}`,
      );
    }

    const { saved, auditLog, pendingNotifications } =
      await this.donationsRepository.manager.transaction(async (manager) => {
        const donation = await manager.findOne(Donation, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!donation) {
          throw new NotFoundException('Donation not found');
        }

        const adminUser = await manager.findOne(User, {
          where: { id: adminId },
          lock: { mode: 'pessimistic_write' },
        });
        if (
          !adminUser ||
          adminUser.isActive === false ||
          adminUser.role !== UserRole.ADMIN
        ) {
          throw new ForbiddenException(
            'Only active administrators can perform status overrides',
          );
        }

        const oldStatus = donation.status;
        if (
          oldStatus === DonationStatus.DELIVERED ||
          oldStatus === DonationStatus.EXPIRED ||
          oldStatus === DonationStatus.CANCELLED
        ) {
          throw new BadRequestException(
            `Terminal state ${oldStatus} cannot be overridden`,
          );
        }
        if (oldStatus === targetStatus) {
          throw new BadRequestException(
            `Donation is already in ${targetStatus} state`,
          );
        }

        const claims = await this.loadClaimsForDonation(manager, donation.id);
        const now = new Date();
        const affectedUserIds = Array.from(
          new Set(
            [
              donation.donorId,
              donation.claimedById,
              donation.volunteerId,
              ...claims.map((c) => c.ngoId),
              ...claims.map((c) => c.volunteerId),
            ].filter((uid): uid is string => Boolean(uid)),
          ),
        );

        if (targetStatus === DonationStatus.AVAILABLE) {
          const hasPickedUpOrDelivered = claims.some(
            (c) =>
              c.status === DonationClaimStatus.PICKED_UP ||
              c.status === DonationClaimStatus.DELIVERED,
          );
          if (hasPickedUpOrDelivered) {
            throw new BadRequestException(
              'Cannot reset donation to AVAILABLE once a claim has been picked up or delivered',
            );
          }

          for (const claim of claims) {
            if (claim.status === DonationClaimStatus.CLAIMED) {
              claim.status = DonationClaimStatus.CANCELLED;
              claim.cancelledAt = now;
            }
          }
          if (claims.length > 0) {
            await manager.save(claims);
          }
          this.recomputeDonationState(donation, claims, now);
          donation.claimedById = null;
          donation.claimedAt = null;
          donation.estimatedPickupTime = null;
          donation.volunteerId = null;
          donation.pickedUpAt = null;
          donation.status = DonationStatus.AVAILABLE;
        } else if (targetStatus === DonationStatus.EXPIRED) {
          for (const claim of claims) {
            if (claim.status === DonationClaimStatus.CLAIMED) {
              claim.status = DonationClaimStatus.EXPIRED;
              claim.expiredAt = now;
            }
          }
          if (claims.length > 0) {
            await manager.save(claims);
          }
          donation.status = DonationStatus.EXPIRED;
        }

        const persistedDonation = await manager.save(donation);
        persistedDonation.claims = claims;

        const logEntity = manager.create(AdminAuditLog, {
          adminId: adminUser.id,
          donationId: persistedDonation.id,
          previousStatus: oldStatus,
          newStatus: targetStatus,
          reason: trimmedReason,
        });
        const persistedLog = await manager.save(logEntity);

        const notifications = affectedUserIds.length
          ? [
              {
                title: 'Donation Status Updated by Admin',
                message: `Donation "${persistedDonation.name}" was updated to ${targetStatus} by an administrator.`,
                type: 'admin_override',
                targetUserIds: affectedUserIds,
              },
            ]
          : [];

        return {
          saved: persistedDonation,
          auditLog: persistedLog,
          pendingNotifications: notifications,
        };
      });

    this.logger.warn(
      `ADMIN_OVERRIDE donationId=${saved.id} adminId=${adminId} ${auditLog.previousStatus}->${auditLog.newStatus} reason="${trimmedReason}"`,
    );

    await this.clearDonationCache();
    for (const notification of pendingNotifications) {
      this.eventsGateway.emitNotification(notification);
    }

    return {
      donation: sanitizeDonationResponse(saved, {
        userId: adminId,
        role: UserRole.ADMIN,
      }),
      auditLog,
    };
  }

  async getMyClaims(
    ngoId: string,
    query: GetClaimsQueryDto = {},
  ): Promise<PaginatedDonationsResult> {
    const user = await this.usersRepository.findOne({
      where: { id: ngoId },
      select: ['id', 'role', 'isActive'],
    });
    if (!user || user.isActive === false) {
      throw new ForbiddenException('Your account is currently inactive.');
    }
    if (user.role !== UserRole.NGO && user.role !== UserRole.ADMIN) {
      throw new ForbiddenException('Only NGOs can access my-claims');
    }

    const page = Math.max(1, Math.floor(Number(query.page || 1)));
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(Number(query.limit || 20))),
    );

    const statuses = query.status
      ? query.status
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((s) =>
            Object.values(DonationClaimStatus).includes(
              s as DonationClaimStatus,
            ),
          )
      : undefined;

    const where: any = { ngoId };
    if (statuses?.length) {
      where.status = In(statuses);
    }

    const [claims, total] = await this.getClaimRepo().findAndCount({
      where,
      relations: ['donation', 'donation.donor', 'volunteer'],
      order: { claimedAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    const requester: DonationRequesterContext = {
      userId: user.id,
      role: user.role,
    };

    return {
      data: claims.map((c) => sanitizeClaimResponse(c, requester)),
      meta: {
        total,
        page,
        limit,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async getMyDonations(
    donorId: string,
    query: GetDonationsQueryDto = {},
  ): Promise<PaginatedDonationsResult> {
    const user = await this.usersRepository.findOne({
      where: { id: donorId },
      select: ['id', 'role', 'isActive'],
    });
    if (!user || user.isActive === false) {
      throw new ForbiddenException('Your account is currently inactive.');
    }
    if (user.role !== UserRole.DONOR && user.role !== UserRole.ADMIN) {
      throw new ForbiddenException('Only donors can access my-donations');
    }

    const page = Math.max(1, Math.floor(Number(query.page || 1)));
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(Number(query.limit || 20))),
    );

    const [donations, total] = await this.donationsRepository.findAndCount({
      where: { donorId },
      relations: ['claims', 'claims.ngo', 'claims.volunteer'],
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    const requester: DonationRequesterContext = {
      userId: user.id,
      role: user.role,
    };

    return {
      data: donations.map((d) => sanitizeDonationResponse(d, requester)),
      meta: {
        total,
        page,
        limit,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async getDonationClaims(
    donationId: string,
    requester: DonationRequesterContext,
    query: GetClaimsQueryDto = {},
  ): Promise<PaginatedDonationsResult> {
    if (!requester?.userId) {
      throw new ForbiddenException('Authentication required');
    }

    const requestingUser = await this.usersRepository.findOne({
      where: { id: requester.userId },
      select: ['id', 'role', 'isActive'],
    });
    if (!requestingUser || requestingUser.isActive === false) {
      throw new ForbiddenException('Your account is currently inactive.');
    }

    let donation: Donation | null = null;
    try {
      donation = await this.donationsRepository.findOne({
        where: { id: donationId },
      });
    } catch (error: any) {
      if (error?.code === '22P02') {
        throw new NotFoundException('Donation not found');
      }
      throw error;
    }
    if (!donation) {
      throw new NotFoundException('Donation not found');
    }

    const isAdminOrDonor =
      requestingUser.role === UserRole.ADMIN ||
      donation.donorId === requestingUser.id;

    const where: any = { donationId };
    if (!isAdminOrDonor) {
      if (requestingUser.role === UserRole.NGO) {
        where.ngoId = requestingUser.id;
      } else if (requestingUser.role === UserRole.VOLUNTEER) {
        where.volunteerId = requestingUser.id;
      } else {
        throw new ForbiddenException(
          'You are not authorized to inspect claims for this donation',
        );
      }
    }

    if (query.status) {
      const statuses = query.status
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s) =>
          Object.values(DonationClaimStatus).includes(s as DonationClaimStatus),
        );
      if (statuses.length > 0) {
        where.status = In(statuses);
      }
    }

    const page = Math.max(1, Math.floor(Number(query.page || 1)));
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(Number(query.limit || 20))),
    );

    const [claims, total] = await this.getClaimRepo().findAndCount({
      where,
      relations: ['donation', 'ngo', 'volunteer'],
      order: { claimedAt: 'ASC', id: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    if (!isAdminOrDonor && total === 0) {
      throw new ForbiddenException(
        'You do not have any claims associated with this donation',
      );
    }

    const effectiveRequester: DonationRequesterContext = {
      userId: requestingUser.id,
      role: requestingUser.role,
    };

    return {
      data: claims.map((c) => sanitizeClaimResponse(c, effectiveRequester)),
      meta: {
        total,
        page,
        limit,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async getVolunteerDeliveries(userId: string, statusQuery?: string) {
    const user = await this.usersRepository.findOne({
      where: { id: userId },
      select: ['id', 'role', 'isActive'],
    });

    if (!user || user.isActive === false) {
      throw new ForbiddenException('Your account is currently inactive.');
    }

    const parsedStatuses = statusQuery
      ? statusQuery
          .split(',')
          .map((s) => s.trim().toUpperCase())
          .filter((s) =>
            Object.values(DonationClaimStatus).includes(
              s as DonationClaimStatus,
            ),
          )
      : [];

    const activeClaimStatuses = In(
      parsedStatuses.length > 0
        ? (parsedStatuses as DonationClaimStatus[])
        : [DonationClaimStatus.CLAIMED, DonationClaimStatus.PICKED_UP],
    );

    const claimWhere: any =
      user.role === UserRole.VOLUNTEER
        ? { volunteerId: userId, status: activeClaimStatuses }
        : user.role === UserRole.NGO
          ? { ngoId: userId, status: activeClaimStatuses }
          : { volunteerId: userId, status: activeClaimStatuses };

    const claims = await this.getClaimRepo().find({
      where: claimWhere,
      relations: ['donation', 'donation.donor', 'ngo'],
      order: { claimedAt: 'DESC' },
    });

    const filteredClaims =
      user.role === UserRole.DONOR
        ? (
            await this.getClaimRepo().find({
              where: { status: activeClaimStatuses },
              relations: ['donation', 'donation.donor', 'ngo'],
              order: { claimedAt: 'DESC' },
            })
          ).filter((c) => c.donation?.donorId === userId)
        : claims;

    const requester: DonationRequesterContext = {
      userId: user.id,
      role: user.role,
    };

    return filteredClaims.map((claim) =>
      sanitizeClaimResponse(claim, requester),
    );
  }

  async getMonthlyStats(userId: string) {
    try {
      const user = await this.usersRepository.findOne({
        where: { id: userId },
      });
      const role = user?.role || 'DONOR';

      const months: { year: number; month: number; label: string }[] = [];
      for (let i = 5; i >= 0; i--) {
        const d = new Date();
        d.setDate(1);
        d.setMonth(d.getMonth() - i);
        const labels = [
          'Jan',
          'Feb',
          'Mar',
          'Apr',
          'May',
          'Jun',
          'Jul',
          'Aug',
          'Sep',
          'Oct',
          'Nov',
          'Dec',
        ];
        months.push({
          year: d.getFullYear(),
          month: d.getMonth(),
          label: labels[d.getMonth()],
        });
      }

      if (role === UserRole.NGO || role === UserRole.VOLUNTEER) {
        const claims = await this.getClaimRepo().find({
          where:
            role === UserRole.NGO ? { ngoId: userId } : { volunteerId: userId },
          order: { claimedAt: 'ASC' },
        });

        const monthlyData = months.map(({ year, month, label }) => {
          const inMonth = claims.filter((c) => {
            const dt = new Date(c.claimedAt || c.createdAt);
            return dt.getFullYear() === year && dt.getMonth() === month;
          });
          const delivered = inMonth.filter(
            (c) => c.status === DonationClaimStatus.DELIVERED,
          ).length;
          const claimed = inMonth.filter(
            (c) =>
              c.status === DonationClaimStatus.CLAIMED ||
              c.status === DonationClaimStatus.PICKED_UP ||
              c.status === DonationClaimStatus.DELIVERED,
          ).length;
          return {
            label,
            total: inMonth.length,
            delivered,
            claimed,
            meals: delivered * 10,
          };
        });

        return { success: true, data: monthlyData };
      }

      const allDonations = await this.donationsRepository.find({
        where: { donorId: userId },
        order: { createdAt: 'ASC' },
      });

      const monthlyData = months.map(({ year, month, label }) => {
        const inMonth = allDonations.filter((d) => {
          const dt = new Date(d.createdAt);
          return dt.getFullYear() === year && dt.getMonth() === month;
        });
        const delivered = inMonth.filter(
          (d) =>
            d.status === DonationStatus.DELIVERED ||
            d.status === DonationStatus.PARTIALLY_DELIVERED,
        ).length;
        const claimed = inMonth.filter(
          (d) =>
            d.status !== DonationStatus.AVAILABLE &&
            d.status !== DonationStatus.EXPIRED &&
            d.status !== DonationStatus.CANCELLED,
        ).length;
        return {
          label,
          total: inMonth.length,
          delivered,
          claimed,
          meals: delivered * 10,
        };
      });

      return { success: true, data: monthlyData };
    } catch {
      return { success: true, data: [] };
    }
  }

  async getCommunityStats() {
    try {
      const total = await this.donationsRepository.count();
      const delivered = await this.getClaimRepo().count({
        where: { status: DonationClaimStatus.DELIVERED },
      });
      const active = await this.donationsRepository.count({
        where: {
          status: In([
            DonationStatus.AVAILABLE,
            DonationStatus.PARTIALLY_CLAIMED,
            DonationStatus.PARTIALLY_DELIVERED,
          ]),
        },
      });
      const totalDonors = await this.usersRepository.count({
        where: { role: 'DONOR' as any },
      });
      const totalNGOs = await this.usersRepository.count({
        where: { role: 'NGO' as any },
      });
      const totalVolunteers = await this.usersRepository.count({
        where: { role: 'VOLUNTEER' as any },
      });

      return {
        success: true,
        data: {
          totalDonations: total,
          deliveredDonations: delivered,
          activeDonations: active,
          mealsProvided: delivered * 10,
          kgRescued: delivered * 5,
          co2Saved: Math.floor(delivered * 5 * 2.5),
          totalDonors,
          totalNGOs,
          totalVolunteers,
        },
      };
    } catch {
      return {
        success: true,
        data: {
          totalDonations: 0,
          deliveredDonations: 0,
          activeDonations: 0,
          mealsProvided: 0,
          kgRescued: 0,
          co2Saved: 0,
          totalDonors: 0,
          totalNGOs: 0,
          totalVolunteers: 0,
        },
      };
    }
  }

  async getLeaderboard(scope: string = 'all', role?: string) {
    try {
      const roleFilter =
        role && ['DONOR', 'NGO', 'VOLUNTEER'].includes(role.toUpperCase())
          ? (role.toUpperCase() as UserRole)
          : undefined;

      if (scope === 'all') {
        const where: any = { isActive: true };
        if (roleFilter) where.role = roleFilter;

        const users = await this.usersRepository.find({
          where,
          order: { karmaPoints: 'DESC' },
          take: 20,
          select: ['id', 'name', 'organizationName', 'role', 'karmaPoints'],
        });

        return {
          success: true,
          data: users
            .filter((u) => u.role !== UserRole.ADMIN)
            .map((u) => ({
              id: u.id,
              name: u.organizationName || u.name,
              role:
                u.role === UserRole.DONOR
                  ? 'Donor'
                  : u.role === UserRole.NGO
                    ? 'NGO'
                    : 'Volunteer',
              score: u.karmaPoints,
            })),
        };
      }

      const now = new Date();
      const since = new Date();
      if (scope === 'weekly') {
        since.setDate(now.getDate() - 7);
      } else {
        since.setDate(now.getDate() - 30);
      }

      const donorScores = await this.donationsRepository
        .createQueryBuilder('d')
        .select('d.donorId', 'userId')
        .addSelect('COUNT(*)', 'score')
        .where('d.status IN (:...statuses)', {
          statuses: [
            DonationStatus.DELIVERED,
            DonationStatus.PARTIALLY_DELIVERED,
          ],
        })
        .andWhere('d.createdAt >= :since', { since })
        .groupBy('d.donorId')
        .orderBy('score', 'DESC')
        .limit(20)
        .getRawMany();

      const ngoScores = await this.getClaimRepo()
        .createQueryBuilder('c')
        .select('c.ngoId', 'userId')
        .addSelect('COUNT(*)', 'score')
        .where('c.status IN (:...statuses)', {
          statuses: [
            DonationClaimStatus.DELIVERED,
            DonationClaimStatus.PICKED_UP,
            DonationClaimStatus.CLAIMED,
          ],
        })
        .andWhere('c.claimedAt >= :since', { since })
        .groupBy('c.ngoId')
        .orderBy('score', 'DESC')
        .limit(20)
        .getRawMany();

      const volunteerScores = await this.getClaimRepo()
        .createQueryBuilder('c')
        .select('c.volunteerId', 'userId')
        .addSelect('COUNT(*)', 'score')
        .where('c.status = :status', {
          status: DonationClaimStatus.DELIVERED,
        })
        .andWhere('c.volunteerId IS NOT NULL')
        .andWhere('c.deliveredAt >= :since', { since })
        .groupBy('c.volunteerId')
        .orderBy('score', 'DESC')
        .limit(20)
        .getRawMany();

      const scoreMap = new Map<string, number>();
      for (const row of [...donorScores, ...ngoScores, ...volunteerScores]) {
        if (row.userId) {
          scoreMap.set(
            row.userId,
            (scoreMap.get(row.userId) || 0) + Number(row.score),
          );
        }
      }

      const userIds = [...scoreMap.keys()];
      if (userIds.length === 0) return { success: true, data: [] };

      const users = await this.usersRepository.find({
        where: { id: In(userIds) },
        select: ['id', 'name', 'organizationName', 'role'],
      });

      const userMap = new Map(users.map((u) => [u.id, u]));

      let results = userIds
        .map((uid) => {
          const u = userMap.get(uid);
          if (!u || u.role === UserRole.ADMIN) return null;
          return {
            id: u.id,
            name: u.organizationName || u.name,
            role:
              u.role === UserRole.DONOR
                ? 'Donor'
                : u.role === UserRole.NGO
                  ? 'NGO'
                  : 'Volunteer',
            score: scoreMap.get(uid) || 0,
          };
        })
        .filter(Boolean)
        .sort((a: any, b: any) => b.score - a.score);

      if (roleFilter) {
        const roleLabel =
          roleFilter === UserRole.DONOR
            ? 'Donor'
            : roleFilter === UserRole.NGO
              ? 'NGO'
              : 'Volunteer';
        results = results.filter((r: any) => r.role === roleLabel);
      }

      return { success: true, data: results };
    } catch (error) {
      this.logger.error('Leaderboard query failed', error);
      return { success: true, data: [] };
    }
  }

  private checkAndAwardBadges(user: User): string[] {
    const newBadges: string[] = [];
    const currentBadges = user.badges || [];

    const badgeRules = [
      { threshold: 10, badge: 'Newcomer', emoji: '🌱' },
      { threshold: 50, badge: 'Local Hero', emoji: '🦸' },
      { threshold: 150, badge: 'Champion', emoji: '🏆' },
      { threshold: 300, badge: 'Legend', emoji: '⭐' },
      { threshold: 500, badge: 'Superhero', emoji: '💫' },
    ];

    for (const rule of badgeRules) {
      const badgeName = `${rule.emoji} ${rule.badge}`;

      if (
        user.karmaPoints >= rule.threshold &&
        !currentBadges.includes(badgeName)
      ) {
        newBadges.push(badgeName);
      }
    }

    return newBadges;
  }
}
