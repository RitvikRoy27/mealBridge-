import {
  WebSocketGateway,
  OnGatewayInit,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  WsException,
} from '@nestjs/websockets';
import {
  Inject,
  Logger,
  UnauthorizedException,
  forwardRef,
  Optional,
} from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { NotificationsService } from '../notifications/notifications.service';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Not, Equal, In } from 'typeorm';
import { User, UserRole } from '../auth/entities/user.entity';
import {
  Donation,
  DonationStatus,
} from '../donations/entities/donation.entity';
import {
  DonationClaim,
  DonationClaimStatus,
} from '../donations/entities/donation-claim.entity';
import { sanitizeDonationResponse } from '../common/sanitizers/response.sanitizer';

export interface SocketAuthUser {
  userId: string;
  email: string;
  role: UserRole;
}

@WebSocketGateway({
  cors: {
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      const allowedOrigins = (
        process.env.FRONTEND_URL || 'http://localhost:5173'
      )
        .split(',')
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean);
      const normalized = origin.replace(/\/+$/, '');
      if (allowedOrigins.includes(normalized)) {
        callback(null, true);
        return;
      }
      callback(new Error('Not allowed by CORS'), false);
    },
    credentials: true,
  },
})
export class EventsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer() server: Server;
  private logger: Logger = new Logger('EventsGateway');

  constructor(
    @Inject(forwardRef(() => NotificationsService))
    private readonly notificationsService: NotificationsService,
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    @InjectRepository(Donation)
    private readonly donationsRepository: Repository<Donation>,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @Optional()
    @InjectRepository(DonationClaim)
    private readonly donationClaimsRepository?: Repository<DonationClaim>,
  ) {}

  afterInit(server?: Server) {
    this.logger.log('Init');
    const targetServer = server || this.server;
    if (targetServer && typeof targetServer.use === 'function') {
      targetServer.use(async (socket: Socket, next) => {
        try {
          const authUser = await this.authenticateSocket(socket);
          socket.data = socket.data || {};
          socket.data.user = authUser;
          next();
        } catch {
          this.logger.warn(
            `Rejected unauthenticated WebSocket handshake: ${socket.id}`,
          );
          next(new Error('Unauthorized'));
        }
      });
    }
  }

  private extractToken(client: Socket): string | null {
    const rawAuthToken = client?.handshake?.auth?.token;
    if (typeof rawAuthToken === 'string' && rawAuthToken.trim().length > 0) {
      return rawAuthToken.replace(/^Bearer\s+/i, '').trim();
    }

    const rawAuthHeader = client?.handshake?.headers?.authorization;
    if (typeof rawAuthHeader === 'string' && rawAuthHeader.trim().length > 0) {
      return rawAuthHeader.replace(/^Bearer\s+/i, '').trim();
    }

    return null;
  }

  private async authenticateSocket(client: Socket): Promise<SocketAuthUser> {
    const token = this.extractToken(client);
    if (!token) {
      throw new UnauthorizedException('Authentication token is required');
    }

    const secret = this.configService.get<string>('JWT_SECRET');
    if (!secret) {
      throw new UnauthorizedException('JWT configuration missing');
    }

    let payload: { sub?: string };
    try {
      payload = await this.jwtService.verifyAsync<{ sub?: string }>(token, {
        secret,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    if (!payload?.sub) {
      throw new UnauthorizedException('Invalid authentication payload');
    }

    const user = await this.usersRepository.findOne({
      where: { id: payload.sub },
      select: ['id', 'email', 'role', 'isActive'],
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account is inactive or missing');
    }

    return {
      userId: user.id,
      email: user.email,
      role: user.role,
    };
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  async handleConnection(client: Socket) {
    try {
      client.data = client.data || {};
      const authUser: SocketAuthUser =
        client.data.user || (await this.authenticateSocket(client));
      client.data.user = authUser;

      if (typeof client.join === 'function') {
        await client.join(`user:${authUser.userId}`);
        await client.join(`role:${authUser.role}`);
      }

      this.logger.log(
        `Client connected: ${client.id} (${authUser.role}:${authUser.userId})`,
      );
    } catch {
      this.logger.warn(
        `Unauthorized WebSocket client disconnected: ${client.id}`,
      );
      if (typeof client.emit === 'function') {
        client.emit('error', { message: 'Unauthorized' });
      }
      if (typeof client.disconnect === 'function') {
        client.disconnect(true);
      }
    }
  }

  private emitToRooms(rooms: string[], event: string, payload: any): void {
    if (rooms.length > 0 && typeof this.server?.to === 'function') {
      this.server.to(rooms).emit(event, payload);
      return;
    }
    this.server.emit(event, payload);
  }

  // ─── Volunteer Location Tracking ─────────────────────────────────────────

  @SubscribeMessage('volunteer.shareLocation')
  async handleShareLocation(
    @ConnectedSocket() client: Socket,
    @MessageBody()
    data: {
      volunteerId?: string;
      claimId?: string;
      donationId?: string;
      lat: number;
      lng: number;
    },
  ) {
    const authUser = client?.data?.user as SocketAuthUser | undefined;
    if (!authUser?.userId) {
      client?.emit?.('error', { message: 'Unauthorized' });
      throw new WsException('Unauthorized');
    }

    const dbUser = await this.usersRepository.findOne({
      where: { id: authUser.userId },
      select: ['id', 'role', 'isActive'],
    });
    if (!dbUser || !dbUser.isActive || dbUser.role !== UserRole.VOLUNTEER) {
      const msg = 'Only active volunteers can share delivery location';
      client?.emit?.('error', { message: msg });
      throw new WsException(msg);
    }

    if (data?.volunteerId && data.volunteerId !== dbUser.id) {
      const msg = 'Cannot impersonate another volunteer';
      client?.emit?.('error', { message: msg });
      throw new WsException(msg);
    }

    const hasClaimId =
      typeof data?.claimId === 'string' && data.claimId.trim().length > 0;
    const hasDonationId =
      typeof data?.donationId === 'string' && data.donationId.trim().length > 0;
    if (!hasClaimId && !hasDonationId) {
      throw new WsException('Valid claimId or donationId is required');
    }

    const lat = Number(data.lat);
    const lng = Number(data.lng);
    if (
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng > 180
    ) {
      throw new WsException('Valid location coordinates are required');
    }

    let resolvedDonationId: string | undefined = data.donationId;
    let resolvedClaimId: string | undefined = data.claimId;
    let donorId: string | null | undefined;
    let ngoId: string | null | undefined;

    if (this.donationClaimsRepository && hasClaimId) {
      const claim = await this.donationClaimsRepository.findOne({
        where: { id: data.claimId },
        relations: ['donation'],
      });
      if (!claim) {
        throw new WsException('Claim not found');
      }
      if (claim.volunteerId !== dbUser.id) {
        const msg = 'You are not assigned to this claim';
        client?.emit?.('error', { message: msg });
        throw new WsException(msg);
      }
      if (
        claim.status !== DonationClaimStatus.CLAIMED &&
        claim.status !== DonationClaimStatus.PICKED_UP
      ) {
        const msg =
          'Location sharing is only allowed for claimed or picked up deliveries';
        client?.emit?.('error', { message: msg });
        throw new WsException(msg);
      }
      resolvedClaimId = claim.id;
      resolvedDonationId = claim.donationId;
      donorId = claim.donation?.donorId;
      ngoId = claim.ngoId;
    } else {
      let matchedClaim: DonationClaim | null = null;
      if (
        this.donationClaimsRepository &&
        typeof this.donationClaimsRepository.findOne === 'function' &&
        hasDonationId
      ) {
        matchedClaim = await this.donationClaimsRepository.findOne({
          where: {
            donationId: data.donationId,
            volunteerId: dbUser.id,
            status: In([
              DonationClaimStatus.CLAIMED,
              DonationClaimStatus.PICKED_UP,
            ]),
          },
          relations: ['donation'],
        });
      }

      if (matchedClaim) {
        resolvedClaimId = matchedClaim.id;
        resolvedDonationId = matchedClaim.donationId;
        donorId = matchedClaim.donation?.donorId;
        ngoId = matchedClaim.ngoId;
      } else {
        const donation = await this.donationsRepository.findOne({
          where: { id: data.donationId },
          select: ['id', 'donorId', 'claimedById', 'volunteerId', 'status'],
        });
        if (!donation) {
          throw new WsException('Donation not found');
        }
        if (donation.volunteerId !== dbUser.id) {
          const msg = 'You are not assigned to this donation';
          client?.emit?.('error', { message: msg });
          throw new WsException(msg);
        }
        if (
          donation.status !== DonationStatus.CLAIMED &&
          donation.status !== DonationStatus.PARTIALLY_CLAIMED &&
          donation.status !== DonationStatus.FULLY_CLAIMED &&
          donation.status !== DonationStatus.PARTIALLY_DELIVERED &&
          donation.status !== DonationStatus.PICKED_UP
        ) {
          const msg =
            'Location sharing is only allowed for claimed or picked up deliveries';
          client?.emit?.('error', { message: msg });
          throw new WsException(msg);
        }
        resolvedDonationId = donation.id;
        donorId = donation.donorId;
        ngoId = donation.claimedById;
      }
    }

    const targetRooms = Array.from(
      new Set(
        [
          donorId ? `user:${donorId}` : null,
          ngoId ? `user:${ngoId}` : null,
          `user:${dbUser.id}`,
          'role:ADMIN',
        ].filter((room): room is string => Boolean(room)),
      ),
    );

    const payload = {
      volunteerId: dbUser.id,
      donationId: resolvedDonationId!,
      ...(resolvedClaimId ? { claimId: resolvedClaimId } : {}),
      lat,
      lng,
      timestamp: new Date().toISOString(),
    };

    if (resolvedClaimId) {
      this.emitToRooms(
        targetRooms,
        `volunteer.location.${resolvedClaimId}`,
        payload,
      );
    }
    this.emitToRooms(
      targetRooms,
      `volunteer.location.${resolvedDonationId}`,
      payload,
    );
    return payload;
  }

  emitDonationCreated(donationData: any) {
    const safeDonation = sanitizeDonationResponse(donationData, null);
    const payload = {
      ...safeDonation,
      location: safeDonation?.location || {
        lat: Number(safeDonation?.latitude) || 0,
        lng: Number(safeDonation?.longitude) || 0,
        address: safeDonation?.address || null,
      },
    };

    this.server.emit('donation.created', payload);
  }

  emitDonationClaimed(donation: any) {
    const payload =
      typeof donation === 'string'
        ? { donationId: donation, status: 'CLAIMED' }
        : {
            donationId: donation?.donationId || donation?.id,
            claimId: donation?.claimId,
            claimedBy: donation?.claimedById || donation?.claimedBy,
            claimedQuantity: donation?.claimedQuantity,
            remainingQuantity: donation?.remainingQuantity,
            status: donation?.status || 'CLAIMED',
          };

    this.server.emit('donation.claimed', payload);
  }

  emitDonationCancelled(payload: {
    donationId: string;
    status: string;
    cancelledClaimIds?: string[];
    affectedUserIds?: string[];
  }) {
    this.server.emit('donation.cancelled', payload);
    this.server.emit('donation.claimed', {
      donationId: payload.donationId,
      claimedQuantity: 0,
      remainingQuantity: 0,
      status: payload.status,
    });
  }

  emitVolunteerAssigned(payload: {
    volunteerId: string;
    donationId: string;
    claimId?: string;
    quantity?: number;
    unit?: string;
    donationName: string;
    donorAddress: string;
    ngoName: string;
  }) {
    const targetRooms = [`user:${payload.volunteerId}`, 'role:ADMIN'];
    this.emitToRooms(targetRooms, 'volunteer.assigned', {
      ...payload,
      id: `va-${Date.now()}`,
      createdAt: new Date().toISOString(),
    });
    // Also ping the specific volunteer
    this.emitToRooms(
      targetRooms,
      `volunteer.assigned.${payload.volunteerId}`,
      payload,
    );
  }

  emitNotification(notification: {
    title: string;
    message: string;
    type: string;
    targetUserIds?: string[];
  }) {
    const payload = {
      id: `notif-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      title: notification.title,
      message: notification.message,
      type: notification.type,
      read: false,
      createdAt: new Date().toISOString(),
    };
    this.logger.log(`Emitting notification: ${notification.title}`);

    if (notification.targetUserIds?.length) {
      const targetRooms = Array.from(
        new Set(notification.targetUserIds.map((uid) => `user:${uid}`)),
      );
      this.emitToRooms(targetRooms, 'notification', payload);
    } else {
      this.server.emit('notification', payload);
    }

    // Persist to database
    this.persistNotification(notification).catch((err) =>
      this.logger.warn('Failed to persist notification', err?.message),
    );
  }

  private async persistNotification(notification: {
    title: string;
    message: string;
    type: string;
    targetUserIds?: string[];
  }) {
    const data = {
      title: notification.title,
      message: notification.message,
      type: notification.type,
    };

    if (notification.targetUserIds?.length) {
      await this.notificationsService.createForAllUsers(
        notification.targetUserIds,
        data,
      );
    } else {
      // Broadcast: persist for all non-admin users
      const users = await this.usersRepository.find({
        where: { role: Not(Equal(UserRole.ADMIN)) },
        select: ['id'],
      });
      const userIds = users.map((u) => u.id);
      if (userIds.length > 0) {
        await this.notificationsService.createForAllUsers(userIds, data);
      }
    }
  }

  emitNearExpiryAlert(payload: { donationId: string; expiryTime: Date }) {
    this.server.emit('donation.near_expiry', payload);
  }
}
