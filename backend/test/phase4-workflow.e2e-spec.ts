import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import * as fs from 'fs';
import * as path from 'path';
import { DataSource, In, Repository } from 'typeorm';
import { AppModule } from '../src/app.module';
import { User, UserRole } from '../src/auth/entities/user.entity';
import {
  Donation,
  DonationStatus,
} from '../src/donations/entities/donation.entity';
import {
  DonationClaim,
  DonationClaimStatus,
} from '../src/donations/entities/donation-claim.entity';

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

describe('Phase 4 Full HTTP Workflow & Security Audit (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let userRepo: Repository<User>;
  let donationRepo: Repository<Donation>;
  let claimRepo: Repository<DonationClaim>;

  const createdUserIds: string[] = [];
  const createdDonationIds: string[] = [];
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  async function registerUser(
    role: 'DONOR' | 'NGO' | 'VOLUNTEER',
    name: string,
    extra: Record<string, any> = {},
  ): Promise<{ id: string; token: string }> {
    const email = `e2e-${role.toLowerCase()}-${suffix}-${Math.random().toString(36).slice(2, 6)}@mealbridge.test`;
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email,
        password: 'Password123!',
        name,
        role,
        organizationName: role === 'NGO' || role === 'DONOR' ? name : undefined,
        ...extra,
      })
      .expect(201);

    createdUserIds.push(res.body.data.user.id);
    return {
      id: res.body.data.user.id,
      token: res.body.data.token,
    };
  }

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    dataSource = app.get(DataSource);
    userRepo = dataSource.getRepository(User);
    donationRepo = dataSource.getRepository(Donation);
    claimRepo = dataSource.getRepository(DonationClaim);
  }, 30_000);

  afterAll(async () => {
    try {
      if (createdDonationIds.length > 0) {
        await claimRepo.delete({ donationId: In(createdDonationIds) });
        await donationRepo.delete(createdDonationIds);
      }
      if (createdUserIds.length > 0) {
        await userRepo.delete(createdUserIds);
      }
    } finally {
      await app?.close();
    }
  });

  it('enforces registration role restrictions, upload mime validation, RBAC guards, and suspension checks over HTTP', async () => {
    // Unauthenticated access blocked
    await request(app.getHttpServer()).get('/donations/my-claims').expect(401);
    await request(app.getHttpServer()).get('/admin/donations').expect(401);

    // Self-registration as ADMIN rejected
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        email: `evil-admin-${suffix}@mealbridge.test`,
        password: 'Password123!',
        name: 'Fake Admin',
        role: 'ADMIN',
      })
      .expect(400);

    // Malicious MIME upload rejected on registration
    await request(app.getHttpServer())
      .post('/auth/register')
      .field('email', `bad-cert-${suffix}@mealbridge.test`)
      .field('password', 'Password123!')
      .field('name', 'Bad Cert NGO')
      .field('role', 'NGO')
      .attach('certificate', Buffer.from('<html>xss</html>'), {
        filename: 'evil.html',
        contentType: 'text/html',
      })
      .expect(400);

    // Valid donor cannot access admin routes (403 Forbidden)
    const donor = await registerUser('DONOR', 'RBAC Donor');
    await request(app.getHttpServer())
      .get('/admin/donations')
      .set('Authorization', `Bearer ${donor.token}`)
      .expect(403);

    // Suspended user blocked from login and API requests
    const suspUser = await userRepo.findOneByOrFail({ id: donor.id });
    await userRepo.update(suspUser.id, { isActive: false });

    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: suspUser.email, password: 'Password123!' })
      .expect(403);

    await request(app.getHttpServer())
      .get('/auth/profile')
      .set('Authorization', `Bearer ${donor.token}`)
      .expect(401);
  });

  it('executes full 100kg partial allocation HTTP workflow with NGO isolation, volunteer isolation, cancellation release, and legacy compatibility', async () => {
    const donor = await registerUser('DONOR', 'HTTP Kitchen');
    const ngoA = await registerUser('NGO', 'HTTP NGO Alpha');
    const ngoB = await registerUser('NGO', 'HTTP NGO Beta');
    const ngoC = await registerUser('NGO', 'HTTP NGO Gamma');
    const volA = await registerUser('VOLUNTEER', 'HTTP Vol A');
    const volB = await registerUser('VOLUNTEER', 'HTTP Vol B');

    // Create disposable admin user directly in DB to test real admin verification & inspection endpoints
    const adminEntity = await userRepo.save(
      userRepo.create({
        email: `e2e-admin-${suffix}@mealbridge.test`,
        password: 'hashed-password',
        name: 'HTTP Test Admin',
        role: UserRole.ADMIN,
        isVerified: true,
        isActive: true,
      }),
    );
    createdUserIds.push(adminEntity.id);
    const jwtService = app.get(JwtService, {
      strict: false,
    });
    const adminToken = jwtService.sign({
      sub: adminEntity.id,
      email: adminEntity.email,
      role: UserRole.ADMIN,
    });

    // Coordinates far from seed data so our controlled volunteers always win
    const lat = -44.25;
    const lng = 121.75;
    await userRepo.update(volA.id, {
      isAvailable: true,
      latitude: lat,
      longitude: lng,
    });
    await userRepo.update(volB.id, {
      isAvailable: false,
      latitude: lat,
      longitude: lng,
    });

    // Unverified NGO A blocked from claiming before admin approval
    const prepTime = new Date(Date.now() - 600_000).toISOString();
    const expiryTime = new Date(Date.now() + 6 * 3600_000).toISOString();

    const createRes = await request(app.getHttpServer())
      .post('/donations')
      .set('Authorization', `Bearer ${donor.token}`)
      .send({
        name: `HTTP Bulk Pulao ${suffix}`,
        donorId: donor.id,
        donorName: 'HTTP Kitchen',
        foodType: 'cooked',
        quantity: 100,
        unit: 'kg',
        preparationTime: prepTime,
        expiryTime,
        latitude: lat,
        longitude: lng,
        address: '10 HTTP Plaza',
      })
      .expect(201);
    const donationId = createRes.body.id;
    createdDonationIds.push(donationId);

    await request(app.getHttpServer())
      .post(`/donations/${donationId}/claims`)
      .set('Authorization', `Bearer ${ngoA.token}`)
      .send({ quantity: 30 })
      .expect(403);

    // Admin verifies NGOs A, B, C
    for (const ngoId of [ngoA.id, ngoB.id, ngoC.id]) {
      await request(app.getHttpServer())
        .patch(`/admin/verify/${ngoId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
    }

    // 1. NGO A claims 30 kg -> assigned volA
    const claimARes = await request(app.getHttpServer())
      .post(`/donations/${donationId}/claims`)
      .set('Authorization', `Bearer ${ngoA.token}`)
      .send({ quantity: 30 })
      .expect(201);
    expect(claimARes.body.quantity).toBe(30);
    expect(claimARes.body.volunteerId).toBe(volA.id);
    expect(claimARes.body.donation.remainingQuantity).toBe(70);
    expect(claimARes.body.donation.status).toBe(
      DonationStatus.PARTIALLY_CLAIMED,
    );
    const claimAId = claimARes.body.id;

    // 2. Switch active volunteer to volB; NGO B claims 40 kg -> assigned volB
    await userRepo.update(volA.id, { isAvailable: false });
    await userRepo.update(volB.id, { isAvailable: true });

    const claimBRes = await request(app.getHttpServer())
      .post(`/donations/${donationId}/claims`)
      .set('Authorization', `Bearer ${ngoB.token}`)
      .send({ quantity: 40 })
      .expect(201);
    expect(claimBRes.body.quantity).toBe(40);
    expect(claimBRes.body.volunteerId).toBe(volB.id);
    expect(claimBRes.body.donation.remainingQuantity).toBe(30);
    const claimBId = claimBRes.body.id;

    // 3. Overclaiming 35 kg rejected with HTTP 409
    await request(app.getHttpServer())
      .post(`/donations/${donationId}/claims`)
      .set('Authorization', `Bearer ${ngoC.token}`)
      .send({ quantity: 35 })
      .expect(409);

    // 4. NGO C claims exact remaining 30 kg -> status becomes FULLY_CLAIMED
    const claimCRes = await request(app.getHttpServer())
      .post(`/donations/${donationId}/claims`)
      .set('Authorization', `Bearer ${ngoC.token}`)
      .send({ quantity: 30 })
      .expect(201);
    expect(claimCRes.body.donation.remainingQuantity).toBe(0);
    expect(claimCRes.body.donation.status).toBe(DonationStatus.FULLY_CLAIMED);
    const claimCId = claimCRes.body.id;
    await userRepo.update(volB.id, { isAvailable: false });

    // Role isolation on claims & donations
    const ngoAClaimsRes = await request(app.getHttpServer())
      .get(`/donations/${donationId}/claims`)
      .set('Authorization', `Bearer ${ngoA.token}`)
      .expect(200);
    expect(ngoAClaimsRes.body.data).toHaveLength(1);
    expect(ngoAClaimsRes.body.data[0].ngoId).toBe(ngoA.id);

    const donorDetailRes = await request(app.getHttpServer())
      .get(`/donations/${donationId}`)
      .set('Authorization', `Bearer ${donor.token}`)
      .expect(200);
    expect(donorDetailRes.body.claims).toHaveLength(3);

    const adminDetailRes = await request(app.getHttpServer())
      .get(`/donations/${donationId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(adminDetailRes.body.claims).toHaveLength(3);

    // Volunteer isolation: volA cannot pick up claimB assigned to volB
    await request(app.getHttpServer())
      .patch(`/claims/${claimBId}/status`)
      .set('Authorization', `Bearer ${volA.token}`)
      .send({ status: DonationClaimStatus.PICKED_UP })
      .expect(403);

    // Volunteer A completes claimA -> parent becomes PARTIALLY_DELIVERED (never DELIVERED while B & C pending)
    await request(app.getHttpServer())
      .patch(`/claims/${claimAId}/status`)
      .set('Authorization', `Bearer ${volA.token}`)
      .send({ status: DonationClaimStatus.PICKED_UP })
      .expect(200);
    const delivARes = await request(app.getHttpServer())
      .patch(`/claims/${claimAId}/deliver`)
      .set('Authorization', `Bearer ${volA.token}`)
      .expect(200);
    expect(delivARes.body.donation.status).toBe(
      DonationStatus.PARTIALLY_DELIVERED,
    );
    expect(delivARes.body.donation.deliveredQuantity).toBe(30);

    // Volunteer B completes claimB and claimC -> parent becomes DELIVERED
    for (const cid of [claimBId, claimCId]) {
      await request(app.getHttpServer())
        .patch(`/claims/${cid}/status`)
        .set('Authorization', `Bearer ${volB.token}`)
        .send({ status: DonationClaimStatus.PICKED_UP })
        .expect(200);
      await request(app.getHttpServer())
        .patch(`/claims/${cid}/deliver`)
        .set('Authorization', `Bearer ${volB.token}`)
        .expect(200);
    }

    const completedDonation = await donationRepo.findOneByOrFail({
      id: donationId,
    });
    expect(completedDonation.status).toBe(DonationStatus.DELIVERED);
    expect(completedDonation.deliveredQuantity).toBe(100);

    // Cancellation & exact-once release over HTTP
    const cancelDonRes = await request(app.getHttpServer())
      .post('/donations')
      .set('Authorization', `Bearer ${donor.token}`)
      .send({
        name: `HTTP Cancel Test ${suffix}`,
        donorId: donor.id,
        donorName: 'HTTP Kitchen',
        foodType: 'bakery',
        quantity: 50,
        unit: 'kg',
        preparationTime: prepTime,
        expiryTime,
        latitude: lat,
        longitude: lng,
      })
      .expect(201);
    createdDonationIds.push(cancelDonRes.body.id);

    const splitClaim = await request(app.getHttpServer())
      .post(`/donations/${cancelDonRes.body.id}/claims`)
      .set('Authorization', `Bearer ${ngoA.token}`)
      .send({ quantity: 20 })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/claims/${splitClaim.body.id}`)
      .set('Authorization', `Bearer ${ngoB.token}`)
      .expect(403);

    const cancelledRes = await request(app.getHttpServer())
      .delete(`/claims/${splitClaim.body.id}`)
      .set('Authorization', `Bearer ${ngoA.token}`)
      .expect(200);
    expect(cancelledRes.body.status).toBe(DonationClaimStatus.CANCELLED);
    expect(cancelledRes.body.donation.remainingQuantity).toBe(50);
    expect(cancelledRes.body.donation.status).toBe(DonationStatus.AVAILABLE);

    // Duplicate cancel rejected cleanly
    await request(app.getHttpServer())
      .delete(`/claims/${splitClaim.body.id}`)
      .set('Authorization', `Bearer ${ngoA.token}`)
      .expect(400);

    // Legacy endpoints PATCH /donations/:id/claim, /status, /deliver still work
    await userRepo.update(volA.id, { isAvailable: true });
    await request(app.getHttpServer())
      .patch(`/donations/${cancelDonRes.body.id}/claim`)
      .set('Authorization', `Bearer ${ngoA.token}`)
      .send({})
      .expect(200);
    await userRepo.update(volA.id, { isAvailable: false });

    await request(app.getHttpServer())
      .patch(`/donations/${cancelDonRes.body.id}/status`)
      .set('Authorization', `Bearer ${volA.token}`)
      .send({ status: DonationStatus.PICKED_UP })
      .expect(200);
    const legacyDelivered = await request(app.getHttpServer())
      .patch(`/donations/${cancelDonRes.body.id}/deliver`)
      .set('Authorization', `Bearer ${volA.token}`)
      .expect(200);
    expect(legacyDelivered.body.status).toBe(DonationStatus.DELIVERED);
  }, 30_000);
});
