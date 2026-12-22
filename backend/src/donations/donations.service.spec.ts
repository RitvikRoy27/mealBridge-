import { Test, TestingModule } from '@nestjs/testing';
import { DonationsService } from './donations.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Donation, DonationStatus } from './entities/donation.entity';
import {
  DonationClaim,
  DonationClaimStatus,
} from './entities/donation-claim.entity';
import { User, UserRole } from '../auth/entities/user.entity';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { EventsGateway } from '../events/events.gateway';
import { RedisService } from '../common/redis.service';

// 1. Create a SHARED mock for QueryBuilder
const mockQueryBuilder: any = {
  select: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  andWhere: jest.fn().mockReturnThis(),
  addSelect: jest.fn().mockReturnThis(),
  having: jest.fn().mockReturnThis(),
  setParameters: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  addOrderBy: jest.fn().mockReturnThis(),
  offset: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  setLock: jest.fn().mockReturnThis(),
  setOnLocked: jest.fn().mockReturnThis(),
  clone: jest.fn(() => mockQueryBuilder),
  getCount: jest.fn().mockResolvedValue(1),
  getMany: jest.fn().mockResolvedValue([]),
  getRawMany: jest.fn().mockResolvedValue([]),
};

const mockClaimRepo = {
  create: jest.fn((data: any) => ({ id: 'claim-gen-1', ...data })),
  find: jest.fn().mockResolvedValue([]),
  findOne: jest.fn(),
  findAndCount: jest.fn().mockResolvedValue([[], 0]),
  save: jest.fn((e: any) => Promise.resolve(e)),
  count: jest.fn().mockResolvedValue(0),
};

const mockEntityManager = {
  findOne: jest.fn(),
  find: jest.fn(),
  save: jest.fn(),
  create: jest.fn((_entity: any, data: any) => data),
  getRepository: jest.fn(() => mockClaimRepo),
  createQueryBuilder: jest.fn(() => mockQueryBuilder),
};

const mockDonationRepo = {
  create: jest.fn(),
  save: jest.fn(),
  find: jest.fn(),
  findOne: jest.fn(),
  findAndCount: jest.fn().mockResolvedValue([[], 0]),
  manager: {
    query: jest.fn().mockResolvedValue([]),
    getRepository: jest.fn(() => mockClaimRepo),
    transaction: jest.fn((cb: any) => cb(mockEntityManager)),
  },
  // 2. Return the SAME object every time
  createQueryBuilder: jest.fn(() => mockQueryBuilder),
};

const mockUserRepo = {
  findOne: jest.fn(),
  find: jest.fn(),
  save: jest.fn(),
};

const mockCacheManager = {
  get: jest.fn(),
  set: jest.fn(),
  clear: jest.fn(),
  reset: jest.fn(),
};

const mockEventsGateway = {
  emitDonationCreated: jest.fn(),
  emitDonationClaimed: jest.fn(),
  emitDonationCancelled: jest.fn(),
  emitVolunteerAssigned: jest.fn(),
  emitNotification: jest.fn(),
};

const mockRedisService = {
  getJson: jest.fn().mockResolvedValue(null),
  setJson: jest.fn().mockResolvedValue(undefined),
  getNamespaceVersion: jest.fn().mockResolvedValue('1'),
  bumpNamespaceVersion: jest.fn().mockResolvedValue(undefined),
  deleteKeysByPattern: jest.fn(),
  deleteKey: jest.fn(),
};

describe('DonationsService Unit Tests', () => {
  let service: DonationsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DonationsService,
        { provide: getRepositoryToken(Donation), useValue: mockDonationRepo },
        { provide: getRepositoryToken(DonationClaim), useValue: mockClaimRepo },
        { provide: getRepositoryToken(User), useValue: mockUserRepo },
        { provide: CACHE_MANAGER, useValue: mockCacheManager },
        { provide: EventsGateway, useValue: mockEventsGateway },
        { provide: RedisService, useValue: mockRedisService },
      ],
    }).compile();

    service = module.get<DonationsService>(DonationsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    mockQueryBuilder.getMany.mockResolvedValue([]);
    mockQueryBuilder.getRawMany.mockResolvedValue([]);
    mockClaimRepo.find.mockResolvedValue([]);
  });

  // --- TEST SUITE 1: FOOD SAFETY LOGIC ---
  describe('create (Food Safety)', () => {
    it('should block expired food', async () => {
      const pastDate = new Date(Date.now() - 10000).toISOString();
      const dto = {
        name: 'Old Milk',
        foodType: 'packaged',
        quantity: 1,
        expiryTime: pastDate,
        preparationTime: new Date().toISOString(),
      };
      await expect(service.create(dto as any, 'donor1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should enforce 2-hour rule for High Risk (Cooked) food', async () => {
      const oneHourFromNow = new Date(Date.now() + 3600 * 1000).toISOString();
      const dto = {
        name: 'Chicken Curry',
        foodType: 'cooked',
        quantity: 5,
        expiryTime: oneHourFromNow,
        preparationTime: new Date().toISOString(),
      };
      await expect(service.create(dto as any, 'donor1')).rejects.toThrow(
        /High-risk food/,
      );
    });

    it('should accept valid food', async () => {
      const validDate = new Date(Date.now() + 7200 * 1000).toISOString();
      const dto = {
        name: 'Bread',
        foodType: 'bakery',
        quantity: 10,
        expiryTime: validDate,
        preparationTime: new Date().toISOString(),
      };
      mockEntityManager.findOne.mockResolvedValueOnce({
        id: 'donor1',
        name: 'Bakery One',
        role: UserRole.DONOR,
        isActive: true,
        karmaPoints: 0,
        badges: [],
      });
      mockDonationRepo.create.mockReturnValue({
        ...dto,
        donorName: 'Bakery One',
        status: DonationStatus.AVAILABLE,
      });
      mockEntityManager.save
        .mockResolvedValueOnce({
          id: 'd1',
          ...dto,
          donorName: 'Bakery One',
          status: DonationStatus.AVAILABLE,
        })
        .mockResolvedValueOnce({
          id: 'donor1',
          name: 'Bakery One',
          role: UserRole.DONOR,
          karmaPoints: 10,
          badges: [],
        });

      const result = await service.create(dto as any, 'donor1');
      expect(result.status).toBe(DonationStatus.AVAILABLE);
      expect(result.donorName).toBe('Bakery One');
      expect(mockEventsGateway.emitDonationCreated).toHaveBeenCalledTimes(1);
    });

    it('should reject non-donor and inactive accounts from creating donations', async () => {
      const validDate = new Date(Date.now() + 7200 * 1000).toISOString();
      const dto = {
        name: 'Bread',
        foodType: 'bakery',
        quantity: 10,
        expiryTime: validDate,
        preparationTime: new Date().toISOString(),
      };

      mockEntityManager.findOne.mockResolvedValueOnce({
        id: 'ngo1',
        role: UserRole.NGO,
        isActive: true,
      });
      await expect(service.create(dto as any, 'ngo1')).rejects.toThrow(
        ForbiddenException,
      );

      mockEntityManager.findOne.mockResolvedValueOnce({
        id: 'donor-inactive',
        role: UserRole.DONOR,
        isActive: false,
      });
      await expect(
        service.create(dto as any, 'donor-inactive'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should NOT emit events or clear cache when create transaction fails', async () => {
      const validDate = new Date(Date.now() + 7200 * 1000).toISOString();
      const dto = {
        name: 'Bread',
        foodType: 'bakery',
        quantity: 10,
        expiryTime: validDate,
        preparationTime: new Date().toISOString(),
      };
      mockEntityManager.findOne.mockResolvedValueOnce({
        id: 'donor1',
        name: 'Donor One',
        role: UserRole.DONOR,
        isActive: true,
        karmaPoints: 0,
        badges: [],
      });
      mockDonationRepo.create.mockReturnValue(dto);
      mockEntityManager.save.mockRejectedValueOnce(new Error('DB failure'));

      await expect(service.create(dto as any, 'donor1')).rejects.toThrow(
        'DB failure',
      );
      expect(mockEventsGateway.emitDonationCreated).not.toHaveBeenCalled();
      expect(mockEventsGateway.emitNotification).not.toHaveBeenCalled();
      expect(mockCacheManager.clear).not.toHaveBeenCalled();
    });
  });

  // --- TEST SUITE 2: NGO CLAIMING & CAPACITY ---
  describe('claim (Capacity Logic)', () => {
    it('should fail if user is NOT an NGO', async () => {
      mockEntityManager.findOne
        .mockResolvedValueOnce({ id: 'd1', status: DonationStatus.AVAILABLE })
        .mockResolvedValueOnce({ id: 'u1', role: UserRole.DONOR });
      await expect(service.claim('d1', {} as any, 'u1')).rejects.toThrow(
        /Only NGOs/,
      );
    });

    it('should allow NGO to claim donations without capacity restrictions and lock donation & NGO rows', async () => {
      const donation = {
        id: 'd1',
        name: 'Rice',
        quantity: 500,
        latitude: 12.97,
        longitude: 77.59,
        status: DonationStatus.AVAILABLE,
      };
      const ngo = {
        id: 'u1',
        role: UserRole.NGO,
        isVerified: true,
      };
      const volunteer = {
        id: 'vol-nearest',
        role: UserRole.VOLUNTEER,
        isAvailable: true,
        isActive: true,
        latitude: 12.971,
        longitude: 77.591,
      };
      mockEntityManager.findOne
        .mockResolvedValueOnce(donation)
        .mockResolvedValueOnce(ngo);
      mockEntityManager.find.mockResolvedValueOnce([volunteer]);
      mockEntityManager.save.mockImplementation((entity) =>
        Promise.resolve(entity),
      );

      const estimatedPickupTime = '2026-12-20T15:00:00.000Z';
      const result = await service.claim('d1', { estimatedPickupTime }, 'u1');
      expect(result.status).toBe(DonationStatus.FULLY_CLAIMED);
      expect(result.volunteerId).toBe('vol-nearest');
      expect(result.claimedAt).toBeInstanceOf(Date);
      expect(result.estimatedPickupTime).toEqual(new Date(estimatedPickupTime));
      expect(mockEntityManager.findOne).toHaveBeenNthCalledWith(1, Donation, {
        where: { id: 'd1' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(mockEntityManager.findOne).toHaveBeenNthCalledWith(2, User, {
        where: { id: 'u1' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(mockEventsGateway.emitVolunteerAssigned).toHaveBeenCalledTimes(1);
      expect(mockEventsGateway.emitDonationClaimed).toHaveBeenCalledTimes(1);
    });

    it('should support partial claiming via createClaim and reject invalid/overclaiming requests', async () => {
      const donation = {
        id: 'd-partial',
        name: 'Bulk Grain',
        unit: 'kg',
        quantity: 100,
        claimedQuantity: 0,
        status: DonationStatus.AVAILABLE,
      };
      const ngoA = { id: 'ngo-a', role: UserRole.NGO, isVerified: true };

      mockEntityManager.findOne
        .mockResolvedValueOnce({ ...donation })
        .mockResolvedValueOnce({ ...ngoA });
      mockQueryBuilder.getMany.mockResolvedValueOnce([]);
      mockEntityManager.find.mockResolvedValueOnce([]);
      mockEntityManager.save.mockImplementation((entity) =>
        Promise.resolve(entity),
      );

      const partial = await service.createClaim(
        'd-partial',
        { quantity: 30 },
        'ngo-a',
      );
      expect(partial.quantity).toBe(30);
      expect(partial.status).toBe(DonationClaimStatus.CLAIMED);
      expect(partial.donation.status).toBe(DonationStatus.PARTIALLY_CLAIMED);
      expect(partial.donation.claimedQuantity).toBe(30);
      expect((partial.donation as any).remainingQuantity).toBe(70);

      // Zero / negative rejected with BadRequestException
      await expect(
        service.createClaim('d-partial', { quantity: 0 }, 'ngo-a'),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.createClaim('d-partial', { quantity: -10 }, 'ngo-a'),
      ).rejects.toThrow(BadRequestException);

      // Exceeding remaining quantity rejected with ConflictException
      mockEntityManager.findOne
        .mockResolvedValueOnce({ ...donation })
        .mockResolvedValueOnce({
          id: 'ngo-b',
          role: UserRole.NGO,
          isVerified: true,
        });
      mockQueryBuilder.getMany.mockResolvedValueOnce([
        {
          id: 'c1',
          ngoId: 'ngo-a',
          quantity: 80,
          status: DonationClaimStatus.CLAIMED,
        },
      ]);
      await expect(
        service.createClaim('d-partial', { quantity: 25 }, 'ngo-b'),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ConflictException when donation is already fully claimed', async () => {
      mockEntityManager.findOne
        .mockResolvedValueOnce({
          id: 'd1',
          quantity: 10,
          status: DonationStatus.FULLY_CLAIMED,
          claimedById: 'other-ngo',
        })
        .mockResolvedValueOnce({
          id: 'u1',
          role: UserRole.NGO,
          isVerified: true,
        });
      mockQueryBuilder.getMany.mockResolvedValueOnce([
        {
          id: 'c1',
          ngoId: 'other-ngo',
          quantity: 10,
          status: DonationClaimStatus.CLAIMED,
        },
      ]);

      await expect(service.claim('d1', {} as any, 'u1')).rejects.toThrow(
        ConflictException,
      );
      expect(mockEventsGateway.emitDonationClaimed).not.toHaveBeenCalled();
      expect(mockEventsGateway.emitNotification).not.toHaveBeenCalled();
    });

    it('should reject invalid or non-positive donation quantities cleanly', async () => {
      const donation = {
        id: 'd-zero',
        name: 'Fruit Box',
        quantity: '0' as any,
        unit: 'kg',
        status: DonationStatus.AVAILABLE,
      };
      const ngo = {
        id: 'u-dec',
        role: UserRole.NGO,
        isVerified: true,
      };
      mockEntityManager.findOne
        .mockResolvedValueOnce(donation)
        .mockResolvedValueOnce(ngo);

      await expect(service.claim('d-zero', {}, 'u-dec')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should emit NO events or cache clears if claim transaction save fails', async () => {
      const donation = {
        id: 'd-fail',
        name: 'Pasta',
        quantity: 5,
        status: DonationStatus.AVAILABLE,
      };
      const ngo = {
        id: 'u1',
        role: UserRole.NGO,
        isVerified: true,
      };
      mockEntityManager.findOne
        .mockResolvedValueOnce(donation)
        .mockResolvedValueOnce(ngo);
      mockQueryBuilder.getMany.mockResolvedValueOnce([]);
      mockEntityManager.find.mockResolvedValueOnce([
        { id: 'vol-1', role: UserRole.VOLUNTEER, isAvailable: true },
      ]);
      mockEntityManager.save.mockRejectedValueOnce(new Error('Commit failure'));

      await expect(service.claim('d-fail', {}, 'u1')).rejects.toThrow(
        'Commit failure',
      );
      expect(mockEventsGateway.emitVolunteerAssigned).not.toHaveBeenCalled();
      expect(mockEventsGateway.emitDonationClaimed).not.toHaveBeenCalled();
      expect(mockEventsGateway.emitNotification).not.toHaveBeenCalled();
      expect(mockCacheManager.clear).not.toHaveBeenCalled();
    });
  });

  // --- TEST SUITE 3: STRICT STATE MACHINE & ROLE AUTHORIZATION ---
  describe('updateStatus (State Machine & Role Auth)', () => {
    it('should allow assigned Volunteer to mark CLAIMED -> PICKED_UP and PICKED_UP -> DELIVERED', async () => {
      const donation = {
        id: 'd1',
        status: DonationStatus.FULLY_CLAIMED,
        claimedById: 'ngo1',
        donorId: 'donor1',
        volunteerId: 'vol1',
        quantity: 10,
      };
      const claim = {
        id: 'c1',
        donationId: 'd1',
        ngoId: 'ngo1',
        volunteerId: 'vol1',
        quantity: 10,
        status: DonationClaimStatus.CLAIMED,
        claimedAt: new Date(),
      };
      const volunteer = {
        id: 'vol1',
        role: UserRole.VOLUNTEER,
        isActive: true,
        karmaPoints: 0,
        badges: [],
      };
      const ngo = {
        id: 'ngo1',
        role: UserRole.NGO,
        karmaPoints: 0,
        badges: [],
      };
      const donor = {
        id: 'donor1',
        role: UserRole.DONOR,
        karmaPoints: 0,
        badges: [],
      };

      // updateStatus (legacy wrapper) looks up user + claims, then calls updateClaimStatus
      mockClaimRepo.find.mockResolvedValueOnce([{ ...claim }]);
      mockUserRepo.findOne.mockResolvedValueOnce({ ...volunteer });
      mockClaimRepo.findOne.mockResolvedValueOnce({
        id: 'c1',
        donationId: 'd1',
      });
      mockEntityManager.findOne.mockImplementation(
        async (entity: any, opts: any) => {
          if (entity === Donation) return { ...donation };
          const id = opts?.where?.id;
          if (id === 'vol1') return { ...volunteer };
          if (id === 'ngo1') return { ...ngo };
          if (id === 'donor1') return { ...donor };
          return null;
        },
      );
      mockQueryBuilder.getMany.mockResolvedValueOnce([{ ...claim }]);
      mockEntityManager.save.mockImplementation((e) => Promise.resolve(e));

      const pickedUp = await service.updateStatus(
        'd1',
        DonationStatus.PICKED_UP,
        'vol1',
      );
      expect(pickedUp.pickedUpQuantity).toBe(10);

      mockClaimRepo.find.mockResolvedValueOnce([
        {
          ...claim,
          status: DonationClaimStatus.PICKED_UP,
          pickedUpAt: new Date(),
        },
      ]);
      mockUserRepo.findOne.mockResolvedValueOnce({ ...volunteer });
      mockClaimRepo.findOne.mockResolvedValueOnce({
        id: 'c1',
        donationId: 'd1',
      });
      mockQueryBuilder.getMany.mockResolvedValueOnce([
        {
          ...claim,
          status: DonationClaimStatus.PICKED_UP,
          pickedUpAt: new Date(),
        },
      ]);

      const delivered = await service.updateStatus(
        'd1',
        DonationStatus.DELIVERED,
        'vol1',
      );
      expect(delivered.status).toBe(DonationStatus.DELIVERED);
      expect(delivered.deliveredAt).toBeInstanceOf(Date);
    });

    it('should keep donation PARTIALLY_DELIVERED when one claim delivers while another claim stays pending', async () => {
      const donation = {
        id: 'd-multi',
        quantity: 100,
        status: DonationStatus.FULLY_CLAIMED,
        donorId: 'donor1',
      };
      const claimA = {
        id: 'c-a',
        donationId: 'd-multi',
        ngoId: 'ngo1',
        volunteerId: 'vol1',
        quantity: 40,
        status: DonationClaimStatus.PICKED_UP,
        claimedAt: new Date(),
      };
      const claimB = {
        id: 'c-b',
        donationId: 'd-multi',
        ngoId: 'ngo2',
        volunteerId: 'vol2',
        quantity: 60,
        status: DonationClaimStatus.CLAIMED,
        claimedAt: new Date(),
      };

      mockClaimRepo.findOne.mockResolvedValueOnce({
        id: 'c-a',
        donationId: 'd-multi',
      });
      mockEntityManager.findOne.mockImplementation(
        async (entity: any, opts: any) => {
          if (entity === Donation) return { ...donation };
          if (opts?.where?.id === 'vol1')
            return {
              id: 'vol1',
              role: UserRole.VOLUNTEER,
              isActive: true,
              karmaPoints: 0,
              badges: [],
            };
          if (opts?.where?.id === 'ngo1')
            return {
              id: 'ngo1',
              role: UserRole.NGO,
              karmaPoints: 0,
              badges: [],
            };
          if (opts?.where?.id === 'donor1')
            return {
              id: 'donor1',
              role: UserRole.DONOR,
              karmaPoints: 0,
              badges: [],
            };
          return null;
        },
      );
      mockQueryBuilder.getMany.mockResolvedValueOnce([claimA, claimB]);
      mockEntityManager.save.mockImplementation((e) => Promise.resolve(e));

      const res: any = await service.updateClaimStatus(
        'c-a',
        DonationClaimStatus.DELIVERED,
        'vol1',
      );
      expect(res.status).toBe(DonationClaimStatus.DELIVERED);
      expect(res.donation.status).toBe(DonationStatus.PARTIALLY_DELIVERED);
      expect(res.donation.deliveredQuantity).toBe(40);
    });

    it('should reject unassigned or different volunteer trying to pick up or deliver', async () => {
      mockClaimRepo.findOne
        .mockResolvedValueOnce({ id: 'c1', donationId: 'd1' })
        .mockResolvedValueOnce({ id: 'c2', donationId: 'd2' });

      mockEntityManager.findOne.mockImplementation(
        async (entity: any, opts: any) => {
          if (entity === Donation)
            return {
              id: opts?.where?.id || 'd1',
              donorId: 'donor1',
              quantity: 10,
            };
          if (opts?.where?.id === 'vol1')
            return { id: 'vol1', role: UserRole.VOLUNTEER, isActive: true };
          return { id: opts?.where?.id, role: UserRole.NGO, isActive: true };
        },
      );
      mockQueryBuilder.getMany
        .mockResolvedValueOnce([
          {
            id: 'c1',
            donationId: 'd1',
            ngoId: 'ngo1',
            volunteerId: null,
            quantity: 10,
            status: DonationClaimStatus.CLAIMED,
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'c2',
            donationId: 'd2',
            ngoId: 'ngo1',
            volunteerId: 'vol-other',
            quantity: 10,
            status: DonationClaimStatus.PICKED_UP,
          },
        ]);

      await expect(
        service.updateClaimStatus('c1', DonationClaimStatus.PICKED_UP, 'vol1'),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        service.updateClaimStatus('c2', DonationClaimStatus.DELIVERED, 'vol1'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should fail if unauthorized user tries to update', async () => {
      mockClaimRepo.findOne.mockResolvedValueOnce({
        id: 'c1',
        donationId: 'd1',
      });
      mockEntityManager.findOne.mockImplementation(
        async (entity: any, opts: any) => {
          if (entity === Donation)
            return { id: 'd1', donorId: 'donor-owner', quantity: 10 };
          return { id: opts?.where?.id, role: UserRole.DONOR, isActive: true };
        },
      );
      mockQueryBuilder.getMany.mockResolvedValueOnce([
        {
          id: 'c1',
          donationId: 'd1',
          ngoId: 'ngo1',
          volunteerId: 'vol1',
          quantity: 10,
          status: DonationClaimStatus.CLAIMED,
        },
      ]);

      await expect(
        service.updateClaimStatus(
          'c1',
          DonationClaimStatus.PICKED_UP,
          'rando1',
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should block Donor and NGO from marking PICKED_UP or DELIVERED', async () => {
      mockClaimRepo.findOne
        .mockResolvedValueOnce({ id: 'c1', donationId: 'd1' })
        .mockResolvedValueOnce({ id: 'c1', donationId: 'd1' });
      mockEntityManager.findOne.mockImplementation(
        async (entity: any, opts: any) => {
          if (entity === Donation)
            return { id: 'd1', donorId: 'donor1', quantity: 10 };
          if (opts?.where?.id === 'donor1')
            return { id: 'donor1', role: UserRole.DONOR, isActive: true };
          return {
            id: opts?.where?.id,
            role: UserRole.NGO,
            isVerified: true,
            isActive: true,
          };
        },
      );
      mockQueryBuilder.getMany
        .mockResolvedValueOnce([
          {
            id: 'c1',
            donationId: 'd1',
            ngoId: 'ngo1',
            volunteerId: 'vol1',
            quantity: 10,
            status: DonationClaimStatus.PICKED_UP,
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'c1',
            donationId: 'd1',
            ngoId: 'ngo1',
            volunteerId: 'vol1',
            quantity: 10,
            status: DonationClaimStatus.CLAIMED,
          },
        ]);

      await expect(
        service.updateClaimStatus(
          'c1',
          DonationClaimStatus.DELIVERED,
          'donor1',
        ),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.updateClaimStatus('c1', DonationClaimStatus.PICKED_UP, 'ngo1'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should block Volunteer from cancelling claims and reject invalid/terminal state transitions', async () => {
      mockClaimRepo.findOne
        .mockResolvedValueOnce({ id: 'c1', donationId: 'd1' })
        .mockResolvedValueOnce({ id: 'c2', donationId: 'd2' })
        .mockResolvedValueOnce({ id: 'c3', donationId: 'd3' });

      mockEntityManager.findOne.mockImplementation(
        async (entity: any, opts: any) => {
          if (entity === Donation)
            return {
              id: opts?.where?.id || 'd1',
              donorId: 'donor1',
              quantity: 10,
              status:
                opts?.where?.id === 'd3'
                  ? DonationStatus.EXPIRED
                  : DonationStatus.FULLY_CLAIMED,
            };
          return {
            id: opts?.where?.id,
            role: UserRole.VOLUNTEER,
            isActive: true,
          };
        },
      );
      mockQueryBuilder.getMany
        .mockResolvedValueOnce([
          {
            id: 'c1',
            donationId: 'd1',
            ngoId: 'ngo1',
            volunteerId: 'vol1',
            quantity: 10,
            status: DonationClaimStatus.CLAIMED,
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'c2',
            donationId: 'd2',
            ngoId: 'ngo1',
            volunteerId: 'vol1',
            quantity: 10,
            status: DonationClaimStatus.CLAIMED,
          },
        ])
        .mockResolvedValueOnce([
          {
            id: 'c3',
            donationId: 'd3',
            ngoId: 'ngo1',
            volunteerId: 'vol1',
            quantity: 10,
            status: DonationClaimStatus.EXPIRED,
          },
        ]);

      await expect(service.cancelClaim('c1', 'vol1')).rejects.toThrow(
        ForbiddenException,
      );

      // Skipping PICKED_UP (CLAIMED -> DELIVERED) -> BadRequestException
      await expect(
        service.updateClaimStatus('c2', DonationClaimStatus.DELIVERED, 'vol1'),
      ).rejects.toThrow(BadRequestException);

      // Terminal state EXPIRED -> BadRequestException
      await expect(
        service.updateClaimStatus('c3', DonationClaimStatus.PICKED_UP, 'vol1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should allow claiming NGO to release CLAIMED -> AVAILABLE once and block Admin direct updateStatus', async () => {
      const donation = {
        id: 'd1',
        status: DonationStatus.FULLY_CLAIMED,
        donorId: 'donor1',
        claimedById: 'ngo1',
        volunteerId: 'vol1',
        claimedAt: new Date(),
        estimatedPickupTime: new Date(),
        quantity: 12.5,
      };
      const claim = {
        id: 'c1',
        donationId: 'd1',
        ngoId: 'ngo1',
        volunteerId: 'vol1',
        quantity: 12.5,
        status: DonationClaimStatus.CLAIMED,
        claimedAt: new Date(),
      };
      const ngo = {
        id: 'ngo1',
        role: UserRole.NGO,
        isVerified: true,
        isActive: true,
      };
      mockClaimRepo.find.mockResolvedValueOnce([{ ...claim }]);
      mockUserRepo.findOne.mockResolvedValueOnce({ ...ngo });
      mockClaimRepo.findOne.mockResolvedValueOnce({
        id: 'c1',
        donationId: 'd1',
      });
      mockEntityManager.findOne
        .mockResolvedValueOnce({ ...donation })
        .mockResolvedValueOnce({ ...ngo });
      mockQueryBuilder.getMany.mockResolvedValueOnce([{ ...claim }]);
      mockEntityManager.save.mockImplementation((e) => Promise.resolve(e));

      const released = await service.updateStatus(
        'd1',
        DonationStatus.AVAILABLE,
        'ngo1',
      );
      expect(released.status).toBe(DonationStatus.AVAILABLE);
      expect(released.claimedById).toBeNull();
      expect(released.volunteerId).toBeNull();
      expect(released.claimedAt).toBeNull();
      expect(released.estimatedPickupTime).toBeNull();

      // Admin blocked from bypassing updateStatus
      mockClaimRepo.find.mockResolvedValueOnce([{ ...claim }]);
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'admin1',
        role: UserRole.ADMIN,
        isActive: true,
      });
      await expect(
        service.updateStatus('d1', DonationStatus.AVAILABLE, 'admin1'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should sanitize sensitive donor password/email fields in getVolunteerDeliveries', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'vol1',
        role: UserRole.VOLUNTEER,
        isActive: true,
      });
      mockClaimRepo.find.mockResolvedValueOnce([
        {
          id: 'c1',
          donationId: 'd1',
          ngoId: 'ngo1',
          volunteerId: 'vol1',
          quantity: 10,
          status: DonationClaimStatus.CLAIMED,
          donation: {
            id: 'd1',
            status: DonationStatus.FULLY_CLAIMED,
            donorId: 'donor1',
            donor: {
              id: 'donor1',
              name: 'Kitchen',
              email: 'private@kitchen.com',
              password: '$2b$10$secretpasswordhash',
              phone: '9999999999',
            },
          },
          ngo: {
            id: 'ngo1',
            name: 'NGO Helper',
            email: 'ngo@private.org',
            password: '$2b$10$secretngopassword',
            phone: '8888888888',
          },
        },
      ]);

      const deliveries = await service.getVolunteerDeliveries('vol1');
      expect(deliveries).toHaveLength(1);
      expect((deliveries[0].donation.donor as any).password).toBeUndefined();
      expect((deliveries[0].donation.donor as any).email).toBeUndefined();
      expect((deliveries[0].donation.donor as any).phone).toBe('9999999999');
      expect((deliveries[0].ngo as any).password).toBeUndefined();
      expect((deliveries[0].ngo as any).email).toBeUndefined();
    });

    it('should load scoped claimedBy & volunteer in findOneById without password and handle invalid UUID', async () => {
      mockUserRepo.findOne
        .mockResolvedValueOnce({
          id: 'admin1',
          role: UserRole.ADMIN,
          isActive: true,
        })
        .mockResolvedValueOnce({
          id: 'ngo1',
          name: 'NGO Org',
          organizationName: 'Helping Hands',
          email: 'ngo@test.com',
          password: 'hashed-ngo-password',
        })
        .mockResolvedValueOnce({
          id: 'vol1',
          name: 'Courier Sam',
          phone: '+1-555-2222',
          password: 'hashed-vol-password',
        });

      mockDonationRepo.findOne.mockResolvedValueOnce({
        id: '11111111-1111-1111-1111-111111111111',
        name: 'Rice',
        status: DonationStatus.CLAIMED,
        donorId: 'donor1',
        claimedById: 'ngo1',
        volunteerId: 'vol1',
        donor: {
          id: 'donor1',
          name: 'Kitchen A',
          password: 'hashed-donor-password',
        },
      });

      const detail: any = await service.findOneById(
        '11111111-1111-1111-1111-111111111111',
        { userId: 'admin1', role: UserRole.ADMIN },
      );

      expect(detail.donor.password).toBeUndefined();
      expect(detail.claimedBy.name).toBe('NGO Org');
      expect(detail.claimedBy.password).toBeUndefined();
      expect(detail.volunteer.name).toBe('Courier Sam');
      expect(detail.volunteer.password).toBeUndefined();
      expect(mockUserRepo.find).not.toHaveBeenCalled();

      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'admin1',
        role: UserRole.ADMIN,
        isActive: true,
      });
      mockDonationRepo.findOne.mockRejectedValueOnce({ code: '22P02' });
      await expect(
        service.findOneById('bad-uuid', {
          userId: 'admin1',
          role: UserRole.ADMIN,
        }),
      ).rejects.toThrow(/Donation not found/);
    });
  });

  // --- TEST SUITE 4: GEOSPATIAL DISCOVERY, PAGINATION & REDIS CACHE-ASIDE ---
  describe('findAll (Discovery, Pagination & Cache)', () => {
    it('should query distance in meters with WHERE bounds, stable sort, and pagination when lat/lon are provided', async () => {
      mockQueryBuilder.getMany
        .mockResolvedValueOnce([]) // inline expiry sweep
        .mockResolvedValueOnce([{ id: 'geo1', name: 'Nearby Food' }]);
      mockQueryBuilder.getCount.mockResolvedValueOnce(1);

      const res = await service.findAll({
        latitude: 12.97,
        longitude: 77.59,
        radiusMeters: 5000,
        page: 1,
        limit: 10,
      });

      expect(mockDonationRepo.createQueryBuilder).toHaveBeenCalled();
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'donation.latitude IS NOT NULL AND donation.longitude IS NOT NULL',
      );
      expect(mockQueryBuilder.addSelect).toHaveBeenCalledWith(
        expect.stringContaining('6371000 * acos'),
        'distance',
      );
      expect(mockQueryBuilder.offset).toHaveBeenCalledWith(0);
      expect(mockQueryBuilder.limit).toHaveBeenCalledWith(10);
      expect(res.meta).toEqual({ total: 1, page: 1, limit: 10, totalPages: 1 });
      expect(mockRedisService.setJson).toHaveBeenCalledTimes(1);
    });

    it('should return paginated list with stable sort and cap limit at 100 when no location is provided', async () => {
      mockQueryBuilder.getMany
        .mockResolvedValueOnce([]) // inline expiry sweep
        .mockResolvedValueOnce([{ id: 'd1', name: 'No Coords Food' }]);
      mockQueryBuilder.getCount.mockResolvedValueOnce(1);

      const res = await service.findAll({ page: 2, limit: 250 });

      expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith(
        'donation.createdAt',
        'DESC',
      );
      expect(mockQueryBuilder.addOrderBy).toHaveBeenCalledWith(
        'donation.id',
        'DESC',
      );
      expect(mockQueryBuilder.offset).toHaveBeenCalledWith(100);
      expect(mockQueryBuilder.limit).toHaveBeenCalledWith(100);
      expect(res.meta).toEqual({
        total: 1,
        page: 2,
        limit: 100,
        totalPages: 1,
      });
    });

    it('should return cached response on Redis hit without hitting PostgreSQL', async () => {
      const cachedPayload = {
        data: [{ id: 'cached-1', name: 'Cached Meal' }],
        meta: { total: 1, page: 1, limit: 20, totalPages: 1 },
      };
      mockRedisService.getJson.mockResolvedValueOnce(cachedPayload);

      const res = await service.findAll();

      expect(res).toEqual(cachedPayload);
      expect(mockDonationRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('should reject partial or invalid coordinates cleanly', async () => {
      await expect(service.findAll({ latitude: 12.97 })).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.findAll({ latitude: 95, longitude: 77.59 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.findAll({
          latitude: 12.97,
          longitude: 77.59,
          radiusMeters: -5,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // --- TEST SUITE 5: CRON JOB (Transactional Auto-Expire) ---
  describe('handleExpiredDonations (Cron Job)', () => {
    it('should expire AVAILABLE/CLAIMED donations atomically and invalidate cache post-commit', async () => {
      const expiredDonations = [
        {
          id: 'd1',
          name: 'Meal 1',
          donorId: 'donor-1',
          status: DonationStatus.AVAILABLE,
          expiryTime: new Date(Date.now() - 3600000),
        },
        {
          id: 'd2',
          name: 'Meal 2',
          donorId: 'donor-2',
          claimedById: 'ngo-1',
          status: DonationStatus.CLAIMED,
          expiryTime: new Date(Date.now() - 7200000),
        },
      ];

      mockQueryBuilder.getMany
        .mockResolvedValueOnce(expiredDonations)
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([]);
      mockEntityManager.save.mockResolvedValueOnce(expiredDonations);

      const count = await service.handleExpiredDonations();

      expect(count).toBe(2);
      expect(expiredDonations[0].status).toBe(DonationStatus.EXPIRED);
      expect(expiredDonations[1].status).toBe(DonationStatus.EXPIRED);
      expect(mockQueryBuilder.setLock).toHaveBeenCalledWith(
        'pessimistic_write',
      );
      expect(mockQueryBuilder.setOnLocked).toHaveBeenCalledWith('skip_locked');
      expect(mockEntityManager.save).toHaveBeenCalledWith(expiredDonations[0]);
      expect(mockEntityManager.save).toHaveBeenCalledWith(expiredDonations[1]);
      expect(mockRedisService.bumpNamespaceVersion).toHaveBeenCalledTimes(1);
      expect(mockEventsGateway.emitNotification).toHaveBeenCalledTimes(2);
    });

    it('should do nothing when no donations are expired', async () => {
      mockQueryBuilder.getMany.mockResolvedValueOnce([]);
      mockQueryBuilder.getRawMany.mockResolvedValueOnce([]);

      const count = await service.handleExpiredDonations();

      expect(count).toBe(0);
      expect(mockEntityManager.save).not.toHaveBeenCalled();
      expect(mockEventsGateway.emitNotification).not.toHaveBeenCalled();
    });

    it('should emit NO notifications or cache clears when expiry transaction fails', async () => {
      mockQueryBuilder.getMany
        .mockResolvedValueOnce([
          {
            id: 'd1',
            status: DonationStatus.AVAILABLE,
            expiryTime: new Date(Date.now() - 3600000),
          },
        ])
        .mockResolvedValueOnce([]);
      mockEntityManager.save.mockRejectedValueOnce(new Error('Expiry TX fail'));

      await expect(service.expireOverdueDonations()).rejects.toThrow(
        'Expiry TX fail',
      );
      expect(mockEventsGateway.emitNotification).not.toHaveBeenCalled();
      expect(mockRedisService.bumpNamespaceVersion).not.toHaveBeenCalled();
    });
  });

  // --- TEST SUITE 6: CLAIM REJECTS EXPIRED FOOD ---
  describe('claim (Expiry Guard)', () => {
    it('should reject claiming a donation whose expiryTime has passed', async () => {
      const expiredDonation = {
        id: 'd1',
        status: DonationStatus.AVAILABLE,
        expiryTime: new Date(Date.now() - 60000), // expired 1 minute ago
      };
      const ngo = { id: 'u1', role: UserRole.NGO, isVerified: true };

      mockEntityManager.findOne
        .mockResolvedValueOnce(expiredDonation)
        .mockResolvedValueOnce(ngo);

      await expect(service.claim('d1', {} as any, 'u1')).rejects.toThrow(
        /expired/,
      );
    });
  });

  // --- TEST SUITE 7: DONOR CANCELLATION (PHASE 5) ---
  describe('cancelDonation (Phase 5)', () => {
    it('allows owning donor to cancel an unpicked partially claimed listing and notifies NGO & volunteer post-commit', async () => {
      const donation: any = {
        id: 'd-cancel-1',
        name: 'Warm Dal',
        quantity: 30,
        claimedQuantity: 10,
        unit: 'kg',
        status: DonationStatus.PARTIALLY_CLAIMED,
        donorId: 'donor-1',
      };
      const donor = {
        id: 'donor-1',
        role: UserRole.DONOR,
        isActive: true,
      };
      const claims: any[] = [
        {
          id: 'claim-1',
          donationId: 'd-cancel-1',
          ngoId: 'ngo-1',
          volunteerId: 'vol-1',
          quantity: 10,
          status: DonationClaimStatus.CLAIMED,
        },
      ];

      mockEntityManager.findOne
        .mockResolvedValueOnce(donation)
        .mockResolvedValueOnce(donor);
      mockQueryBuilder.getMany.mockResolvedValueOnce(claims);
      mockEntityManager.save.mockImplementation(async (entity: any) => entity);

      const res: any = await service.cancelDonation('d-cancel-1', 'donor-1');

      expect(res.status).toBe(DonationStatus.CANCELLED);
      expect(donation.cancelledAt).toBeInstanceOf(Date);
      expect(claims[0].status).toBe(DonationClaimStatus.CANCELLED);
      expect(mockRedisService.bumpNamespaceVersion).toHaveBeenCalledTimes(1);
      expect(mockEventsGateway.emitDonationCancelled).toHaveBeenCalledWith(
        expect.objectContaining({
          donationId: 'd-cancel-1',
          status: DonationStatus.CANCELLED,
          cancelledClaimIds: ['claim-1'],
        }),
      );
      expect(mockEventsGateway.emitNotification).toHaveBeenCalledTimes(2);
    });

    it('rejects cancellation once a claim has been PICKED_UP', async () => {
      const donation: any = {
        id: 'd-cancel-2',
        name: 'Picked Meals',
        quantity: 20,
        claimedQuantity: 20,
        unit: 'kg',
        status: DonationStatus.FULLY_CLAIMED,
        donorId: 'donor-1',
      };
      const donor = {
        id: 'donor-1',
        role: UserRole.DONOR,
        isActive: true,
      };

      mockEntityManager.findOne
        .mockResolvedValueOnce(donation)
        .mockResolvedValueOnce(donor);
      mockQueryBuilder.getMany.mockResolvedValueOnce([
        {
          id: 'claim-2',
          donationId: 'd-cancel-2',
          ngoId: 'ngo-1',
          volunteerId: 'vol-1',
          quantity: 20,
          status: DonationClaimStatus.PICKED_UP,
        },
      ]);

      await expect(
        service.cancelDonation('d-cancel-2', 'donor-1'),
      ).rejects.toThrow(BadRequestException);
      expect(mockRedisService.bumpNamespaceVersion).not.toHaveBeenCalled();
      expect(mockEventsGateway.emitDonationCancelled).not.toHaveBeenCalled();
    });

    it('rejects cancellation by non-owner or NGO role', async () => {
      const donation: any = {
        id: 'd-cancel-3',
        status: DonationStatus.AVAILABLE,
        donorId: 'donor-1',
      };
      const ngo = { id: 'ngo-1', role: UserRole.NGO, isActive: true };

      mockEntityManager.findOne
        .mockResolvedValueOnce(donation)
        .mockResolvedValueOnce(ngo);

      await expect(
        service.cancelDonation('d-cancel-3', 'ngo-1'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects claiming a CANCELLED donation with ConflictException', async () => {
      const donation: any = {
        id: 'd-cancel-4',
        status: DonationStatus.CANCELLED,
        quantity: 10,
        expiryTime: new Date(Date.now() + 3600_000),
      };
      const ngo = {
        id: 'ngo-1',
        role: UserRole.NGO,
        isActive: true,
        isVerified: true,
      };

      mockEntityManager.findOne
        .mockResolvedValueOnce(donation)
        .mockResolvedValueOnce(ngo);

      await expect(
        service.createClaim('d-cancel-4', { quantity: 5 }, 'ngo-1'),
      ).rejects.toThrow(ConflictException);
    });
  });

  // --- TEST SUITE 8: DONOR BLACKLISTING ENFORCEMENT ---
  describe('Donor Blacklisting Enforcement', () => {
    it('blocks blacklisted donors from creating new donations or cancelling listings directly', async () => {
      const blacklistedDonor = {
        id: 'donor-bl-1',
        role: UserRole.DONOR,
        isActive: true,
        isBlacklisted: true,
      };

      mockEntityManager.findOne.mockResolvedValueOnce(blacklistedDonor);

      const prepTime = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const expiryTime = new Date(
        Date.now() + 4 * 60 * 60 * 1000,
      ).toISOString();

      await expect(
        service.create(
          {
            name: 'Cooked Rice',
            donorId: 'donor-bl-1',
            donorName: 'BL Donor',
            foodType: 'cooked',
            quantity: 10,
            unit: 'kg',
            preparationTime: prepTime,
            expiryTime,
            hygiene: { keptCovered: true, containerClean: true },
          } as any,
          'donor-bl-1',
        ),
      ).rejects.toThrow(ForbiddenException);

      mockEntityManager.findOne
        .mockResolvedValueOnce({
          id: 'd-bl-1',
          donorId: 'donor-bl-1',
          status: DonationStatus.AVAILABLE,
        })
        .mockResolvedValueOnce(blacklistedDonor);

      await expect(
        service.cancelDonation('d-bl-1', 'donor-bl-1'),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
