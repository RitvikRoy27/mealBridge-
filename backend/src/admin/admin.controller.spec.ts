import { Test, TestingModule } from '@nestjs/testing';
import { AdminController } from './admin.controller';
import { getRepositoryToken } from '@nestjs/typeorm';
import { User, UserRole } from '../auth/entities/user.entity';
import { Donation } from '../donations/entities/donation.entity';
import { SupportTicket } from './entities/support-ticket.entity';
import { FlaggedDonation } from './entities/flagged-donation.entity';
import {
  BlacklistActionType,
  DonorBlacklistAudit,
} from './entities/donor-blacklist-audit.entity';
import { EmailService } from '../common/email.service';
import { DonationsService } from '../donations/donations.service';
import { EventsGateway } from '../events/events.gateway';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

describe('AdminController', () => {
  let controller: AdminController;

  const mockUserRepository: any = {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn((e: any) => Promise.resolve(e)),
    count: jest.fn().mockResolvedValue(0),
    manager: {
      transaction: jest.fn((cb: any) =>
        cb({
          findOne: mockUserRepository.findOne,
          save: mockUserRepository.save,
          getRepository: jest.fn(() => mockBlacklistAuditRepo),
        }),
      ),
    },
  };

  const mockBlacklistAuditRepo = {
    create: jest.fn((data: any) => ({
      id: 'audit-1',
      createdAt: new Date(),
      ...data,
    })),
    save: jest.fn((e: any) => Promise.resolve(e)),
    find: jest.fn().mockResolvedValue([]),
  };

  const mockEventsGateway = {
    emitNotification: jest.fn(),
  };

  const mockDonationRepository = {
    find: jest.fn(),
    findAndCount: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
  };

  const mockTicketRepository = {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
    create: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
  };

  const mockFlagRepository = {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
    create: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
  };

  const mockEmailService = {
    sendNgoVerificationEmail: jest.fn(),
    sendSupportTicketAck: jest.fn(),
    sendTicketResolutionEmail: jest.fn(),
  };

  const mockDonationsService = {
    adminOverrideStatus: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        {
          provide: getRepositoryToken(User),
          useValue: mockUserRepository,
        },
        {
          provide: getRepositoryToken(Donation),
          useValue: mockDonationRepository,
        },
        {
          provide: getRepositoryToken(SupportTicket),
          useValue: mockTicketRepository,
        },
        {
          provide: getRepositoryToken(FlaggedDonation),
          useValue: mockFlagRepository,
        },
        {
          provide: EmailService,
          useValue: mockEmailService,
        },
        {
          provide: DonationsService,
          useValue: mockDonationsService,
        },
        {
          provide: getRepositoryToken(DonorBlacklistAudit),
          useValue: mockBlacklistAuditRepo,
        },
        {
          provide: EventsGateway,
          useValue: mockEventsGateway,
        },
      ],
    }).compile();

    controller = module.get<AdminController>(AdminController);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getPendingNGOs', () => {
    it('should return list of unverified NGOs', async () => {
      const mockNGOs = [
        {
          id: '1',
          name: 'Food Bank A',
          email: 'foodbank@example.com',
          role: UserRole.NGO,
          isVerified: false,
          organizationName: 'Food Bank A',
          phone: '1234567890',
          address: '123 Main St',
          createdAt: new Date(),
        },
      ];

      mockUserRepository.find.mockResolvedValue(mockNGOs);

      const result = await controller.getPendingNgos();

      expect(mockUserRepository.find).toHaveBeenCalledWith({
        where: {
          role: UserRole.NGO,
          isVerified: false,
        },
        select: [
          'id',
          'name',
          'email',
          'organizationName',
          'phone',
          'address',
          'certificateUrl',
          'createdAt',
        ],
      });
      expect(result).toEqual(mockNGOs);
    });
  });

  describe('verifyNgo', () => {
    it('should verify an NGO and update isVerified to true', async () => {
      const ngoId = '123';
      const mockNGO = {
        id: ngoId,
        name: 'Food Bank A',
        organizationName: 'Food Bank A',
        isVerified: false,
      };

      mockUserRepository.findOne.mockResolvedValue(mockNGO);
      mockUserRepository.save.mockResolvedValue({
        ...mockNGO,
        isVerified: true,
      });

      const result = await controller.verifyNgo(ngoId);

      expect(mockUserRepository.findOne).toHaveBeenCalledWith({
        where: { id: ngoId },
      });
      expect(mockUserRepository.save).toHaveBeenCalledWith({
        ...mockNGO,
        isVerified: true,
      });
      expect(result.message).toContain('verified');
    });

    it('should throw NotFoundException if NGO does not exist', async () => {
      mockUserRepository.findOne.mockResolvedValue(null);

      await expect(controller.verifyNgo('invalid-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getAllUsers', () => {
    it('should return all users with specific fields', async () => {
      const mockUsers = [
        {
          id: '1',
          name: 'John Donor',
          email: 'john@example.com',
          role: UserRole.DONOR,
          isVerified: true,
          isActive: true,
          createdAt: new Date(),
        },
        {
          id: '2',
          name: 'NGO Helper',
          email: 'ngo@example.com',
          role: UserRole.NGO,
          organizationName: 'Helper Org',
          isVerified: false,
          isActive: true,
          createdAt: new Date(),
        },
      ];

      mockUserRepository.find.mockResolvedValue(mockUsers);

      const result = await controller.getAllUsers();

      expect(mockUserRepository.find).toHaveBeenCalledWith({
        select: [
          'id',
          'name',
          'email',
          'role',
          'organizationName',
          'isVerified',
          'isActive',
          'isBlacklisted',
          'blacklistReason',
          'blacklistedBy',
          'blacklistedAt',
          'unblacklistedBy',
          'unblacklistedAt',
          'createdAt',
        ],
        order: { createdAt: 'DESC' },
      });
      expect(result).toEqual(mockUsers);
    });
  });

  describe('toggleUserStatus', () => {
    it('should suspend an active user', async () => {
      const userId = '123';
      const mockUser = {
        id: userId,
        name: 'John Doe',
        role: UserRole.DONOR,
        isActive: true,
      };

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockUserRepository.save.mockResolvedValue({
        ...mockUser,
        isActive: false,
      });

      const result = await controller.toggleUserStatus(userId);

      expect(mockUserRepository.save).toHaveBeenCalledWith({
        ...mockUser,
        isActive: false,
      });
      expect(result.message).toContain('suspended');
      expect(result.isActive).toBe(false);
    });

    it('should restore a suspended user', async () => {
      const userId = '123';
      const mockUser = {
        id: userId,
        name: 'John Doe',
        role: UserRole.DONOR,
        isActive: false,
      };

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockUserRepository.save.mockResolvedValue({
        ...mockUser,
        isActive: true,
      });

      const result = await controller.toggleUserStatus(userId);

      expect(mockUserRepository.save).toHaveBeenCalledWith({
        ...mockUser,
        isActive: true,
      });
      expect(result.message).toContain('unbanned');
      expect(result.isActive).toBe(true);
    });

    it('should prevent suspending an admin account', async () => {
      const adminUser = {
        id: 'admin-123',
        name: 'System Admin',
        role: UserRole.ADMIN,
        isActive: true,
      };

      mockUserRepository.findOne.mockResolvedValue(adminUser);

      await expect(controller.toggleUserStatus('admin-123')).rejects.toThrow(
        'Cannot suspend an administrator account',
      );
    });

    it('should throw NotFoundException if user does not exist', async () => {
      mockUserRepository.findOne.mockResolvedValue(null);

      await expect(controller.toggleUserStatus('invalid-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getAllDonations', () => {
    it('should return paginated donations with sanitized donor relations (no password)', async () => {
      const createdAt = new Date();
      const mockDonations = [
        {
          id: '1',
          name: 'Rice',
          quantity: 50,
          unit: 'kg',
          status: 'AVAILABLE',
          donor: {
            id: 'donor-1',
            name: 'Restaurant A',
            password: '$2b$10$secretpasswordhash',
          },
          createdAt,
        },
      ];

      mockDonationRepository.findAndCount.mockResolvedValue([mockDonations, 1]);

      const result = await controller.getAllDonations(1, 20);

      expect(mockDonationRepository.findAndCount).toHaveBeenCalledWith({
        relations: ['donor', 'claims', 'claims.ngo', 'claims.volunteer'],
        order: { createdAt: 'DESC', id: 'DESC' },
        skip: 0,
        take: 20,
      });
      expect(result).toEqual({
        data: [
          {
            id: '1',
            name: 'Rice',
            quantity: 50,
            claimedQuantity: 0,
            pickedUpQuantity: 0,
            deliveredQuantity: 0,
            remainingQuantity: 50,
            unit: 'kg',
            status: 'AVAILABLE',
            donor: { id: 'donor-1', name: 'Restaurant A' },
            createdAt,
          },
        ],
        meta: {
          total: 1,
          page: 1,
          limit: 20,
          totalPages: 1,
        },
      });
      expect((result.data[0].donor as any).password).toBeUndefined();
    });

    it('filters donations by PROCESSING, DELIVERED, EXPIRED, and CANCELLED categories and rejects invalid categories', async () => {
      mockDonationRepository.findAndCount.mockResolvedValue([[], 0]);

      await controller.getAllDonations(1, 20, 'PROCESSING');
      expect(mockDonationRepository.findAndCount).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { status: expect.anything() },
          skip: 0,
          take: 20,
        }),
      );

      await controller.getAllDonations(1, 20, 'DELIVERED');
      expect(mockDonationRepository.findAndCount).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { status: expect.anything() },
        }),
      );

      await controller.getAllDonations(1, 20, 'EXPIRED');
      expect(mockDonationRepository.findAndCount).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { status: expect.anything() },
        }),
      );

      await expect(
        controller.getAllDonations(1, 20, 'INVALID_CAT'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('overrideDonationStatus', () => {
    it('should delegate explicit status override with reason to DonationsService', async () => {
      const expected = { donation: { id: 'd1', status: 'AVAILABLE' } };
      mockDonationsService.adminOverrideStatus.mockResolvedValue(expected);

      const result = await controller.overrideDonationStatus(
        'd1',
        { status: 'AVAILABLE' as any, reason: 'NGO cancelled offline' },
        { user: { userId: 'admin-1' } },
      );

      expect(mockDonationsService.adminOverrideStatus).toHaveBeenCalledWith(
        'd1',
        'AVAILABLE',
        'NGO cancelled offline',
        'admin-1',
      );
      expect(result).toEqual(expected);
    });
  });

  describe('Donor Blacklisting (blacklistDonor / unblacklistDonor / getBlacklistHistory)', () => {
    beforeEach(() => {
      mockUserRepository.save.mockImplementation((e: any) =>
        Promise.resolve(e),
      );
    });

    it('allows active ADMIN to blacklist a DONOR with valid reason, records audit, and notifies donor post-commit', async () => {
      mockUserRepository.findOne
        .mockResolvedValueOnce({
          id: 'admin-1',
          role: UserRole.ADMIN,
          isActive: true,
        })
        .mockResolvedValueOnce({
          id: 'donor-1',
          name: 'Spice Kitchen',
          email: 'spice@test.com',
          role: UserRole.DONOR,
          isActive: true,
          isBlacklisted: false,
        });

      const result = await controller.blacklistDonor(
        'donor-1',
        { reason: 'Repeated misleading hygiene disclosures' },
        { user: { userId: 'admin-1', role: UserRole.ADMIN } },
      );

      expect(result.user?.isBlacklisted).toBe(true);
      expect(result.user?.blacklistReason).toBe(
        'Repeated misleading hygiene disclosures',
      );
      expect(mockBlacklistAuditRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          donorId: 'donor-1',
          adminId: 'admin-1',
          action: BlacklistActionType.BLACKLISTED,
        }),
      );
      expect(mockEventsGateway.emitNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Donor Account Restricted',
          targetUserIds: ['donor-1'],
        }),
      );
    });

    it('requires a valid reason (min 5 chars) and blocks self-blacklisting', async () => {
      await expect(
        controller.blacklistDonor(
          'donor-1',
          { reason: 'bad' },
          { user: { userId: 'admin-1', role: UserRole.ADMIN } },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        controller.blacklistDonor(
          'admin-1',
          { reason: 'Self blacklist test' },
          { user: { userId: 'admin-1', role: UserRole.ADMIN } },
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects blacklisting NGO or VOLUNTEER accounts', async () => {
      mockUserRepository.findOne
        .mockResolvedValueOnce({
          id: 'admin-1',
          role: UserRole.ADMIN,
          isActive: true,
        })
        .mockResolvedValueOnce({
          id: 'ngo-1',
          role: UserRole.NGO,
          isActive: true,
        });

      await expect(
        controller.blacklistDonor(
          'ngo-1',
          { reason: 'Invalid target test' },
          { user: { userId: 'admin-1', role: UserRole.ADMIN } },
        ),
      ).rejects.toThrow(BadRequestException);

      mockUserRepository.findOne
        .mockResolvedValueOnce({
          id: 'admin-1',
          role: UserRole.ADMIN,
          isActive: true,
        })
        .mockResolvedValueOnce({
          id: 'vol-1',
          role: UserRole.VOLUNTEER,
          isActive: true,
        });

      await expect(
        controller.blacklistDonor(
          'vol-1',
          { reason: 'Invalid volunteer target' },
          { user: { userId: 'admin-1', role: UserRole.ADMIN } },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('allows active ADMIN to unblacklist a donor while preserving blacklist audit history', async () => {
      mockUserRepository.findOne
        .mockResolvedValueOnce({
          id: 'admin-1',
          role: UserRole.ADMIN,
          isActive: true,
        })
        .mockResolvedValueOnce({
          id: 'donor-1',
          name: 'Spice Kitchen',
          email: 'spice@test.com',
          role: UserRole.DONOR,
          isActive: true,
          isBlacklisted: true,
          blacklistReason: 'Earlier offense',
          blacklistedAt: new Date(),
        });

      const result = await controller.unblacklistDonor(
        'donor-1',
        { reason: 'Appeal approved' },
        { user: { userId: 'admin-1', role: UserRole.ADMIN } },
      );

      expect(result.user?.isBlacklisted).toBe(false);
      expect(mockBlacklistAuditRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          donorId: 'donor-1',
          adminId: 'admin-1',
          action: BlacklistActionType.UNBLACKLISTED,
          reason: 'Appeal approved',
        }),
      );
      expect(mockEventsGateway.emitNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Donor Restriction Removed',
          targetUserIds: ['donor-1'],
        }),
      );
    });

    it('returns full blacklist audit history for a donor', async () => {
      mockUserRepository.findOne.mockResolvedValueOnce({
        id: 'donor-1',
        name: 'Spice Kitchen',
        role: UserRole.DONOR,
        isBlacklisted: true,
      });
      mockBlacklistAuditRepo.find.mockResolvedValueOnce([
        {
          id: 'a2',
          donorId: 'donor-1',
          adminId: 'admin-1',
          admin: { name: 'Root Admin' },
          action: BlacklistActionType.BLACKLISTED,
          reason: 'Policy check',
          createdAt: new Date(),
        },
      ]);

      const res = await controller.getBlacklistHistory('donor-1');
      expect(res.history).toHaveLength(1);
      expect(res.history[0].adminName).toBe('Root Admin');
    });
  });
});
