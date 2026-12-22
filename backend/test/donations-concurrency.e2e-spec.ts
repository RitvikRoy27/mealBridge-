import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { DataSource, In, Repository } from 'typeorm';
import { DonationsService } from '../src/donations/donations.service';
import {
  Donation,
  DonationStatus,
} from '../src/donations/entities/donation.entity';
import {
  DonationClaim,
  DonationClaimStatus,
} from '../src/donations/entities/donation-claim.entity';
import { User, UserRole } from '../src/auth/entities/user.entity';
import { AdminAuditLog } from '../src/admin/entities/admin-audit-log.entity';
import {
  BlacklistActionType,
  DonorBlacklistAudit,
} from '../src/admin/entities/donor-blacklist-audit.entity';
import { SupportTicket } from '../src/admin/entities/support-ticket.entity';
import { FlaggedDonation } from '../src/admin/entities/flagged-donation.entity';
import { AdminController } from '../src/admin/admin.controller';
import { EmailService } from '../src/common/email.service';
import { EventsGateway } from '../src/events/events.gateway';
import { RedisService } from '../src/common/redis.service';

function loadEnvIfPresent(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../.env'),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const idx = line.indexOf('=');
      if (idx <= 0) continue;
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
    break;
  }
}

loadEnvIfPresent();

describe('Donations PostgreSQL Concurrency & Integrity (e2e)', () => {
  let moduleRef: TestingModule;
  let dataSource: DataSource;
  let donationsService: DonationsService;
  let adminController: AdminController;
  let donationRepo: Repository<Donation>;
  let claimRepo: Repository<DonationClaim>;
  let userRepo: Repository<User>;
  let auditLogRepo: Repository<AdminAuditLog>;
  let blacklistAuditRepo: Repository<DonorBlacklistAudit>;

  const createdUserIds: string[] = [];
  const createdDonationIds: string[] = [];

  const mockEventsGateway = {
    emitDonationCreated: jest.fn(),
    emitDonationClaimed: jest.fn(),
    emitDonationCancelled: jest.fn(),
    emitVolunteerAssigned: jest.fn(),
    emitNotification: jest.fn(),
    emitNearExpiryAlert: jest.fn(),
  };

  const mockCacheManager = {
    get: jest.fn(),
    set: jest.fn(),
    clear: jest.fn().mockResolvedValue(undefined),
    reset: jest.fn().mockResolvedValue(undefined),
  };

  const mockRedisService = {
    getJson: jest.fn().mockResolvedValue(null),
    setJson: jest.fn().mockResolvedValue(undefined),
    getNamespaceVersion: jest.fn().mockResolvedValue('1'),
    bumpNamespaceVersion: jest.fn().mockResolvedValue(undefined),
    deleteKeysByPattern: jest.fn().mockResolvedValue(undefined),
    deleteKey: jest.fn().mockResolvedValue(undefined),
  };

  const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  async function createTestUser(overrides: Partial<User>): Promise<User> {
    const entity = userRepo.create({
      email: `pg-test-${uniqueSuffix}-${Math.random().toString(36).slice(2, 7)}@mealbridge.test`,
      password: 'hashed-test-password',
      name: 'PG Test User',
      role: UserRole.NGO,
      isVerified: true,
      isActive: true,
      isAvailable: false,
      karmaPoints: 0,
      badges: [],
      ...overrides,
    });
    const saved = await userRepo.save(entity);
    createdUserIds.push(saved.id);
    return saved;
  }

  async function createTestDonation(
    donor: User,
    overrides: Partial<Donation> = {},
  ): Promise<Donation> {
    const prepTime = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const expiryTime = new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString();
    const created = await donationsService.create(
      {
        name: `PG Test Meal ${Math.random().toString(36).slice(2, 6)}`,
        donorId: donor.id,
        donorName: donor.organizationName || donor.name,
        foodType: 'cooked',
        quantity: 10,
        unit: 'kg',
        preparationTime: prepTime,
        expiryTime,
        latitude: 48.8566,
        longitude: 2.3522,
        address: '100 Test Cuisine Rd',
        ...overrides,
      } as any,
      donor.id,
    );
    createdDonationIds.push(created.id);
    return created;
  }

  beforeAll(async () => {
    const dbSslEnabled = (process.env.DB_SSL || 'false') === 'true';

    moduleRef = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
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
            AdminAuditLog,
            DonorBlacklistAudit,
            SupportTicket,
            FlaggedDonation,
          ],
          synchronize: false,
          ssl: dbSslEnabled ? { rejectUnauthorized: false } : false,
        }),
        TypeOrmModule.forFeature([
          Donation,
          DonationClaim,
          User,
          AdminAuditLog,
          DonorBlacklistAudit,
          SupportTicket,
          FlaggedDonation,
        ]),
      ],
      controllers: [AdminController],
      providers: [
        DonationsService,
        { provide: CACHE_MANAGER, useValue: mockCacheManager },
        { provide: EventsGateway, useValue: mockEventsGateway },
        { provide: RedisService, useValue: mockRedisService },
        {
          provide: EmailService,
          useValue: {
            sendNgoVerificationEmail: jest.fn(),
            sendSupportTicketAck: jest.fn(),
            sendTicketResolutionEmail: jest.fn(),
          },
        },
      ],
    }).compile();

    dataSource = moduleRef.get(DataSource);
    donationsService = moduleRef.get(DonationsService);
    adminController = moduleRef.get(AdminController);
    donationRepo = dataSource.getRepository(Donation);
    claimRepo = dataSource.getRepository(DonationClaim);
    userRepo = dataSource.getRepository(User);
    auditLogRepo = dataSource.getRepository(AdminAuditLog);
    blacklistAuditRepo = dataSource.getRepository(DonorBlacklistAudit);
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => {
    try {
      if (createdDonationIds.length > 0) {
        await auditLogRepo.delete({ donationId: In(createdDonationIds) });
        await donationRepo.delete(createdDonationIds);
      }
      if (createdUserIds.length > 0) {
        await blacklistAuditRepo.delete({ donorId: In(createdUserIds) });
        await userRepo.delete(createdUserIds);
      }
    } finally {
      await moduleRef?.close();
    }
  });

  it('allows only one NGO to win when two NGOs concurrently claim the same donation', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Race Donor',
      organizationName: 'Race Kitchen',
    });
    const ngoA = await createTestUser({
      role: UserRole.NGO,
      name: 'NGO Alpha',
      organizationName: 'NGO Alpha Trust',
    });
    const ngoB = await createTestUser({
      role: UserRole.NGO,
      name: 'NGO Beta',
      organizationName: 'NGO Beta Trust',
    });
    const volunteer = await createTestUser({
      role: UserRole.VOLUNTEER,
      name: 'Race Volunteer',
      isAvailable: true,
      latitude: 48.8566,
      longitude: 2.3522,
    });

    const donation = await createTestDonation(donor, { quantity: 12.5 });
    jest.clearAllMocks();

    const estA = '2026-12-20T18:00:00.000Z';
    const estB = '2026-12-20T19:00:00.000Z';

    const results = await Promise.allSettled([
      donationsService.claim(
        donation.id,
        { estimatedPickupTime: estA },
        ngoA.id,
      ),
      donationsService.claim(
        donation.id,
        { estimatedPickupTime: estB },
        ngoB.id,
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictException);

    const persistedDonation = await donationRepo.findOneByOrFail({
      id: donation.id,
    });

    expect(persistedDonation.status).toBe(DonationStatus.FULLY_CLAIMED);
    expect(persistedDonation.claimedQuantity).toBe(12.5);
    expect([ngoA.id, ngoB.id]).toContain(persistedDonation.claimedById);
    expect(persistedDonation.claimedAt).toBeInstanceOf(Date);
    expect(persistedDonation.volunteerId).toBe(volunteer.id);

    const claims = await claimRepo.find({ where: { donationId: donation.id } });
    expect(claims).toHaveLength(1);
    expect(claims[0].status).toBe(DonationClaimStatus.CLAIMED);

    if (persistedDonation.claimedById === ngoA.id) {
      expect(persistedDonation.estimatedPickupTime).toEqual(new Date(estA));
    } else {
      expect(persistedDonation.estimatedPickupTime).toEqual(new Date(estB));
    }

    // Events emitted exactly once for the winning transaction
    expect(mockEventsGateway.emitDonationClaimed).toHaveBeenCalledTimes(1);
    expect(mockEventsGateway.emitVolunteerAssigned).toHaveBeenCalledTimes(1);

    // Prevent volunteer from polluting later geo checks
    await userRepo.update(volunteer.id, { isAvailable: false });
  });

  it('allows an NGO to concurrently claim multiple distinct donations without artificial intake capacity limits', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Multi Claim Donor',
    });
    const ngo = await createTestUser({
      role: UserRole.NGO,
      name: 'Unbounded NGO',
    });

    const d1 = await createTestDonation(donor, { quantity: 600 });
    const d2 = await createTestDonation(donor, { quantity: 600 });
    jest.clearAllMocks();

    const results = await Promise.allSettled([
      donationsService.claim(d1.id, {}, ngo.id),
      donationsService.claim(d2.id, {}, ngo.id),
    ]);

    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);

    const persistedD1 = await donationRepo.findOneByOrFail({ id: d1.id });
    const persistedD2 = await donationRepo.findOneByOrFail({ id: d2.id });
    expect(persistedD1.status).toBe(DonationStatus.FULLY_CLAIMED);
    expect(persistedD2.status).toBe(DonationStatus.FULLY_CLAIMED);
    expect(persistedD1.claimedById).toBe(ngo.id);
    expect(persistedD2.claimedById).toBe(ngo.id);
  });

  it('preserves exact decimal quantity hydration across create, claim, and deliver', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Decimal Donor',
    });
    const ngo = await createTestUser({
      role: UserRole.NGO,
      name: 'Decimal NGO',
    });
    const volunteer = await createTestUser({
      role: UserRole.VOLUNTEER,
      name: 'Decimal Volunteer',
      isAvailable: true,
      latitude: 48.8566,
      longitude: 2.3522,
    });

    const donation = await createTestDonation(donor, {
      quantity: 12.75,
      unit: 'kg',
      latitude: 48.8566,
      longitude: 2.3522,
    });

    const fetched = await donationRepo.findOneByOrFail({ id: donation.id });
    expect(typeof fetched.quantity).toBe('number');
    expect(fetched.quantity).toBe(12.75);

    const claimed = await donationsService.claim(donation.id, {}, ngo.id);
    expect(claimed.status).toBe(DonationStatus.FULLY_CLAIMED);
    expect(claimed.volunteerId).toBe(volunteer.id);

    await donationsService.updateStatus(
      donation.id,
      DonationStatus.PICKED_UP,
      volunteer.id,
    );
    const delivered = await donationsService.updateStatus(
      donation.id,
      DonationStatus.DELIVERED,
      volunteer.id,
    );
    expect(delivered.status).toBe(DonationStatus.DELIVERED);
    expect(delivered.deliveredQuantity).toBe(12.75);

    await userRepo.update(volunteer.id, { isAvailable: false });
  });

  it('enforces state machine, strict role permissions, admin audit override, and response privacy in PostgreSQL', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Auth Donor',
      password: 'hashed-super-secret-password',
      phone: '+1-555-0100',
    });
    const ngo = await createTestUser({
      role: UserRole.NGO,
      name: 'Auth NGO',
    });
    const unassignedNgo = await createTestUser({
      role: UserRole.NGO,
      name: 'Other NGO',
    });
    const volunteer = await createTestUser({
      role: UserRole.VOLUNTEER,
      name: 'Assigned Auth Volunteer',
      isAvailable: true,
      latitude: 48.8566,
      longitude: 2.3522,
    });
    const otherVolunteer = await createTestUser({
      role: UserRole.VOLUNTEER,
      name: 'Other Volunteer',
      isAvailable: false,
    });
    const admin = await createTestUser({
      role: UserRole.ADMIN,
      name: 'Override Admin',
    });

    const donation = await createTestDonation(donor, {
      quantity: 15,
      latitude: 48.8566,
      longitude: 2.3522,
    });
    await donationsService.claim(donation.id, {}, ngo.id);
    await userRepo.update(volunteer.id, { isAvailable: false });

    // Privacy: getVolunteerDeliveries and findOneById never expose donor password
    const deliveries = await donationsService.getVolunteerDeliveries(
      volunteer.id,
    );
    const mine = deliveries.find((d) => d.donationId === donation.id);
    expect(mine).toBeDefined();
    expect((mine!.donation.donor as any)?.password).toBeUndefined();
    expect((mine!.donation.donor as any)?.email).toBeUndefined();

    // Unrelated user cannot view non-AVAILABLE donation detail
    await expect(
      donationsService.findOneById(donation.id, {
        userId: unassignedNgo.id,
        role: UserRole.NGO,
      }),
    ).rejects.toThrow(ForbiddenException);

    // Donor & NGO cannot mark PICKED_UP or DELIVERED
    await expect(
      donationsService.updateStatus(
        donation.id,
        DonationStatus.DELIVERED,
        donor.id,
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      donationsService.updateStatus(
        donation.id,
        DonationStatus.PICKED_UP,
        ngo.id,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Unassigned volunteer cannot pick up
    await expect(
      donationsService.updateStatus(
        donation.id,
        DonationStatus.PICKED_UP,
        otherVolunteer.id,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Assigned volunteer cannot skip PICKED_UP to DELIVERED
    await expect(
      donationsService.updateStatus(
        donation.id,
        DonationStatus.DELIVERED,
        volunteer.id,
      ),
    ).rejects.toThrow(BadRequestException);

    // Admin cannot bypass regular updateStatus
    await expect(
      donationsService.updateStatus(
        donation.id,
        DonationStatus.AVAILABLE,
        admin.id,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Explicit Admin Override releases CLAIMED -> AVAILABLE and records AdminAuditLog
    const overrideRes = await donationsService.adminOverrideStatus(
      donation.id,
      DonationStatus.AVAILABLE,
      'Donor requested emergency release',
      admin.id,
    );
    expect(overrideRes.donation.status).toBe(DonationStatus.AVAILABLE);
    expect(overrideRes.donation.claimedById).toBeNull();
    expect(overrideRes.donation.volunteerId).toBeNull();

    const savedAudit = await auditLogRepo.findOneBy({
      donationId: donation.id,
    });
    expect(savedAudit).toBeDefined();
    expect(savedAudit!.adminId).toBe(admin.id);
    expect(savedAudit!.previousStatus).toBe(DonationStatus.FULLY_CLAIMED);
    expect(savedAudit!.newStatus).toBe(DonationStatus.AVAILABLE);
  });

  it('scopes Admin findOneById strictly per donation, handles missing/invalid IDs, and lets unavailable volunteers finish assigned missions while excluding them from new ones', async () => {
    const donorA = await createTestUser({
      role: UserRole.DONOR,
      name: 'Donor A Unique',
      email: `donor-a-${uniqueSuffix}@mealbridge.test`,
      password: 'secret-password-a',
    });
    const donorB = await createTestUser({
      role: UserRole.DONOR,
      name: 'Donor B Unique',
      email: `donor-b-${uniqueSuffix}@mealbridge.test`,
      password: 'secret-password-b',
    });
    const ngoA = await createTestUser({
      role: UserRole.NGO,
      name: 'NGO A Manager',
      organizationName: 'Relief Org A',
    });
    const ngoB = await createTestUser({
      role: UserRole.NGO,
      name: 'NGO B Manager',
      organizationName: 'Relief Org B',
    });
    const volA = await createTestUser({
      role: UserRole.VOLUNTEER,
      name: 'Assigned Volunteer A',
      isAvailable: true,
      latitude: 48.8566,
      longitude: 2.3522,
    });
    const admin = await createTestUser({
      role: UserRole.ADMIN,
      name: 'View Scope Admin',
    });

    const donA = await createTestDonation(donorA, {
      name: 'Donation Alpha',
      quantity: 10,
      latitude: 48.8566,
      longitude: 2.3522,
    });
    const donB = await createTestDonation(donorB, {
      name: 'Donation Beta',
      quantity: 8,
      latitude: 48.8566,
      longitude: 2.3522,
    });

    await donationsService.claim(donA.id, {}, ngoA.id);

    // Mark volA unavailable before donB is claimed
    await userRepo.update(volA.id, { isAvailable: false });
    const claimedB = await donationsService.claim(donB.id, {}, ngoB.id);
    // Excluded from new assignment (unless another dev volunteer was active; certainly not volA)
    expect(claimedB.volunteerId).not.toBe(volA.id);

    // Admin inspects donA: only Donor A, NGO A, Volunteer A; zero passwords
    const detailA: any = await donationsService.findOneById(donA.id, {
      userId: admin.id,
      role: UserRole.ADMIN,
    });
    expect(detailA.donor.name).toBe('Donor A Unique');
    expect(detailA.claimedBy.organizationName).toBe('Relief Org A');
    expect(detailA.volunteer.name).toBe('Assigned Volunteer A');
    expect(detailA.donor.password).toBeUndefined();
    expect(detailA.claimedBy.password).toBeUndefined();
    expect(detailA.volunteer.password).toBeUndefined();

    // Admin inspects donB: zero leakage from A, and volunteer is not volA
    const detailB: any = await donationsService.findOneById(donB.id, {
      userId: admin.id,
      role: UserRole.ADMIN,
    });
    expect(detailB.donor.name).toBe('Donor B Unique');
    expect(detailB.claimedBy.organizationName).toBe('Relief Org B');
    expect(detailB.volunteer?.id).not.toBe(volA.id);

    // Invalid / missing donation IDs throw NotFoundException
    await expect(
      donationsService.findOneById('not-a-valid-uuid', {
        userId: admin.id,
        role: UserRole.ADMIN,
      }),
    ).rejects.toThrow(/Donation not found/);
    await expect(
      donationsService.findOneById('00000000-0000-4000-8000-000000000000', {
        userId: admin.id,
        role: UserRole.ADMIN,
      }),
    ).rejects.toThrow(/Donation not found/);

    // Unavailable volA can STILL see and complete already-assigned donA mission
    const volDeliveries = await donationsService.getVolunteerDeliveries(
      volA.id,
    );
    expect(volDeliveries.some((d) => d.donationId === donA.id)).toBe(true);

    const pickedUp = await donationsService.updateStatus(
      donA.id,
      DonationStatus.PICKED_UP,
      volA.id,
    );
    expect(pickedUp.pickedUpQuantity).toBe(10);

    const delivered = await donationsService.updateStatus(
      donA.id,
      DonationStatus.DELIVERED,
      volA.id,
    );
    expect(delivered.status).toBe(DonationStatus.DELIVERED);
  });

  it('persists volunteerId, claimedAt, estimatedPickupTime and exposes via getVolunteerDeliveries', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Assign Donor',
    });
    const ngo = await createTestUser({
      role: UserRole.NGO,
      name: 'Assign NGO',
    });
    const volunteer = await createTestUser({
      role: UserRole.VOLUNTEER,
      name: 'Assigned Courier',
      isAvailable: true,
      latitude: 48.8566,
      longitude: 2.3522,
    });

    const donation = await createTestDonation(donor, {
      quantity: 8.5,
      latitude: 48.8566,
      longitude: 2.3522,
    });
    const estimatedPickup = '2026-12-20T20:30:00.000Z';

    const claimed = await donationsService.claim(
      donation.id,
      { estimatedPickupTime: estimatedPickup },
      ngo.id,
    );

    expect(claimed.volunteerId).toBe(volunteer.id);
    expect(claimed.claimedAt).toBeInstanceOf(Date);
    expect(claimed.estimatedPickupTime).toEqual(new Date(estimatedPickup));

    const deliveries = await donationsService.getVolunteerDeliveries(
      volunteer.id,
    );
    expect(deliveries.some((d) => d.donationId === donation.id)).toBe(true);

    await userRepo.update(volunteer.id, { isAvailable: false });
  });

  it('rolls back PostgreSQL state and emits zero events when a transaction fails mid-flight', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Rollback Donor',
    });
    const ngo = await createTestUser({
      role: UserRole.NGO,
      name: 'Rollback NGO',
    });

    const donation = await createTestDonation(donor, { quantity: 10 });
    jest.clearAllMocks();

    // Force an error on the second entity save inside claim's real Postgres transaction
    const realTransaction = dataSource.manager.transaction.bind(
      dataSource.manager,
    );
    const txSpy = jest
      .spyOn(dataSource.manager, 'transaction')
      .mockImplementationOnce(async (cb: any) => {
        return realTransaction(async (manager) => {
          const origSave = manager.save.bind(manager);
          let saveCount = 0;
          jest
            .spyOn(manager, 'save')
            .mockImplementation(async (entity: any) => {
              saveCount += 1;
              if (saveCount === 2) {
                throw new Error('Simulated commit-phase failure');
              }
              return origSave(entity);
            });
          return cb(manager);
        });
      });

    await expect(
      donationsService.claim(
        donation.id,
        { estimatedPickupTime: '2026-12-20T21:00:00.000Z' },
        ngo.id,
      ),
    ).rejects.toThrow('Simulated commit-phase failure');

    txSpy.mockRestore();

    // Verify complete PostgreSQL rollback
    const rolledBackDonation = await donationRepo.findOneByOrFail({
      id: donation.id,
    });
    expect(rolledBackDonation.status).toBe(DonationStatus.AVAILABLE);
    expect(rolledBackDonation.claimedById).toBeNull();
    expect(rolledBackDonation.claimedAt).toBeNull();
    expect(rolledBackDonation.volunteerId).toBeNull();

    // Verify zero post-commit events or cache clears fired
    expect(mockEventsGateway.emitVolunteerAssigned).not.toHaveBeenCalled();
    expect(mockEventsGateway.emitDonationClaimed).not.toHaveBeenCalled();
    expect(mockEventsGateway.emitNotification).not.toHaveBeenCalled();
    expect(mockCacheManager.clear).not.toHaveBeenCalled();
    expect(mockRedisService.bumpNamespaceVersion).not.toHaveBeenCalled();
  });

  it('filters donations accurately by radiusMeters, handles boundaries and missing coordinates, paginates stably, and confirms Phase 3 DB indexes', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Geo & Page Donor',
    });

    const centerLat = 35.6762;
    const centerLon = 139.6503;

    // 1. Inside radius (~0m)
    const dCenter = await createTestDonation(donor, {
      name: `Geo-Center-${uniqueSuffix}`,
      foodType: 'bakery',
      latitude: centerLat,
      longitude: centerLon,
    });
    // 2. Inside/near boundary (~950m north: 0.00855 deg lat ≈ 950m)
    const dNear = await createTestDonation(donor, {
      name: `Geo-Near-${uniqueSuffix}`,
      foodType: 'bakery',
      latitude: centerLat + 0.00855,
      longitude: centerLon,
    });
    // 3. Outside 1000m radius (~1200m north: 0.0108 deg lat ≈ 1200m)
    const dOutside = await createTestDonation(donor, {
      name: `Geo-Outside-${uniqueSuffix}`,
      foodType: 'bakery',
      latitude: centerLat + 0.0108,
      longitude: centerLon,
    });
    // 4. Null coordinates (valid listing, excluded from radius discovery)
    const dNullCoords = await donationsService.create(
      {
        name: `NoCoords-${uniqueSuffix}`,
        donorId: donor.id,
        donorName: donor.name,
        foodType: 'bakery',
        quantity: 4,
        unit: 'kg',
        preparationTime: new Date(Date.now() - 600_000).toISOString(),
        expiryTime: new Date(Date.now() + 4 * 3600_000).toISOString(),
      } as any,
      donor.id,
    );
    createdDonationIds.push(dNullCoords.id);

    // Radius search 1000m -> includes dCenter and dNear only, sorted closest first
    const geoRes = await donationsService.findAll({
      latitude: centerLat,
      longitude: centerLon,
      radiusMeters: 1000,
      foodType: 'bakery',
      page: 1,
      limit: 10,
    });
    const geoIds = geoRes.data.map((d) => d.id);
    expect(geoIds).toContain(dCenter.id);
    expect(geoIds).toContain(dNear.id);
    expect(geoIds).not.toContain(dOutside.id);
    expect(geoIds).not.toContain(dNullCoords.id);
    expect(geoIds.indexOf(dCenter.id)).toBeLessThan(geoIds.indexOf(dNear.id));

    // Normal non-location listing includes NULL coordinate donations and paginates stably
    const page1 = await donationsService.findAll({
      foodType: 'bakery',
      status: 'AVAILABLE',
      page: 1,
      limit: 2,
    });
    const page2 = await donationsService.findAll({
      foodType: 'bakery',
      status: 'AVAILABLE',
      page: 2,
      limit: 2,
    });
    expect(page1.data).toHaveLength(2);
    expect(page1.meta.page).toBe(1);
    expect(page1.meta.limit).toBe(2);
    expect(page1.meta.total).toBeGreaterThanOrEqual(4);
    expect(page1.meta.totalPages).toBe(Math.ceil(page1.meta.total / 2));

    const p1Ids = new Set(page1.data.map((d) => d.id));
    for (const item of page2.data) {
      expect(p1Ids.has(item.id)).toBe(false);
    }

    // Limit capped at 100 & null-coord listing can still find dNullCoords
    const allBakery = await donationsService.findAll({
      foodType: 'bakery',
      status: 'AVAILABLE',
      limit: 500,
    });
    expect(allBakery.meta.limit).toBe(100);
    expect(allBakery.data.some((d) => d.id === dNullCoords.id)).toBe(true);

    // Invalid partial location params rejected
    await expect(
      donationsService.findAll({ latitude: centerLat }),
    ).rejects.toThrow(BadRequestException);

    // Verify Phase 3 PostgreSQL indexes exist
    const indexes: Array<{ indexname: string }> = await dataSource.query(
      `SELECT indexname FROM pg_indexes WHERE tablename IN ('donation', 'user')`,
    );
    const indexNames = new Set(indexes.map((r) => r.indexname));
    expect(indexNames.has('IDX_donation_status_expiry')).toBe(true);
    expect(indexNames.has('IDX_donation_created_at_id')).toBe(true);
    expect(indexNames.has('IDX_donation_donor_id')).toBe(true);
    expect(indexNames.has('IDX_donation_claimed_by_id')).toBe(true);
    expect(indexNames.has('IDX_donation_volunteer_id')).toBe(true);
    expect(indexNames.has('IDX_donation_lat_lng')).toBe(true);
    expect(indexNames.has('IDX_user_role_active_verified_avail')).toBe(true);
  });

  it('expires AVAILABLE and CLAIMED donations concurrently without touching DELIVERED or emitting duplicate notifications, and stays safe on rollback', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Expiry Donor',
    });
    const ngo = await createTestUser({
      role: UserRole.NGO,
      name: 'Expiry NGO',
    });
    const vol = await createTestUser({
      role: UserRole.VOLUNTEER,
      name: 'Expiry Vol',
      isAvailable: false,
    });

    const pastTime = new Date(Date.now() - 600_000);
    const availExpired = await donationRepo.save(
      donationRepo.create({
        name: `Exp-Avail-${uniqueSuffix}`,
        donorName: donor.name,
        foodType: 'cooked',
        quantity: 5,
        unit: 'kg',
        preparationTime: new Date(Date.now() - 3600_000).toISOString(),
        expiryTime: pastTime,
        status: DonationStatus.AVAILABLE,
        donorId: donor.id,
      }),
    );
    const claimedExpired = await donationRepo.save(
      donationRepo.create({
        name: `Exp-Claimed-${uniqueSuffix}`,
        donorName: donor.name,
        foodType: 'cooked',
        quantity: 7,
        unit: 'kg',
        preparationTime: new Date(Date.now() - 3600_000).toISOString(),
        expiryTime: pastTime,
        status: DonationStatus.CLAIMED,
        donorId: donor.id,
        claimedById: ngo.id,
        volunteerId: vol.id,
        claimedAt: new Date(Date.now() - 1800_000),
      }),
    );
    const deliveredPast = await donationRepo.save(
      donationRepo.create({
        name: `Exp-Delivered-${uniqueSuffix}`,
        donorName: donor.name,
        foodType: 'cooked',
        quantity: 3,
        unit: 'kg',
        preparationTime: new Date(Date.now() - 3600_000).toISOString(),
        expiryTime: pastTime,
        status: DonationStatus.DELIVERED,
        donorId: donor.id,
        claimedById: ngo.id,
        volunteerId: vol.id,
        deliveredAt: new Date(Date.now() - 900_000),
      }),
    );
    createdDonationIds.push(
      availExpired.id,
      claimedExpired.id,
      deliveredPast.id,
    );
    jest.clearAllMocks();

    // Concurrent expiry runs should lock/skip safely and never double-notify
    const [count1, count2] = await Promise.all([
      donationsService.expireOverdueDonations(),
      donationsService.expireOverdueDonations(),
    ]);
    expect(count1 + count2).toBeGreaterThanOrEqual(2);

    const dbAvail = await donationRepo.findOneByOrFail({ id: availExpired.id });
    const dbClaimed = await donationRepo.findOneByOrFail({
      id: claimedExpired.id,
    });
    const dbDelivered = await donationRepo.findOneByOrFail({
      id: deliveredPast.id,
    });

    expect(dbAvail.status).toBe(DonationStatus.EXPIRED);
    expect(dbClaimed.status).toBe(DonationStatus.EXPIRED);
    expect(dbClaimed.claimedById).toBe(ngo.id);
    expect(dbDelivered.status).toBe(DonationStatus.DELIVERED);
    expect(mockEventsGateway.emitNotification).toHaveBeenCalledTimes(
      count1 + count2,
    );

    // Verify rollback emits zero notifications & leaves another overdue row intact
    const rollbackTarget = await donationRepo.save(
      donationRepo.create({
        name: `Exp-Rollback-${uniqueSuffix}`,
        donorName: donor.name,
        foodType: 'cooked',
        quantity: 2,
        unit: 'kg',
        preparationTime: new Date(Date.now() - 3600_000).toISOString(),
        expiryTime: pastTime,
        status: DonationStatus.AVAILABLE,
        donorId: donor.id,
      }),
    );
    createdDonationIds.push(rollbackTarget.id);
    jest.clearAllMocks();

    const realTx = dataSource.manager.transaction.bind(dataSource.manager);
    const txSpy = jest
      .spyOn(dataSource.manager, 'transaction')
      .mockImplementationOnce(async (cb: any) =>
        realTx(async (manager) => {
          jest
            .spyOn(manager, 'save')
            .mockRejectedValueOnce(new Error('Simulated expiry DB failure'));
          return cb(manager);
        }),
      );

    await expect(donationsService.expireOverdueDonations()).rejects.toThrow(
      'Simulated expiry DB failure',
    );
    txSpy.mockRestore();

    const unchanged = await donationRepo.findOneByOrFail({
      id: rollbackTarget.id,
    });
    expect(unchanged.status).toBe(DonationStatus.AVAILABLE);
    expect(mockEventsGateway.emitNotification).not.toHaveBeenCalled();
    expect(mockRedisService.bumpNamespaceVersion).not.toHaveBeenCalled();
  });

  it('supports Phase 4 multi-NGO partial claiming with decimal accuracy and rejects zero/negative/overflow', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Phase4 Donor',
    });
    const ngoA = await createTestUser({
      role: UserRole.NGO,
      name: 'Phase4 NGO A',
      organizationName: 'Relief A',
    });
    const ngoB = await createTestUser({
      role: UserRole.NGO,
      name: 'Phase4 NGO B',
      organizationName: 'Relief B',
    });
    const ngoC = await createTestUser({
      role: UserRole.NGO,
      name: 'Phase4 NGO C',
      organizationName: 'Relief C',
    });

    const donation = await createTestDonation(donor, { quantity: 100 });
    await expect(
      donationsService.createClaim(donation.id, { quantity: 0 }, ngoA.id),
    ).rejects.toThrow(BadRequestException);
    await expect(
      donationsService.createClaim(donation.id, { quantity: -5 }, ngoA.id),
    ).rejects.toThrow(BadRequestException);

    const claimA: any = await donationsService.createClaim(
      donation.id,
      { quantity: 30 },
      ngoA.id,
    );
    expect(claimA.quantity).toBe(30);
    expect(claimA.donation.status).toBe(DonationStatus.PARTIALLY_CLAIMED);
    expect(claimA.donation.claimedQuantity).toBe(30);
    expect(claimA.donation.remainingQuantity).toBe(70);

    const claimB: any = await donationsService.createClaim(
      donation.id,
      { quantity: 40 },
      ngoB.id,
    );
    expect(claimB.quantity).toBe(40);
    expect(claimB.donation.status).toBe(DonationStatus.PARTIALLY_CLAIMED);
    expect(claimB.donation.remainingQuantity).toBe(30);

    await expect(
      donationsService.createClaim(donation.id, { quantity: 35 }, ngoC.id),
    ).rejects.toThrow(ConflictException);

    const claimC: any = await donationsService.createClaim(
      donation.id,
      { quantity: 30 },
      ngoC.id,
    );
    expect(claimC.quantity).toBe(30);
    expect(claimC.donation.status).toBe(DonationStatus.FULLY_CLAIMED);
    expect(claimC.donation.claimedQuantity).toBe(100);
    expect(claimC.donation.remainingQuantity).toBe(0);

    // Decimal partial allocation check
    const decDonation = await createTestDonation(donor, { quantity: 10.5 });
    await donationsService.createClaim(
      decDonation.id,
      { quantity: 3.25 },
      ngoA.id,
    );
    await donationsService.createClaim(
      decDonation.id,
      { quantity: 4.15 },
      ngoB.id,
    );
    const decFinal: any = await donationsService.createClaim(
      decDonation.id,
      { quantity: 3.1 },
      ngoC.id,
    );
    expect(decFinal.donation.claimedQuantity).toBe(10.5);
    expect(decFinal.donation.remainingQuantity).toBe(0);
    expect(decFinal.donation.status).toBe(DonationStatus.FULLY_CLAIMED);
  });

  it('prevents concurrent overclaiming across competing NGOs against PostgreSQL remaining quantity', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Race Split Donor',
    });
    const ngoSeed = await createTestUser({
      role: UserRole.NGO,
      name: 'Seed NGO',
    });
    const ngoA = await createTestUser({
      role: UserRole.NGO,
      name: 'Concurrent NGO A',
    });
    const ngoB = await createTestUser({
      role: UserRole.NGO,
      name: 'Concurrent NGO B',
    });

    const donation = await createTestDonation(donor, { quantity: 100 });
    await donationsService.createClaim(
      donation.id,
      { quantity: 60 },
      ngoSeed.id,
    );

    // Remaining = 40. NGO A asks for 30, NGO B asks for 25 simultaneously.
    const settled = await Promise.allSettled([
      donationsService.createClaim(donation.id, { quantity: 30 }, ngoA.id),
      donationsService.createClaim(donation.id, { quantity: 25 }, ngoB.id),
    ]);

    const wins = settled.filter((r) => r.status === 'fulfilled');
    const losses = settled.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(1);
    expect(losses[0].reason).toBeInstanceOf(ConflictException);

    const dbDonation = await donationRepo.findOneByOrFail({ id: donation.id });
    const dbClaims = await claimRepo.find({
      where: { donationId: donation.id },
    });
    const totalClaimed = dbClaims.reduce((s, c) => s + Number(c.quantity), 0);
    expect(totalClaimed).toBeLessThanOrEqual(100);
    expect(dbDonation.claimedQuantity).toBe(totalClaimed);
    expect([85, 90]).toContain(totalClaimed);
  });

  it('supports concurrent cancellation, exact-once release, individual vs parent expiry, and multi-volunteer claim isolation', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Lifecycle Donor',
    });
    const ngoA = await createTestUser({
      role: UserRole.NGO,
      name: 'Lifecycle NGO A',
    });
    const ngoB = await createTestUser({
      role: UserRole.NGO,
      name: 'Lifecycle NGO B',
    });
    const volA = await createTestUser({
      role: UserRole.VOLUNTEER,
      name: 'Vol Alpha',
      isAvailable: true,
      latitude: -45.1234,
      longitude: 120.5678,
    });
    const volB = await createTestUser({
      role: UserRole.VOLUNTEER,
      name: 'Vol Beta',
      isAvailable: false,
      latitude: -45.1234,
      longitude: 120.5678,
    });

    const donation = await createTestDonation(donor, {
      quantity: 100,
      latitude: -45.1234,
      longitude: 120.5678,
    });

    // Claim A gets volA automatically; then switch availability to assign Claim B to volB
    const claimA: any = await donationsService.createClaim(
      donation.id,
      { quantity: 40 },
      ngoA.id,
    );
    expect(claimA.volunteerId).toBe(volA.id);

    await userRepo.update(volA.id, { isAvailable: false });
    await userRepo.update(volB.id, { isAvailable: true });
    const claimB: any = await donationsService.createClaim(
      donation.id,
      { quantity: 60 },
      ngoB.id,
    );
    expect(claimB.volunteerId).toBe(volB.id);
    await userRepo.update(volB.id, { isAvailable: false });

    // NGO B cannot cancel NGO A's claim; Volunteer A cannot mutate Claim B
    await expect(
      donationsService.cancelClaim(claimA.id, ngoB.id),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      donationsService.updateClaimStatus(
        claimB.id,
        DonationClaimStatus.PICKED_UP,
        volA.id,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Volunteer A completes Claim A -> Donation becomes PARTIALLY_DELIVERED (NOT DELIVERED!)
    await donationsService.updateClaimStatus(
      claimA.id,
      DonationClaimStatus.PICKED_UP,
      volA.id,
    );
    const deliveredA: any = await donationsService.updateClaimStatus(
      claimA.id,
      DonationClaimStatus.DELIVERED,
      volA.id,
    );
    expect(deliveredA.status).toBe(DonationClaimStatus.DELIVERED);
    expect(deliveredA.donation.status).toBe(DonationStatus.PARTIALLY_DELIVERED);
    expect(deliveredA.donation.deliveredQuantity).toBe(40);

    // Concurrently try to cancel Claim B twice -> strictly once succeeds & releases 60 kg back to pool
    const cancelRace = await Promise.allSettled([
      donationsService.cancelClaim(claimB.id, ngoB.id),
      donationsService.cancelClaim(claimB.id, ngoB.id),
    ]);
    expect(cancelRace.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(cancelRace.filter((r) => r.status === 'rejected')).toHaveLength(1);

    const afterCancel = await donationRepo.findOneByOrFail({ id: donation.id });
    expect(afterCancel.claimedQuantity).toBe(40);
    expect(afterCancel.status).toBe(DonationStatus.PARTIALLY_DELIVERED);

    // Cannot pick up cancelled claim
    await expect(
      donationsService.updateClaimStatus(
        claimB.id,
        DonationClaimStatus.PICKED_UP,
        volB.id,
      ),
    ).rejects.toThrow(BadRequestException);

    // Re-claim remaining 60 -> deliver via volB -> Parent becomes DELIVERED!
    await userRepo.update(volB.id, { isAvailable: true });
    const claimB2: any = await donationsService.createClaim(
      donation.id,
      { quantity: 60 },
      ngoB.id,
    );
    await userRepo.update(volB.id, { isAvailable: false });
    await donationsService.updateClaimStatus(
      claimB2.id,
      DonationClaimStatus.PICKED_UP,
      volB.id,
    );
    const finalDeliv: any = await donationsService.updateClaimStatus(
      claimB2.id,
      DonationClaimStatus.DELIVERED,
      volB.id,
    );
    expect(finalDeliv.donation.status).toBe(DonationStatus.DELIVERED);
    expect(finalDeliv.donation.deliveredQuantity).toBe(100);

    // Optional claim-level expiry while parent is still valid releases quantity back once
    const holdDonation = await createTestDonation(donor, { quantity: 50 });
    const shortClaim: any = await donationsService.createClaim(
      holdDonation.id,
      { quantity: 20, expiresInMinutes: 5 },
      ngoA.id,
    );
    await claimRepo.update(shortClaim.id, {
      expiresAt: new Date(Date.now() - 10_000),
    });
    const exp1 = await donationsService.expireOverdueDonations();
    const exp2 = await donationsService.expireOverdueDonations();
    expect(exp1).toBeGreaterThanOrEqual(1);
    expect(exp2).toBe(0);

    const releasedHold = await donationRepo.findOneByOrFail({
      id: holdDonation.id,
    });
    expect(releasedHold.status).toBe(DonationStatus.AVAILABLE);
    expect(releasedHold.claimedQuantity).toBe(0);

    // Parent expiry NEVER reopens remaining or expired claims
    const expiredParentClaim: any = await donationsService.createClaim(
      holdDonation.id,
      { quantity: 25 },
      ngoB.id,
    );
    await donationRepo.update(holdDonation.id, {
      expiryTime: new Date(Date.now() - 10_000),
    });
    await donationsService.expireOverdueDonations();

    const dbExpParent = await donationRepo.findOneByOrFail({
      id: holdDonation.id,
    });
    const dbExpClaim = await claimRepo.findOneByOrFail({
      id: expiredParentClaim.id,
    });
    expect(dbExpParent.status).toBe(DonationStatus.EXPIRED);
    expect(dbExpClaim.status).toBe(DonationClaimStatus.EXPIRED);
    await expect(
      donationsService.cancelClaim(expiredParentClaim.id, ngoB.id),
    ).rejects.toThrow(BadRequestException);
    const stillExpParent = await donationRepo.findOneByOrFail({
      id: holdDonation.id,
    });
    expect(stillExpParent.status).toBe(DonationStatus.EXPIRED);

    // Verify Phase 4 Postgres indexes exist
    const indexes: Array<{ indexname: string }> = await dataSource.query(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'donation_claim'`,
    );
    const claimIdx = new Set(indexes.map((r) => r.indexname));
    expect(claimIdx.has('IDX_donation_claim_donation_status')).toBe(true);
    expect(claimIdx.has('IDX_donation_claim_ngo_created')).toBe(true);
    expect(claimIdx.has('IDX_donation_claim_volunteer_status')).toBe(true);
    expect(claimIdx.has('IDX_donation_claim_status_expires')).toBe(true);
  });

  it('supports donor cancellation before pickup, prevents post-pickup cancel, handles cancel-vs-claim concurrency, and exposes active NGO coords only to assigned volunteer', async () => {
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Cancel Donor',
    });
    const otherDonor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Other Donor',
    });
    const ngo = await createTestUser({
      role: UserRole.NGO,
      name: 'Cancel NGO',
      organizationName: 'Care Relief NGO',
      address: '88 Ballygunge Place',
      latitude: 22.521,
      longitude: 88.362,
    });
    const volunteer = await createTestUser({
      role: UserRole.VOLUNTEER,
      name: 'Cancel Vol',
      isAvailable: true,
      latitude: 22.55,
      longitude: 88.35,
    });

    const donation = await createTestDonation(donor, {
      quantity: 40,
      unit: 'kg',
      latitude: 22.55,
      longitude: 88.35,
      address: '42 Park Street',
    });

    const claimRes: any = await donationsService.createClaim(
      donation.id,
      { quantity: 15 },
      ngo.id,
    );
    await userRepo.update(volunteer.id, { isAvailable: false });

    // Volunteer deliveries exposes NGO destination coords & address during active handover
    const volDeliveries = await donationsService.getVolunteerDeliveries(
      volunteer.id,
    );
    const activeVolClaim = volDeliveries.find((c: any) => c.id === claimRes.id);
    expect(activeVolClaim).toBeDefined();
    expect(activeVolClaim.ngo?.address).toBe('88 Ballygunge Place');
    expect(activeVolClaim.ngo?.latitude).toBeCloseTo(22.521, 3);
    expect(activeVolClaim.ngo?.longitude).toBeCloseTo(88.362, 3);

    // Non-owner donor & NGO cannot cancel parent listing
    await expect(
      donationsService.cancelDonation(donation.id, otherDonor.id),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      donationsService.cancelDonation(donation.id, ngo.id),
    ).rejects.toThrow(ForbiddenException);

    // Eligible pre-pickup cancel succeeds atomically and notifies NGO + volunteer post-commit
    jest.clearAllMocks();
    const cancelled: any = await donationsService.cancelDonation(
      donation.id,
      donor.id,
    );
    expect(cancelled.status).toBe(DonationStatus.CANCELLED);
    expect(cancelled.cancelledAt).toBeTruthy();

    const dbDonation = await donationRepo.findOneByOrFail({ id: donation.id });
    const dbClaim = await claimRepo.findOneByOrFail({ id: claimRes.id });
    expect(dbDonation.status).toBe(DonationStatus.CANCELLED);
    expect(dbClaim.status).toBe(DonationClaimStatus.CANCELLED);
    expect(mockRedisService.bumpNamespaceVersion).toHaveBeenCalledTimes(1);
    expect(mockEventsGateway.emitDonationCancelled).toHaveBeenCalledTimes(1);
    expect(mockEventsGateway.emitNotification).toHaveBeenCalledTimes(2);

    // Cannot claim after cancellation
    await expect(
      donationsService.createClaim(donation.id, { quantity: 5 }, ngo.id),
    ).rejects.toThrow(ConflictException);

    // Cannot cancel once a claim is PICKED_UP
    const inTransitDonation = await createTestDonation(donor, {
      quantity: 20,
      latitude: 22.55,
      longitude: 88.35,
    });
    await userRepo.update(volunteer.id, { isAvailable: true });
    const pickedClaim: any = await donationsService.createClaim(
      inTransitDonation.id,
      { quantity: 10 },
      ngo.id,
    );
    await userRepo.update(volunteer.id, { isAvailable: false });
    await donationsService.updateClaimStatus(
      pickedClaim.id,
      DonationClaimStatus.PICKED_UP,
      volunteer.id,
    );
    await expect(
      donationsService.cancelDonation(inTransitDonation.id, donor.id),
    ).rejects.toThrow(BadRequestException);

    // Concurrent donor cancel vs NGO claim race always leaves consistent DB state
    const raceDonation = await createTestDonation(donor, { quantity: 30 });
    const raceResults = await Promise.allSettled([
      donationsService.cancelDonation(raceDonation.id, donor.id),
      donationsService.createClaim(raceDonation.id, { quantity: 10 }, ngo.id),
    ]);
    // Cancellation always completes safely; concurrent claim either fails with ConflictException OR gets cancelled atomically
    expect(raceResults[0].status).toBe('fulfilled');
    const finalRaceParent = await donationRepo.findOneByOrFail({
      id: raceDonation.id,
    });
    const finalRaceClaims = await claimRepo.find({
      where: { donationId: raceDonation.id },
    });
    expect(finalRaceParent.status).toBe(DonationStatus.CANCELLED);
    expect(finalRaceParent.claimedQuantity).toBe(0);
    expect(
      finalRaceClaims.every((c) => c.status === DonationClaimStatus.CANCELLED),
    ).toBe(true);
  });

  it('enforces admin donor blacklisting, preserves active deliveries & history, and restores access cleanly upon unblacklisting in PostgreSQL', async () => {
    const admin = await createTestUser({
      role: UserRole.ADMIN,
      name: 'Audit Admin',
    });
    const donor = await createTestUser({
      role: UserRole.DONOR,
      name: 'Policy Test Donor',
    });
    const ngo = await createTestUser({
      role: UserRole.NGO,
      name: 'Policy Test NGO',
    });
    const volunteer = await createTestUser({
      role: UserRole.VOLUNTEER,
      name: 'Policy Test Vol',
      isAvailable: true,
      latitude: 22.55,
      longitude: 88.35,
    });

    // Donor creates two donations before blacklisting:
    // 1) Picked up in transit
    const inTransitDonation = await createTestDonation(donor, {
      quantity: 20,
      latitude: 22.55,
      longitude: 88.35,
    });
    const pickedClaim: any = await donationsService.createClaim(
      inTransitDonation.id,
      { quantity: 20 },
      ngo.id,
    );
    await userRepo.update(volunteer.id, { isAvailable: false });
    await donationsService.updateClaimStatus(
      pickedClaim.id,
      DonationClaimStatus.PICKED_UP,
      volunteer.id,
    );

    // 2) Outstanding unpicked listing
    const unpickedDonation = await createTestDonation(donor, { quantity: 10 });

    // Non-donor target & blank reason rejected
    await expect(
      adminController.blacklistDonor(
        ngo.id,
        { reason: 'Should fail on NGO' },
        { user: { userId: admin.id, role: UserRole.ADMIN } },
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      adminController.blacklistDonor(
        donor.id,
        { reason: '  ' },
        { user: { userId: admin.id, role: UserRole.ADMIN } },
      ),
    ).rejects.toThrow(BadRequestException);

    // Admin blacklists donor
    jest.clearAllMocks();
    const blRes = await adminController.blacklistDonor(
      donor.id,
      { reason: 'Repeated misleading hygiene disclosures' },
      { user: { userId: admin.id, role: UserRole.ADMIN } },
    );
    expect(blRes.user?.isBlacklisted).toBe(true);
    expect(mockEventsGateway.emitNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Donor Account Restricted',
        targetUserIds: [donor.id],
      }),
    );

    // Blacklisted donor CANNOT create new donations
    await expect(
      donationsService.create(
        {
          name: 'Blocked Food',
          donorId: donor.id,
          donorName: donor.name,
          foodType: 'cooked',
          quantity: 5,
          unit: 'kg',
          preparationTime: new Date(Date.now() - 10 * 60_000).toISOString(),
          expiryTime: new Date(Date.now() + 3 * 3600_000).toISOString(),
        } as any,
        donor.id,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Existing donations & picked-up deliveries continue uninterrupted
    const dbUnpicked = await donationRepo.findOneByOrFail({
      id: unpickedDonation.id,
    });
    expect(dbUnpicked.status).toBe(DonationStatus.AVAILABLE);

    const deliveredRes: any = await donationsService.updateClaimStatus(
      pickedClaim.id,
      DonationClaimStatus.DELIVERED,
      volunteer.id,
    );
    expect(deliveredRes.status).toBe(DonationClaimStatus.DELIVERED);
    expect(deliveredRes.donation.status).toBe(DonationStatus.DELIVERED);

    // Admin removes donor from blacklist -> donor can create again, and both audit records remain!
    const unblRes = await adminController.unblacklistDonor(
      donor.id,
      { reason: 'Verified corrective measures' },
      { user: { userId: admin.id, role: UserRole.ADMIN } },
    );
    expect(unblRes.user?.isBlacklisted).toBe(false);

    const resumedDonation = await createTestDonation(donor, { quantity: 8 });
    expect(resumedDonation.donorId).toBe(donor.id);

    const historyRes = await adminController.getBlacklistHistory(donor.id);
    expect(historyRes.history).toHaveLength(2);
    const actions = historyRes.history.map((h) => h.action);
    expect(actions).toContain(BlacklistActionType.BLACKLISTED);
    expect(actions).toContain(BlacklistActionType.UNBLACKLISTED);
  });
});
