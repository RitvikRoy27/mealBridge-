import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  UseGuards,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
  Req,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { User, UserRole } from '../auth/entities/user.entity';
import {
  Donation,
  DonationStatus,
} from '../donations/entities/donation.entity';
import {
  SupportTicket,
  TicketPriority,
  TicketStatus,
} from './entities/support-ticket.entity';
import {
  FlaggedDonation,
  FlagStatus,
} from './entities/flagged-donation.entity';
import {
  BlacklistActionType,
  DonorBlacklistAudit,
} from './entities/donor-blacklist-audit.entity';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { EmailService } from '../common/email.service';
import { EventsGateway } from '../events/events.gateway';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { DonationsService } from '../donations/donations.service';
import { AdminOverrideStatusDto } from './dto/admin-override-status.dto';
import {
  BlacklistDonorDto,
  UnblacklistDonorDto,
} from './dto/blacklist-donor.dto';
import {
  CreateTicketDto,
  FlagDonationDto,
  UpdateFlaggedDonationDto,
  UpdateTicketDto,
} from './dto/admin-tickets-flags.dto';
import {
  sanitizeDonationResponse,
  sanitizeUserForPublicOrParticipant,
} from '../common/sanitizers/response.sanitizer';

const ADMIN_DONATION_CATEGORY_STATUSES: Record<string, DonationStatus[]> = {
  PROCESSING: [
    DonationStatus.AVAILABLE,
    DonationStatus.PARTIALLY_CLAIMED,
    DonationStatus.FULLY_CLAIMED,
    DonationStatus.PARTIALLY_DELIVERED,
    DonationStatus.CLAIMED,
    DonationStatus.PICKED_UP,
  ],
  DELIVERED: [DonationStatus.DELIVERED],
  EXPIRED: [DonationStatus.EXPIRED],
  CANCELLED: [DonationStatus.CANCELLED],
};

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('admin')
export class AdminController {
  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,
    @InjectRepository(Donation)
    private donationRepository: Repository<Donation>,
    @InjectRepository(SupportTicket)
    private ticketRepository: Repository<SupportTicket>,
    @InjectRepository(FlaggedDonation)
    private flagRepository: Repository<FlaggedDonation>,
    private emailService: EmailService,
    private donationsService: DonationsService,
    @Optional()
    @InjectRepository(DonorBlacklistAudit)
    private blacklistAuditRepository?: Repository<DonorBlacklistAudit>,
    @Optional()
    private eventsGateway?: EventsGateway,
  ) {}

  // ─── NGO Verification ───────────────────────────────────────────────────────

  @Get('pending-ngos')
  @ApiOperation({ summary: 'Get all NGOs awaiting approval' })
  async getPendingNgos() {
    return await this.userRepository.find({
      where: { role: UserRole.NGO, isVerified: false },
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
  }

  @Patch('verify/:id')
  @ApiOperation({ summary: 'Approve and verify an NGO' })
  async verifyNgo(@Param('id') id: string) {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found');

    user.isVerified = true;
    await this.userRepository.save(user);

    // Send verification email (non-blocking)
    this.emailService.sendNgoVerificationEmail(
      user.email,
      user.organizationName || user.name,
    );

    return {
      message: `${user.organizationName || user.name} has been successfully verified!`,
      user: sanitizeUserForPublicOrParticipant(user, {
        includeContact: true,
        includeAdminFields: true,
      }),
    };
  }

  // ─── User Management ────────────────────────────────────────────────────────

  @Get('users')
  @ApiOperation({ summary: 'Get all platform users' })
  async getAllUsers() {
    return await this.userRepository.find({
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
  }

  @Patch('users/:id/blacklist')
  @ApiOperation({
    summary: 'Blacklist a donor account with a mandatory audit reason',
  })
  async blacklistDonor(
    @Param('id') id: string,
    @Body() body: BlacklistDonorDto,
    @Req() req: any,
  ) {
    const trimmedReason =
      typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (trimmedReason.length < 5) {
      throw new BadRequestException(
        'A valid blacklist reason (minimum 5 characters) is required',
      );
    }

    const actingAdminId: string | undefined = req?.user?.userId;
    if (!actingAdminId) {
      throw new ForbiddenException('Administrator authentication required');
    }
    if (actingAdminId === id) {
      throw new ForbiddenException(
        'Administrators cannot modify their own blacklist status',
      );
    }

    const runInTx = async (manager: any) => {
      const actingAdmin = await manager.findOne(User, {
        where: { id: actingAdminId },
        select: ['id', 'role', 'isActive'],
      });
      if (
        !actingAdmin ||
        actingAdmin.isActive === false ||
        actingAdmin.role !== UserRole.ADMIN
      ) {
        throw new ForbiddenException(
          'Only active administrators can blacklist donor accounts',
        );
      }

      let targetUser: User | null = null;
      try {
        targetUser = await manager.findOne(User, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
      } catch (err: any) {
        if (err?.code === '22P02') {
          throw new NotFoundException('User not found');
        }
        throw err;
      }

      if (!targetUser) {
        throw new NotFoundException('User not found');
      }
      if (targetUser.role !== UserRole.DONOR) {
        throw new BadRequestException(
          'Only DONOR accounts can be blacklisted using this endpoint',
        );
      }
      if (targetUser.isBlacklisted) {
        throw new BadRequestException('Donor account is already blacklisted');
      }

      const now = new Date();
      targetUser.isBlacklisted = true;
      targetUser.blacklistReason = trimmedReason;
      targetUser.blacklistedBy = actingAdmin.id;
      targetUser.blacklistedAt = now;
      const savedUser = await manager.save(targetUser);

      const auditEntry = {
        donorId: savedUser.id,
        adminId: actingAdmin.id,
        action: BlacklistActionType.BLACKLISTED,
        reason: trimmedReason,
      };
      const auditRepo =
        typeof manager.getRepository === 'function'
          ? manager.getRepository(DonorBlacklistAudit)
          : this.blacklistAuditRepository;
      let savedAudit: any = auditEntry;
      if (auditRepo) {
        const created = auditRepo.create(auditEntry);
        savedAudit = await auditRepo.save(created);
      }

      return { savedUser, savedAudit };
    };

    const { savedUser, savedAudit } =
      typeof this.userRepository?.manager?.transaction === 'function'
        ? await this.userRepository.manager.transaction(runInTx)
        : await runInTx({
            findOne: this.userRepository.findOne.bind(this.userRepository),
            save: this.userRepository.save.bind(this.userRepository),
          });

    this.eventsGateway?.emitNotification?.({
      title: 'Donor Account Restricted',
      message:
        'Your donor account has been blacklisted due to a platform policy violation. Creating new donations is currently restricted.',
      type: 'admin_override',
      targetUserIds: [savedUser.id],
    });

    return {
      message: `Donor ${savedUser.organizationName || savedUser.name} has been blacklisted.`,
      user: sanitizeUserForPublicOrParticipant(savedUser, {
        includeContact: true,
        includeAdminFields: true,
      }),
      audit: savedAudit,
    };
  }

  @Patch('users/:id/unblacklist')
  @ApiOperation({
    summary:
      'Remove a donor account from the blacklist and record audit history',
  })
  async unblacklistDonor(
    @Param('id') id: string,
    @Body() body: UnblacklistDonorDto,
    @Req() req: any,
  ) {
    const actingAdminId: string | undefined = req?.user?.userId;
    if (!actingAdminId) {
      throw new ForbiddenException('Administrator authentication required');
    }
    if (actingAdminId === id) {
      throw new ForbiddenException(
        'Administrators cannot modify their own blacklist status',
      );
    }

    const trimmedReason =
      typeof body?.reason === 'string' && body.reason.trim().length > 0
        ? body.reason.trim()
        : 'Blacklist restriction lifted by administrator';

    const runInTx = async (manager: any) => {
      const actingAdmin = await manager.findOne(User, {
        where: { id: actingAdminId },
        select: ['id', 'role', 'isActive'],
      });
      if (
        !actingAdmin ||
        actingAdmin.isActive === false ||
        actingAdmin.role !== UserRole.ADMIN
      ) {
        throw new ForbiddenException(
          'Only active administrators can unblacklist donor accounts',
        );
      }

      let targetUser: User | null = null;
      try {
        targetUser = await manager.findOne(User, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
      } catch (err: any) {
        if (err?.code === '22P02') {
          throw new NotFoundException('User not found');
        }
        throw err;
      }

      if (!targetUser) {
        throw new NotFoundException('User not found');
      }
      if (targetUser.role !== UserRole.DONOR) {
        throw new BadRequestException(
          'Only DONOR accounts can be managed using this endpoint',
        );
      }
      if (!targetUser.isBlacklisted) {
        throw new BadRequestException(
          'Donor account is not currently blacklisted',
        );
      }

      const now = new Date();
      targetUser.isBlacklisted = false;
      targetUser.unblacklistedBy = actingAdmin.id;
      targetUser.unblacklistedAt = now;
      const savedUser = await manager.save(targetUser);

      const auditEntry = {
        donorId: savedUser.id,
        adminId: actingAdmin.id,
        action: BlacklistActionType.UNBLACKLISTED,
        reason: trimmedReason,
      };
      const auditRepo =
        typeof manager.getRepository === 'function'
          ? manager.getRepository(DonorBlacklistAudit)
          : this.blacklistAuditRepository;
      let savedAudit: any = auditEntry;
      if (auditRepo) {
        const created = auditRepo.create(auditEntry);
        savedAudit = await auditRepo.save(created);
      }

      return { savedUser, savedAudit };
    };

    const { savedUser, savedAudit } =
      typeof this.userRepository?.manager?.transaction === 'function'
        ? await this.userRepository.manager.transaction(runInTx)
        : await runInTx({
            findOne: this.userRepository.findOne.bind(this.userRepository),
            save: this.userRepository.save.bind(this.userRepository),
          });

    this.eventsGateway?.emitNotification?.({
      title: 'Donor Restriction Removed',
      message:
        'Your donor account restriction has been lifted. You may now resume creating food donations.',
      type: 'admin_override',
      targetUserIds: [savedUser.id],
    });

    return {
      message: `Donor ${savedUser.organizationName || savedUser.name} has been removed from the blacklist.`,
      user: sanitizeUserForPublicOrParticipant(savedUser, {
        includeContact: true,
        includeAdminFields: true,
      }),
      audit: savedAudit,
    };
  }

  @Get('users/:id/blacklist-history')
  @ApiOperation({
    summary:
      'Inspect blacklist status and full audit history for a donor account',
  })
  async getBlacklistHistory(@Param('id') id: string) {
    let targetUser: User | null = null;
    try {
      targetUser = await this.userRepository.findOne({
        where: { id },
        select: [
          'id',
          'name',
          'email',
          'role',
          'organizationName',
          'isActive',
          'isBlacklisted',
          'blacklistReason',
          'blacklistedBy',
          'blacklistedAt',
          'unblacklistedBy',
          'unblacklistedAt',
          'createdAt',
        ],
      });
    } catch (err: any) {
      if (err?.code === '22P02') {
        throw new NotFoundException('User not found');
      }
      throw err;
    }

    if (!targetUser) {
      throw new NotFoundException('User not found');
    }
    if (targetUser.role !== UserRole.DONOR) {
      throw new BadRequestException(
        'Blacklist history is only applicable to DONOR accounts',
      );
    }

    const history = this.blacklistAuditRepository
      ? await this.blacklistAuditRepository.find({
          where: { donorId: targetUser.id },
          relations: ['admin'],
          order: { createdAt: 'DESC' },
        })
      : [];

    return {
      user: sanitizeUserForPublicOrParticipant(targetUser, {
        includeContact: true,
        includeAdminFields: true,
      }),
      history: history.map((entry) => ({
        id: entry.id,
        donorId: entry.donorId,
        adminId: entry.adminId,
        adminName: entry.admin?.name || 'System Admin',
        action: entry.action,
        reason: entry.reason,
        createdAt: entry.createdAt,
      })),
    };
  }

  @Patch('users/:id/toggle-status')
  @ApiOperation({ summary: 'Suspend or restore a user account' })
  async toggleUserStatus(@Param('id') id: string) {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === UserRole.ADMIN)
      throw new Error('Cannot suspend an administrator account');

    user.isActive = !user.isActive;
    await this.userRepository.save(user);

    return {
      message: `User ${user.name} has been ${user.isActive ? 'unbanned' : 'suspended'}.`,
      isActive: user.isActive,
    };
  }

  // ─── Donations Overview ──────────────────────────────────────────────────────

  @Get('donations')
  @ApiOperation({ summary: 'Get paginated platform donations' })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({
    name: 'category',
    required: false,
    enum: ['ALL', 'PROCESSING', 'DELIVERED', 'EXPIRED', 'CANCELLED'],
  })
  async getAllDonations(
    @Query('page') rawPage?: number,
    @Query('limit') rawLimit?: number,
    @Query('category') rawCategory?: string,
  ) {
    const page = Math.max(1, Math.floor(Number(rawPage || 1) || 1));
    const limit = Math.min(
      100,
      Math.max(1, Math.floor(Number(rawLimit || 20) || 20)),
    );

    const normalizedCategory =
      typeof rawCategory === 'string' && rawCategory.trim().length > 0
        ? rawCategory.trim().toUpperCase()
        : 'ALL';

    if (
      normalizedCategory !== 'ALL' &&
      !ADMIN_DONATION_CATEGORY_STATUSES[normalizedCategory]
    ) {
      throw new BadRequestException(
        `Invalid donation category filter: ${rawCategory}`,
      );
    }

    const findOptions: any = {
      relations: ['donor', 'claims', 'claims.ngo', 'claims.volunteer'],
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    };

    if (normalizedCategory !== 'ALL') {
      findOptions.where = {
        status: In(ADMIN_DONATION_CATEGORY_STATUSES[normalizedCategory]),
      };
    }

    const [donations, total] =
      await this.donationRepository.findAndCount(findOptions);
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return {
      data: donations.map((d) =>
        sanitizeDonationResponse(d, { role: UserRole.ADMIN }),
      ),
      meta: {
        total,
        page,
        limit,
        totalPages,
      },
    };
  }

  @Patch('donations/:id/override-status')
  @ApiOperation({
    summary:
      'Explicitly override a non-terminal donation status with a mandatory audit reason',
  })
  async overrideDonationStatus(
    @Param('id') id: string,
    @Body() body: AdminOverrideStatusDto,
    @Req() req: any,
  ) {
    return await this.donationsService.adminOverrideStatus(
      id,
      body.status,
      body.reason,
      req.user.userId,
    );
  }

  // ─── Support Tickets ─────────────────────────────────────────────────────────

  @Get('tickets')
  @ApiOperation({ summary: 'Get all support tickets' })
  async getAllTickets() {
    return await this.ticketRepository.find({ order: { createdAt: 'DESC' } });
  }

  @Post('tickets')
  @ApiOperation({ summary: 'Create a support ticket (any authenticated user)' })
  async createTicket(@Req() req: any, @Body() body: CreateTicketDto) {
    const user = await this.userRepository.findOne({
      where: { id: req.user.userId },
    });
    if (!user) throw new NotFoundException('User not found');

    const ticket = this.ticketRepository.create({
      userId: user.id,
      userEmail: user.email,
      userName: user.organizationName || user.name,
      subject: body.subject,
      description: body.description,
      priority: body.priority || TicketPriority.MEDIUM,
    });

    const saved = await this.ticketRepository.save(ticket);

    // Send acknowledgement email
    this.emailService.sendSupportTicketAck(
      user.email,
      user.name,
      body.subject,
      saved.id,
    );

    return saved;
  }

  @Patch('tickets/:id')
  @ApiOperation({ summary: 'Update ticket status or add admin note' })
  async updateTicket(@Param('id') id: string, @Body() body: UpdateTicketDto) {
    const ticket = await this.ticketRepository.findOne({ where: { id } });
    if (!ticket) throw new NotFoundException('Ticket not found');

    if (body.status) ticket.status = body.status;
    if (body.adminNote !== undefined) ticket.adminNote = body.adminNote;

    const saved = await this.ticketRepository.save(ticket);

    // Notify user if resolved
    if (body.status === TicketStatus.RESOLVED) {
      this.emailService.sendTicketResolutionEmail(
        ticket.userEmail,
        ticket.userName,
        ticket.subject,
        body.adminNote || '',
      );
    }

    return saved;
  }

  // ─── Flagged Food ────────────────────────────────────────────────────────────

  @Get('flagged')
  @ApiOperation({ summary: 'Get all flagged donations' })
  async getFlaggedDonations() {
    return await this.flagRepository.find({ order: { createdAt: 'DESC' } });
  }

  @Post('flagged')
  @ApiOperation({ summary: 'Flag a donation for review' })
  async flagDonation(@Req() req: any, @Body() body: FlagDonationDto) {
    const user = await this.userRepository.findOne({
      where: { id: req.user.userId },
    });
    const donation = await this.donationRepository.findOne({
      where: { id: body.donationId },
    });

    if (!donation) throw new NotFoundException('Donation not found');

    const flag = this.flagRepository.create({
      donationId: body.donationId,
      donationName: donation.name,
      reportedByUserId: req.user.userId,
      reportedByEmail: user?.email || 'unknown',
      reason: body.reason,
    });

    return await this.flagRepository.save(flag);
  }

  @Patch('flagged/:id')
  @ApiOperation({
    summary: 'Admin decision on flagged donation: approve / reject / escalate',
  })
  async updateFlaggedDonation(
    @Param('id') id: string,
    @Body() body: UpdateFlaggedDonationDto,
  ) {
    const flag = await this.flagRepository.findOne({ where: { id } });
    if (!flag) throw new NotFoundException('Flagged donation not found');

    flag.status = body.status;
    if (body.adminNote) flag.adminNote = body.adminNote;

    return await this.flagRepository.save(flag);
  }

  // ─── Admin Notifications ─────────────────────────────────────────────────────

  @Get('notifications')
  @ApiOperation({
    summary: 'Get admin notifications (recent activity summary)',
  })
  async getAdminNotifications() {
    const [pendingNgos, openTickets, flaggedCount, recentDonations] =
      await Promise.all([
        this.userRepository.count({
          where: { role: UserRole.NGO, isVerified: false },
        }),
        this.ticketRepository.count({ where: { status: TicketStatus.OPEN } }),
        this.flagRepository.count({ where: { status: FlagStatus.FLAGGED } }),
        this.donationRepository.find({ order: { createdAt: 'DESC' }, take: 5 }),
      ]);

    const notifications = [];

    if (pendingNgos > 0) {
      notifications.push({
        id: 'pending-ngos',
        type: 'pending_ngo',
        title: `${pendingNgos} NGO(s) awaiting verification`,
        message: 'Review and approve pending NGO applications.',
        priority: 'high',
        createdAt: new Date().toISOString(),
      });
    }

    if (openTickets > 0) {
      notifications.push({
        id: 'open-tickets',
        type: 'support_ticket',
        title: `${openTickets} open support ticket(s)`,
        message: 'Users need help. Check the Support Tickets tab.',
        priority: 'medium',
        createdAt: new Date().toISOString(),
      });
    }

    if (flaggedCount > 0) {
      notifications.push({
        id: 'flagged-food',
        type: 'flagged_food',
        title: `${flaggedCount} flagged donation(s) need review`,
        message: 'Flagged food items are awaiting admin decision.',
        priority: 'high',
        createdAt: new Date().toISOString(),
      });
    }

    recentDonations.forEach((d) => {
      notifications.push({
        id: `donation-${d.id}`,
        type: 'new_donation',
        title: `New donation: ${d.name}`,
        message: `${d.quantity} ${d.unit} of ${d.foodType} posted.`,
        priority: 'low',
        createdAt: d.createdAt,
      });
    });

    return notifications;
  }
}
