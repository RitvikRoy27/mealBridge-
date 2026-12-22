import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { WsException } from '@nestjs/websockets';
import { EventsGateway } from './events.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { User, UserRole } from '../auth/entities/user.entity';
import {
  Donation,
  DonationStatus,
} from '../donations/entities/donation.entity';

describe('EventsGateway Unit Tests', () => {
  let gateway: EventsGateway;
  let logSpy: jest.Mock;
  let warnSpy: jest.Mock;

  const mockUsersRepo = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(),
  };

  const mockDonationsRepo = {
    findOne: jest.fn(),
  };

  const mockJwtService = {
    verifyAsync: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn().mockReturnValue('test-jwt-secret'),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EventsGateway,
        {
          provide: NotificationsService,
          useValue: {
            create: jest.fn(),
            createForAllUsers: jest.fn(),
          },
        },
        {
          provide: getRepositoryToken(User),
          useValue: mockUsersRepo,
        },
        {
          provide: getRepositoryToken(Donation),
          useValue: mockDonationsRepo,
        },
        {
          provide: JwtService,
          useValue: mockJwtService,
        },
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
      ],
    }).compile();

    gateway = module.get<EventsGateway>(EventsGateway);
    logSpy = jest.fn();
    warnSpy = jest.fn();
    (gateway as any).logger = { log: logSpy, warn: warnSpy };
    (gateway as any).server = {
      emit: jest.fn(),
      to: jest.fn().mockReturnThis(),
      use: jest.fn(),
    };
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(gateway).toBeDefined();
  });

  it('should register handshake middleware and log when gateway initializes', () => {
    gateway.afterInit();

    expect(logSpy).toHaveBeenCalledWith('Init');
    expect((gateway as any).server.use).toHaveBeenCalledTimes(1);
  });

  it('should accept valid authenticated JWT connection and join user/role rooms', async () => {
    mockJwtService.verifyAsync.mockResolvedValueOnce({ sub: 'vol-1' });
    mockUsersRepo.findOne.mockResolvedValueOnce({
      id: 'vol-1',
      email: 'vol@test.com',
      role: UserRole.VOLUNTEER,
      isActive: true,
    });

    const client = {
      id: 'socket-1',
      handshake: { auth: { token: 'valid.jwt.token' }, headers: {} },
      data: {},
      join: jest.fn().mockResolvedValue(undefined),
      emit: jest.fn(),
      disconnect: jest.fn(),
    } as any;

    await gateway.handleConnection(client);

    expect(client.data.user).toEqual({
      userId: 'vol-1',
      email: 'vol@test.com',
      role: UserRole.VOLUNTEER,
    });
    expect(client.join).toHaveBeenCalledWith('user:vol-1');
    expect(client.join).toHaveBeenCalledWith('role:VOLUNTEER');
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('should reject missing/invalid JWT or inactive user on connection', async () => {
    const unauthClient = {
      id: 'socket-no-auth',
      handshake: { auth: {}, headers: {} },
      emit: jest.fn(),
      disconnect: jest.fn(),
    } as any;

    await gateway.handleConnection(unauthClient);
    expect(unauthClient.emit).toHaveBeenCalledWith('error', {
      message: 'Unauthorized',
    });
    expect(unauthClient.disconnect).toHaveBeenCalledWith(true);

    // Inactive user
    mockJwtService.verifyAsync.mockResolvedValueOnce({ sub: 'u-inactive' });
    mockUsersRepo.findOne.mockResolvedValueOnce({
      id: 'u-inactive',
      role: UserRole.VOLUNTEER,
      isActive: false,
    });

    const inactiveClient = {
      id: 'socket-inactive',
      handshake: { auth: { token: 'valid-but-inactive' }, headers: {} },
      emit: jest.fn(),
      disconnect: jest.fn(),
    } as any;

    await gateway.handleConnection(inactiveClient);
    expect(inactiveClient.disconnect).toHaveBeenCalledWith(true);
  });

  it('should authorize volunteer.shareLocation and emit only to delivery participant rooms', async () => {
    mockUsersRepo.findOne.mockResolvedValueOnce({
      id: 'vol-1',
      role: UserRole.VOLUNTEER,
      isActive: true,
    });
    mockDonationsRepo.findOne.mockResolvedValueOnce({
      id: 'don-1',
      donorId: 'donor-1',
      claimedById: 'ngo-1',
      volunteerId: 'vol-1',
      status: DonationStatus.PICKED_UP,
    });

    const client = {
      id: 'socket-vol',
      data: { user: { userId: 'vol-1', role: UserRole.VOLUNTEER } },
      emit: jest.fn(),
    } as any;

    await gateway.handleShareLocation(client, {
      volunteerId: 'vol-1',
      donationId: 'don-1',
      lat: 12.9716,
      lng: 77.5946,
    });

    expect((gateway as any).server.to).toHaveBeenCalledWith([
      'user:donor-1',
      'user:ngo-1',
      'user:vol-1',
      'role:ADMIN',
    ]);
    expect((gateway as any).server.emit).toHaveBeenCalledWith(
      'volunteer.location.don-1',
      expect.objectContaining({
        volunteerId: 'vol-1',
        donationId: 'don-1',
        lat: 12.9716,
        lng: 77.5946,
      }),
    );
  });

  it('should reject volunteer impersonation and unassigned volunteer location updates', async () => {
    const client = {
      id: 'socket-vol',
      data: { user: { userId: 'vol-1', role: UserRole.VOLUNTEER } },
      emit: jest.fn(),
    } as any;

    mockUsersRepo.findOne.mockResolvedValueOnce({
      id: 'vol-1',
      role: UserRole.VOLUNTEER,
      isActive: true,
    });
    await expect(
      gateway.handleShareLocation(client, {
        volunteerId: 'vol-2',
        donationId: 'don-1',
        lat: 12.97,
        lng: 77.59,
      }),
    ).rejects.toThrow(WsException);

    mockUsersRepo.findOne.mockResolvedValueOnce({
      id: 'vol-1',
      role: UserRole.VOLUNTEER,
      isActive: true,
    });
    mockDonationsRepo.findOne.mockResolvedValueOnce({
      id: 'don-1',
      volunteerId: 'vol-other',
      status: DonationStatus.CLAIMED,
    });
    await expect(
      gateway.handleShareLocation(client, {
        donationId: 'don-1',
        lat: 12.97,
        lng: 77.59,
      }),
    ).rejects.toThrow(WsException);
  });

  it('should log client disconnection', () => {
    const client = { id: 'socket-2' } as any;

    gateway.handleDisconnect(client);

    expect(logSpy).toHaveBeenCalledWith('Client disconnected: socket-2');
  });

  it('should emit donation.created event', () => {
    const payload = {
      id: 'donation-1',
      quantity: 10,
      latitude: 12.9716,
      longitude: 77.5946,
      address: 'MG Road',
    };
    const emitSpy = (gateway as any).server.emit as jest.Mock;

    gateway.emitDonationCreated(payload);

    expect(emitSpy).toHaveBeenCalledWith(
      'donation.created',
      expect.objectContaining({
        id: 'donation-1',
        location: {
          lat: 12.9716,
          lng: 77.5946,
          address: 'MG Road',
        },
      }),
    );
  });

  it('should emit donation.claimed event', () => {
    const donation = {
      id: 'donation-2',
      claimedById: 'ngo-1',
      status: 'CLAIMED',
    };
    const emitSpy = (gateway as any).server.emit as jest.Mock;

    gateway.emitDonationClaimed(donation);

    expect(emitSpy).toHaveBeenCalledWith('donation.claimed', {
      donationId: 'donation-2',
      claimedBy: 'ngo-1',
      status: 'CLAIMED',
    });
  });
});
