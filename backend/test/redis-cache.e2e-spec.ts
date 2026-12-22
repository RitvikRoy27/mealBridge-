import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { createClient, RedisClientType } from '@redis/client';
import { AppModule } from '../src/app.module';
import { DonationsService } from '../src/donations/donations.service';
import { RedisService } from '../src/common/redis.service';
import {
  Donation,
  DonationStatus,
} from '../src/donations/entities/donation.entity';
import { DonationClaim } from '../src/donations/entities/donation-claim.entity';
import { User, UserRole } from '../src/auth/entities/user.entity';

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

describe('Redis Cache-Aside Integration (e2e)', () => {
  let app: INestApplication;
  let moduleRef: TestingModule;
  let dataSource: DataSource;
  let donationsService: DonationsService;
  let redisService: RedisService;
  let donationRepo: Repository<Donation>;
  let userRepo: Repository<User>;
  let directRedis: RedisClientType;

  const createdUserIds: string[] = [];
  const createdDonationIds: string[] = [];
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  async function seedUser(role: UserRole, name: string): Promise<User> {
    const saved = await userRepo.save(
      userRepo.create({
        email: `redis-e2e-${role.toLowerCase()}-${suffix}-${Math.random().toString(36).slice(2, 6)}@mealbridge.test`,
        password: 'hashed-secret-password',
        phone: '+1-555-8888',
        name,
        role,
        isVerified: true,
        isActive: true,
        isAvailable: false,
      }),
    );
    createdUserIds.push(saved.id);
    return saved;
  }

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();

    dataSource = moduleRef.get(DataSource);
    donationsService = moduleRef.get(DonationsService);
    redisService = moduleRef.get(RedisService);
    donationRepo = dataSource.getRepository(Donation);
    userRepo = dataSource.getRepository(User);

    const redisHost = process.env.REDIS_HOST || 'localhost';
    const redisPort = process.env.REDIS_PORT || '6379';
    directRedis = createClient({
      url: process.env.REDIS_URL || `redis://${redisHost}:${redisPort}`,
    }) as RedisClientType;
    await directRedis.connect();
  }, 30_000);

  afterAll(async () => {
    try {
      if (createdDonationIds.length > 0) {
        await donationRepo.delete(createdDonationIds);
      }
      if (createdUserIds.length > 0) {
        await userRepo.delete(createdUserIds);
      }
      if (directRedis?.isOpen) {
        await directRedis.quit();
      }
    } finally {
      await app?.close();
    }
  });

  it('implements Redis cache miss -> hit -> filter key isolation -> post-commit invalidation without caching sensitive info', async () => {
    const donor = await seedUser(UserRole.DONOR, 'Redis Donor');
    const ngo = await seedUser(UserRole.NGO, 'Redis NGO');

    const created = await donationsService.create(
      {
        name: `Redis-Cached-Meal-${suffix}`,
        donorId: donor.id,
        donorName: donor.name,
        foodType: 'bakery',
        quantity: 6,
        unit: 'kg',
        preparationTime: new Date(Date.now() - 600_000).toISOString(),
        expiryTime: new Date(Date.now() + 4 * 3600_000).toISOString(),
        latitude: 41.3874,
        longitude: 2.1686,
      },
      donor.id,
    );
    createdDonationIds.push(created.id);

    const querySpy = jest.spyOn(donationRepo, 'createQueryBuilder');

    // 1. First call: Cache MISS -> hits PostgreSQL & writes sanitized payload to Redis
    const first = await donationsService.findAll({
      foodType: 'bakery',
      status: 'AVAILABLE',
      page: 1,
      limit: 10,
    });
    expect(querySpy).toHaveBeenCalledTimes(1);
    expect(first.data.some((d) => d.id === created.id)).toBe(true);

    // Inspect Redis keys directly to confirm cached payload has no password/email/phone
    const version = await redisService.getNamespaceVersion();
    const expectedKey = `donations:list:v${version}:s=AVAILABLE:ft=bakery:geo=none:p=1:l=10`;
    const rawCached = await directRedis.get(expectedKey);
    expect(rawCached).toBeTruthy();
    expect(rawCached).not.toContain('hashed-secret-password');
    expect(rawCached).not.toContain('+1-555-8888');

    // 2. Second identical call: Cache HIT -> does NOT touch PostgreSQL
    querySpy.mockClear();
    const second = await donationsService.findAll({
      foodType: 'bakery',
      status: 'AVAILABLE',
      page: 1,
      limit: 10,
    });
    expect(querySpy).not.toHaveBeenCalled();
    expect(second).toEqual(JSON.parse(JSON.stringify(first)));

    // 3. Different filter/location/page generates distinct cache keys -> misses DB cleanly
    querySpy.mockClear();
    await donationsService.findAll({
      foodType: 'bakery',
      status: 'AVAILABLE',
      latitude: 41.3874,
      longitude: 2.1686,
      radiusMeters: 2000,
      page: 1,
      limit: 10,
    });
    expect(querySpy).toHaveBeenCalledTimes(1);

    // 4. Mutation (partial claim & cancel) invalidates Redis namespace after commit
    const partialClaim: any = await donationsService.createClaim(
      created.id,
      { quantity: 2.5 },
      ngo.id,
    );
    const afterPartial = await donationsService.findAll({
      foodType: 'bakery',
      page: 1,
      limit: 10,
    });
    const updatedItem = afterPartial.data.find((d) => d.id === created.id);
    expect(updatedItem).toBeDefined();
    expect(updatedItem.status).toBe(DonationStatus.PARTIALLY_CLAIMED);
    expect(updatedItem.remainingQuantity).toBe(3.5);
    expect(updatedItem.claims).toBeUndefined(); // Cache does not leak claim breakdown

    // Cancel partial claim invalidates cache again -> restored to 6 remaining
    await donationsService.cancelClaim(partialClaim.id, ngo.id);
    const afterCancel = await donationsService.findAll({
      foodType: 'bakery',
      page: 1,
      limit: 10,
    });
    const restoredItem = afterCancel.data.find((d) => d.id === created.id);
    expect(restoredItem?.status).toBe(DonationStatus.AVAILABLE);
    expect(restoredItem?.remainingQuantity).toBe(6);

    // Full claim invalidates AVAILABLE filter
    await donationsService.claim(created.id, {}, ngo.id);
    const afterClaim = await donationsService.findAll({
      foodType: 'bakery',
      status: 'AVAILABLE',
      page: 1,
      limit: 10,
    });
    expect(afterClaim.data.some((d) => d.id === created.id)).toBe(false);

    querySpy.mockRestore();
  }, 20_000);

  it('falls back cleanly to PostgreSQL when Redis is unavailable without blocking claims or listings', async () => {
    const donor = await seedUser(UserRole.DONOR, 'Outage Donor');
    const ngo = await seedUser(UserRole.NGO, 'Outage NGO');

    const created = await donationsService.create(
      {
        name: `Redis-Outage-Meal-${suffix}`,
        donorId: donor.id,
        donorName: donor.name,
        foodType: 'packaged',
        quantity: 4,
        unit: 'kg',
        preparationTime: new Date(Date.now() - 600_000).toISOString(),
        expiryTime: new Date(Date.now() + 4 * 3600_000).toISOString(),
        latitude: 41.3874,
        longitude: 2.1686,
      },
      donor.id,
    );
    createdDonationIds.push(created.id);

    // Simulate Redis client outage inside RedisService
    const readySpy = jest
      .spyOn(redisService, 'isRedisReady')
      .mockReturnValue(false);
    const getSpy = jest
      .spyOn(redisService, 'getJson')
      .mockResolvedValueOnce(null);
    const setSpy = jest
      .spyOn(redisService, 'setJson')
      .mockResolvedValueOnce(undefined);

    const listed = await donationsService.findAll({
      foodType: 'packaged',
      status: 'AVAILABLE',
      page: 1,
      limit: 20,
    });
    expect(listed.data.some((d) => d.id === created.id)).toBe(true);

    // Claim continues to succeed atomically against PostgreSQL even with Redis down
    const claimed = await donationsService.claim(created.id, {}, ngo.id);
    expect(claimed.status).toBe(DonationStatus.FULLY_CLAIMED);
    expect(DonationClaim).toBeDefined();

    readySpy.mockRestore();
    getSpy.mockRestore();
    setSpy.mockRestore();
  }, 20_000);
});
