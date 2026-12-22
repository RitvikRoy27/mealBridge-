import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DataSource, Repository } from 'typeorm';
import { io, Socket } from 'socket.io-client';
import * as fs from 'fs';
import * as path from 'path';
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

function connectSocket(url: string, token?: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = io(url, {
      auth: token ? { token } : undefined,
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      timeout: 5_000,
    });

    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('WebSocket connection timeout'));
    }, 5_000);

    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });

    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(err);
    });
  });
}

describe('WebSocket Security Integration (e2e)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let jwtService: JwtService;
  let userRepo: Repository<User>;
  let donationRepo: Repository<Donation>;
  let claimRepo: Repository<DonationClaim>;

  const createdUserIds: string[] = [];
  const createdDonationIds: string[] = [];
  const activeSockets: Socket[] = [];

  const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  async function seedUser(overrides: Partial<User>): Promise<User> {
    const u = userRepo.create({
      email: `ws-sec-${uniqueSuffix}-${Math.random().toString(36).slice(2, 7)}@mealbridge.test`,
      password: 'hashed-password',
      name: 'WS Test User',
      role: UserRole.VOLUNTEER,
      isActive: true,
      isVerified: true,
      ...overrides,
    });
    const saved = await userRepo.save(u);
    createdUserIds.push(saved.id);
    return saved;
  }

  function signToken(user: User): string {
    return jwtService.sign({
      sub: user.id,
      email: user.email,
      role: user.role,
    });
  }

  beforeAll(async () => {
    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.listen(0);

    const addr = app.getHttpServer().address();
    const port = typeof addr === 'string' ? 3000 : addr.port;
    baseUrl = `http://localhost:${port}`;

    jwtService = moduleRef.get(JwtService, { strict: false });
    const dataSource = app.get(DataSource);
    userRepo = dataSource.getRepository(User);
    donationRepo = dataSource.getRepository(Donation);
    claimRepo = dataSource.getRepository(DonationClaim);
  }, 30_000);

  afterEach(() => {
    while (activeSockets.length > 0) {
      activeSockets.pop()?.disconnect();
    }
  });

  afterAll(async () => {
    try {
      if (createdDonationIds.length > 0) {
        await donationRepo.delete(createdDonationIds);
      }
      if (createdUserIds.length > 0) {
        await userRepo.delete(createdUserIds);
      }
    } finally {
      await app?.close();
    }
  });

  it('rejects unauthenticated and invalid-JWT WebSocket handshakes', async () => {
    await expect(connectSocket(baseUrl)).rejects.toThrow();
    await expect(
      connectSocket(baseUrl, 'invalid.jwt.signature'),
    ).rejects.toThrow();
  });

  it('rejects inactive user JWT WebSocket connection', async () => {
    const inactiveUser = await seedUser({
      role: UserRole.VOLUNTEER,
      isActive: false,
    });
    const token = signToken(inactiveUser);

    await expect(connectSocket(baseUrl, token)).rejects.toThrow();
  });

  it('accepts active authenticated users and restricts volunteer.shareLocation strictly to assigned volunteer and participant rooms', async () => {
    const donor = await seedUser({ role: UserRole.DONOR, name: 'WS Donor' });
    const ngo = await seedUser({ role: UserRole.NGO, name: 'WS NGO' });
    const assignedVol = await seedUser({
      role: UserRole.VOLUNTEER,
      name: 'Assigned WS Vol',
    });
    const otherVol = await seedUser({
      role: UserRole.VOLUNTEER,
      name: 'Other WS Vol',
    });

    const donation = await donationRepo.save(
      donationRepo.create({
        name: 'WS Tracked Meal',
        donorName: donor.name,
        foodType: 'bakery',
        quantity: 5,
        unit: 'kg',
        preparationTime: new Date(Date.now() - 600_000).toISOString(),
        expiryTime: new Date(Date.now() + 4 * 3600_000),
        latitude: 12.9716,
        longitude: 77.5946,
        status: DonationStatus.PICKED_UP,
        donorId: donor.id,
        claimedById: ngo.id,
        volunteerId: assignedVol.id,
      }),
    );
    createdDonationIds.push(donation.id);

    const donorSock = await connectSocket(baseUrl, signToken(donor));
    const ngoSock = await connectSocket(baseUrl, signToken(ngo));
    const assignedVolSock = await connectSocket(
      baseUrl,
      signToken(assignedVol),
    );
    const otherVolSock = await connectSocket(baseUrl, signToken(otherVol));
    activeSockets.push(donorSock, ngoSock, assignedVolSock, otherVolSock);

    expect(assignedVolSock.connected).toBe(true);

    const ngoEvents: any[] = [];
    const bystanderEvents: any[] = [];
    ngoSock.on(`volunteer.location.${donation.id}`, (p) => ngoEvents.push(p));
    otherVolSock.on(`volunteer.location.${donation.id}`, (p) =>
      bystanderEvents.push(p),
    );

    // 1. Impersonation attempt by otherVol claiming assignedVol.id is rejected and does NOT broadcast
    otherVolSock.emit('volunteer.shareLocation', {
      volunteerId: assignedVol.id,
      donationId: donation.id,
      lat: 12.98,
      lng: 77.6,
    });

    // 2. Unassigned otherVol using its own ID on another volunteer's donation is also rejected
    otherVolSock.emit('volunteer.shareLocation', {
      volunteerId: otherVol.id,
      donationId: donation.id,
      lat: 12.98,
      lng: 77.6,
    });

    await new Promise((r) => setTimeout(r, 250));
    expect(ngoEvents).toHaveLength(0);

    // 3. Assigned volunteer emits valid location -> NGO & Donor receive it, bystander does NOT
    const donorGotLocation = new Promise<any>((resolve, reject) => {
      const t = setTimeout(
        () => reject(new Error('Donor did not receive location')),
        3000,
      );
      donorSock.once(`volunteer.location.${donation.id}`, (data) => {
        clearTimeout(t);
        resolve(data);
      });
    });

    assignedVolSock.emit('volunteer.shareLocation', {
      volunteerId: assignedVol.id,
      donationId: donation.id,
      lat: 12.975,
      lng: 77.599,
    });

    const received = await donorGotLocation;
    expect(received.volunteerId).toBe(assignedVol.id);
    expect(received.donationId).toBe(donation.id);
    expect(received.lat).toBe(12.975);
    expect(received.lng).toBe(77.599);

    await new Promise((r) => setTimeout(r, 150));
    expect(ngoEvents).toHaveLength(1);
    expect(bystanderEvents).toHaveLength(0);
  }, 20_000);

  it('isolates claim-level volunteer location updates so NGO B on another claim never receives NGO A claim telemetry', async () => {
    const donor = await seedUser({
      role: UserRole.DONOR,
      name: 'WS Claim Donor',
    });
    const ngoA = await seedUser({ role: UserRole.NGO, name: 'WS Claim NGO A' });
    const ngoB = await seedUser({ role: UserRole.NGO, name: 'WS Claim NGO B' });
    const volA = await seedUser({
      role: UserRole.VOLUNTEER,
      name: 'WS Claim Vol A',
    });
    const volB = await seedUser({
      role: UserRole.VOLUNTEER,
      name: 'WS Claim Vol B',
    });

    const donation = await donationRepo.save(
      donationRepo.create({
        name: 'WS Split Delivery',
        donorName: donor.name,
        foodType: 'cooked',
        quantity: 20,
        claimedQuantity: 20,
        unit: 'kg',
        preparationTime: new Date(Date.now() - 600_000).toISOString(),
        expiryTime: new Date(Date.now() + 4 * 3600_000),
        status: DonationStatus.FULLY_CLAIMED,
        donorId: donor.id,
      }),
    );
    createdDonationIds.push(donation.id);

    const claimA = await claimRepo.save(
      claimRepo.create({
        donationId: donation.id,
        ngoId: ngoA.id,
        volunteerId: volA.id,
        quantity: 10,
        status: DonationClaimStatus.PICKED_UP,
        claimedAt: new Date(),
      }),
    );
    const claimB = await claimRepo.save(
      claimRepo.create({
        donationId: donation.id,
        ngoId: ngoB.id,
        volunteerId: volB.id,
        quantity: 10,
        status: DonationClaimStatus.PICKED_UP,
        claimedAt: new Date(),
      }),
    );

    const ngoASock = await connectSocket(baseUrl, signToken(ngoA));
    const ngoBSock = await connectSocket(baseUrl, signToken(ngoB));
    const volASock = await connectSocket(baseUrl, signToken(volA));
    activeSockets.push(ngoASock, ngoBSock, volASock);

    const ngoALoc: any[] = [];
    const ngoBLoc: any[] = [];
    ngoASock.on(`volunteer.location.${claimA.id}`, (p) => ngoALoc.push(p));
    ngoBSock.on(`volunteer.location.${claimA.id}`, (p) => ngoBLoc.push(p));
    ngoBSock.on(`volunteer.location.${donation.id}`, (p) => ngoBLoc.push(p));

    // Vol A cannot spoof location for Claim B
    volASock.emit('volunteer.shareLocation', {
      claimId: claimB.id,
      lat: 12.91,
      lng: 77.61,
    });

    // Vol A shares location for Claim A -> ONLY donor & NGO A receive it; NGO B does NOT
    volASock.emit('volunteer.shareLocation', {
      claimId: claimA.id,
      lat: 12.95,
      lng: 77.62,
    });

    await new Promise((r) => setTimeout(r, 300));
    expect(ngoALoc).toHaveLength(1);
    expect(ngoALoc[0].claimId).toBe(claimA.id);
    expect(ngoBLoc).toHaveLength(0);
  }, 20_000);
});
