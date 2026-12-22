/**
 * Real-Time Event Testing – Socket.IO
 *
 * Verifies events.gateway.ts authentication, room scoping, and location updates:
 *   • Missing / invalid JWT connections are rejected at handshake
 *   • Valid JWT WebSocket clients connect cleanly
 *   • Volunteer location sharing broadcasts to authorized NGO room
 *   • Unassigned volunteer cannot emit location updates for another volunteer's claim
 *   • Zero modification or reset of existing database records
 */

import { io, Socket } from 'socket.io-client';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DataSource, In } from 'typeorm';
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

const API_URL = process.env.TEST_API_URL || 'http://localhost:3000';

/**
 * Section 1 tests require a pre-running server with seeded E2E credentials.
 * Skipped unless TEST_API_URL is explicitly supplied; never resets or modifies existing data.
 */
const HAS_RUNNING_SERVER = !!process.env.TEST_API_URL;
const describeIfServer = HAS_RUNNING_SERVER ? describe : describe.skip;

function createSocket(url: string, token?: string): Socket {
  return io(url, {
    auth: token ? { token } : undefined,
    transports: ['websocket'],
    forceNew: true,
    reconnection: false,
    timeout: 5_000,
  });
}

function waitForEvent<T = any>(
  socket: Socket,
  event: string,
  timeoutMs = 5_000,
): Promise<{ data: T; latencyMs: number }> {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const timer = setTimeout(() => {
      socket.off(event);
      reject(
        new Error(`Timed out waiting for "${event}" after ${timeoutMs}ms`),
      );
    }, timeoutMs);

    socket.once(event, (data: T) => {
      const latencyMs = performance.now() - start;
      clearTimeout(timer);
      resolve({ data, latencyMs });
    });
  });
}

async function getAuthToken(email: string, password: string): Promise<string> {
  const res = await fetch(`${API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`Login failed for ${email}: ${res.status}`);
  const body = await res.json();
  return body?.data?.token ?? body?.token ?? '';
}

/* ═══════════════════════════════════════════
 *     1 · Stand-alone Socket.IO tests
 *         (against a running server)
 * ═══════════════════════════════════════════ */
describeIfServer('Real-Time Events – Socket.IO Client Tests', () => {
  const DONOR = {
    email: process.env.E2E_DONOR_EMAIL || 'donor@test.com',
    password: process.env.E2E_DONOR_PASSWORD || 'password123',
  };
  const NGO = {
    email: process.env.E2E_NGO_EMAIL || 'ngo@test.com',
    password: process.env.E2E_NGO_PASSWORD || 'password123',
  };
  const VOLUNTEER = {
    email: process.env.E2E_VOLUNTEER_EMAIL || 'volunteer@test.com',
    password: process.env.E2E_VOLUNTEER_PASSWORD || 'password123',
  };

  let donorToken: string;
  let ngoToken: string;
  let ngoSocket: Socket;
  let volunteerSocket: Socket;
  let donorSocket: Socket;

  beforeAll(async () => {
    donorToken = await getAuthToken(DONOR.email, DONOR.password);
    ngoToken = await getAuthToken(NGO.email, NGO.password);
    const volunteerToken = await getAuthToken(
      VOLUNTEER.email,
      VOLUNTEER.password,
    );

    ngoSocket = createSocket(API_URL, ngoToken);
    volunteerSocket = createSocket(API_URL, volunteerToken);
    donorSocket = createSocket(API_URL, donorToken);

    await Promise.all([
      new Promise<void>((res, rej) => {
        ngoSocket.on('connect', res);
        ngoSocket.on('connect_error', rej);
      }),
      new Promise<void>((res, rej) => {
        volunteerSocket.on('connect', res);
        volunteerSocket.on('connect_error', rej);
      }),
      new Promise<void>((res, rej) => {
        donorSocket.on('connect', res);
        donorSocket.on('connect_error', rej);
      }),
    ]);
  }, 30_000);

  afterAll(() => {
    ngoSocket?.disconnect();
    volunteerSocket?.disconnect();
    donorSocket?.disconnect();
  });

  it('should successfully connect to WebSocket server', () => {
    expect(ngoSocket.connected).toBe(true);
    expect(volunteerSocket.connected).toBe(true);
    expect(donorSocket.connected).toBe(true);
  });
});

/* ═══════════════════════════════════════════
 *   2 · EventsGateway – Authenticated NestJS Integration
 * ═══════════════════════════════════════════ */
describe('EventsGateway – NestJS Integration', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;
  let wsUrl: string;

  let clientSocket: Socket | undefined;
  let ngoSocket: Socket | undefined;
  let otherVolSocket: Socket | undefined;

  const createdUserIds: string[] = [];
  const createdDonationIds: string[] = [];
  const createdClaimIds: string[] = [];

  let donorUser: User;
  let ngoUser: User;
  let assignedVol: User;
  let unassignedVol: User;
  let testDonation: Donation;
  let testClaim: DonationClaim;

  let assignedVolToken: string;
  let unassignedVolToken: string;
  let ngoToken: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.listen(0);
    const address = app.getHttpServer().address();
    const port = typeof address === 'string' ? 3000 : address.port;
    wsUrl = `http://localhost:${port}`;

    dataSource = app.get(DataSource);
    jwtService = app.get(JwtService);

    const userRepo = dataSource.getRepository(User);
    const donationRepo = dataSource.getRepository(Donation);
    const claimRepo = dataSource.getRepository(DonationClaim);

    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    donorUser = await userRepo.save(
      userRepo.create({
        email: `rt-donor-${suffix}@mealbridge.test`,
        password: 'hashed-password',
        name: 'RT Donor',
        role: UserRole.DONOR,
        isVerified: true,
        isActive: true,
      }),
    );
    createdUserIds.push(donorUser.id);

    ngoUser = await userRepo.save(
      userRepo.create({
        email: `rt-ngo-${suffix}@mealbridge.test`,
        password: 'hashed-password',
        name: 'RT NGO',
        organizationName: 'RT Relief Org',
        role: UserRole.NGO,
        isVerified: true,
        isActive: true,
      }),
    );
    createdUserIds.push(ngoUser.id);

    assignedVol = await userRepo.save(
      userRepo.create({
        email: `rt-vol1-${suffix}@mealbridge.test`,
        password: 'hashed-password',
        name: 'RT Volunteer 1',
        role: UserRole.VOLUNTEER,
        isVerified: true,
        isActive: true,
        isAvailable: false,
      }),
    );
    createdUserIds.push(assignedVol.id);

    unassignedVol = await userRepo.save(
      userRepo.create({
        email: `rt-vol2-${suffix}@mealbridge.test`,
        password: 'hashed-password',
        name: 'RT Volunteer 2',
        role: UserRole.VOLUNTEER,
        isVerified: true,
        isActive: true,
        isAvailable: false,
      }),
    );
    createdUserIds.push(unassignedVol.id);

    testDonation = await donationRepo.save(
      donationRepo.create({
        name: `RT Hot Meals ${suffix}`,
        donorName: donorUser.name,
        donorId: donorUser.id,
        foodType: 'cooked',
        quantity: 20,
        claimedQuantity: 10,
        unit: 'kg',
        preparationTime: new Date(Date.now() - 15 * 60_000).toISOString(),
        expiryTime: new Date(Date.now() + 4 * 3600_000),
        latitude: 22.55,
        longitude: 88.35,
        address: '42 Park Street',
        status: DonationStatus.PARTIALLY_CLAIMED,
        claimedById: ngoUser.id,
        volunteerId: assignedVol.id,
      }),
    );
    createdDonationIds.push(testDonation.id);

    testClaim = await claimRepo.save(
      claimRepo.create({
        donationId: testDonation.id,
        ngoId: ngoUser.id,
        volunteerId: assignedVol.id,
        quantity: 10,
        status: DonationClaimStatus.PICKED_UP,
        claimedAt: new Date(),
        pickedUpAt: new Date(),
      }),
    );
    createdClaimIds.push(testClaim.id);

    assignedVolToken = jwtService.sign({
      sub: assignedVol.id,
      email: assignedVol.email,
      role: assignedVol.role,
    });
    unassignedVolToken = jwtService.sign({
      sub: unassignedVol.id,
      email: unassignedVol.email,
      role: unassignedVol.role,
    });
    ngoToken = jwtService.sign({
      sub: ngoUser.id,
      email: ngoUser.email,
      role: ngoUser.role,
    });

    clientSocket = createSocket(wsUrl, assignedVolToken);
    ngoSocket = createSocket(wsUrl, ngoToken);
    otherVolSocket = createSocket(wsUrl, unassignedVolToken);

    await Promise.all(
      [clientSocket, ngoSocket, otherVolSocket].map(
        (sock) =>
          new Promise<void>((resolve, reject) => {
            sock.on('connect', resolve);
            sock.on('connect_error', reject);
            setTimeout(
              () => reject(new Error('Authenticated WS connect timeout')),
              5_000,
            );
          }),
      ),
    );
  }, 30_000);

  afterAll(async () => {
    clientSocket?.disconnect();
    ngoSocket?.disconnect();
    otherVolSocket?.disconnect();

    if (dataSource?.isInitialized) {
      if (createdClaimIds.length > 0) {
        await dataSource.getRepository(DonationClaim).delete(createdClaimIds);
      }
      if (createdDonationIds.length > 0) {
        await dataSource.getRepository(Donation).delete(createdDonationIds);
      }
      if (createdUserIds.length > 0) {
        await dataSource.getRepository(User).delete({ id: In(createdUserIds) });
      }
    }

    await app?.close();
  });

  it('rejects unauthenticated and invalid-JWT WebSocket handshakes', async () => {
    const missingTokenSocket = createSocket(wsUrl);
    const invalidTokenSocket = createSocket(wsUrl, 'invalid.jwt.token');

    const [missingErr, invalidErr] = await Promise.all([
      new Promise<Error>((resolve) => {
        missingTokenSocket.once('connect_error', resolve);
      }),
      new Promise<Error>((resolve) => {
        invalidTokenSocket.once('connect_error', resolve);
      }),
    ]);

    expect(missingErr.message).toMatch(/Unauthorized/i);
    expect(invalidErr.message).toMatch(/Unauthorized/i);
    expect(missingTokenSocket.connected).toBe(false);
    expect(invalidTokenSocket.connected).toBe(false);

    missingTokenSocket.disconnect();
    invalidTokenSocket.disconnect();
  });

  it('should connect to the NestJS WebSocket gateway with valid JWTs', () => {
    expect(clientSocket?.connected).toBe(true);
    expect(ngoSocket?.connected).toBe(true);
  });

  it('should handle authenticated volunteer.shareLocation and broadcast to authorized NGO room', async () => {
    const locationData = {
      donationId: testDonation.id,
      claimId: testClaim.id,
      lat: 22.5512,
      lng: 88.3534,
    };

    const claimLocationPromise = waitForEvent(
      ngoSocket!,
      `volunteer.location.${testClaim.id}`,
    );

    clientSocket!.emit('volunteer.shareLocation', locationData);

    const { data } = await claimLocationPromise;
    expect(data.volunteerId).toBe(assignedVol.id);
    expect(data.donationId).toBe(testDonation.id);
    expect(data.claimId).toBe(testClaim.id);
    expect(data.lat).toBe(22.5512);
    expect(data.lng).toBe(88.3534);
    expect(data.timestamp).toBeDefined();
  }, 10_000);

  it('rejects location sharing from an unassigned volunteer on another volunteer claim', async () => {
    const errPromise = waitForEvent<{ message: string }>(
      otherVolSocket!,
      'error',
    );
    let leaked = false;
    const leakListener = () => {
      leaked = true;
    };
    ngoSocket!.on(`volunteer.location.${testClaim.id}`, leakListener);

    otherVolSocket!.emit('volunteer.shareLocation', {
      donationId: testDonation.id,
      claimId: testClaim.id,
      lat: 22.6,
      lng: 88.4,
    });

    const { data } = await errPromise;
    expect(data.message).toMatch(/not assigned/i);
    await new Promise((r) => setTimeout(r, 150));
    expect(leaked).toBe(false);
    ngoSocket!.off(`volunteer.location.${testClaim.id}`, leakListener);
  }, 10_000);
});
