import { User, UserRole } from '../../auth/entities/user.entity';
import {
  Donation,
  DonationStatus,
} from '../../donations/entities/donation.entity';
import {
  DonationClaim,
  DonationClaimStatus,
} from '../../donations/entities/donation-claim.entity';
import { roundToTwoDecimals } from '../transformers/numeric.transformer';

export interface SafeUserProjection {
  id?: string;
  name?: string;
  organizationName?: string | null;
  organizationType?: string | null;
  role?: UserRole;
  isVerified?: boolean;
  isActive?: boolean;
  isBlacklisted?: boolean;
  blacklistReason?: string | null;
  blacklistedAt?: Date | null;
  unblacklistedAt?: Date | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  phone?: string | null;
  email?: string;
  trustScore?: number;
  vehicleType?: string | null;
  vehicleNumber?: string | null;
}

export interface DonationRequesterContext {
  userId?: string;
  role?: UserRole;
}

export function sanitizeUserForPublicOrParticipant(
  user: Partial<User> | null | undefined,
  options: { includeContact?: boolean; includeAdminFields?: boolean } = {},
): SafeUserProjection | undefined {
  if (!user) return undefined;

  const projected: SafeUserProjection = {};

  if (user.id !== undefined) {
    projected.id = user.id;
  }
  if (user.name !== undefined) {
    projected.name = user.name;
  }

  if (user.organizationName !== undefined) {
    projected.organizationName = user.organizationName;
  }
  if (user.organizationType !== undefined) {
    projected.organizationType = user.organizationType;
  }
  if (user.role !== undefined) {
    projected.role = user.role;
  }
  if (user.isVerified !== undefined) {
    projected.isVerified = user.isVerified;
  }
  if (user.address !== undefined) {
    projected.address = user.address;
  }
  if (options.includeContact && user.latitude !== undefined) {
    projected.latitude = user.latitude;
  }
  if (options.includeContact && user.longitude !== undefined) {
    projected.longitude = user.longitude;
  }
  if (user.trustScore !== undefined) {
    projected.trustScore = user.trustScore;
  }
  if (options.includeContact && user.phone !== undefined) {
    projected.phone = user.phone;
  }
  if (options.includeContact && user.vehicleType !== undefined) {
    projected.vehicleType = user.vehicleType;
  }
  if (options.includeContact && user.vehicleNumber !== undefined) {
    projected.vehicleNumber = user.vehicleNumber;
  }
  if (options.includeAdminFields) {
    if (user.isActive !== undefined) {
      projected.isActive = user.isActive;
    }
    if (user.isBlacklisted !== undefined) {
      projected.isBlacklisted = user.isBlacklisted;
    }
    if (user.blacklistReason !== undefined) {
      projected.blacklistReason = user.blacklistReason;
    }
    if (user.blacklistedAt !== undefined) {
      projected.blacklistedAt = user.blacklistedAt;
    }
    if (user.unblacklistedAt !== undefined) {
      projected.unblacklistedAt = user.unblacklistedAt;
    }
    if (user.email !== undefined) {
      projected.email = user.email;
    }
    if (user.phone !== undefined) {
      projected.phone = user.phone;
    }
  }

  return projected;
}

export function sanitizeClaimResponse<T extends Partial<DonationClaim>>(
  claim: T,
  requester?: DonationRequesterContext | null,
  options: { includeDonation?: boolean } = { includeDonation: true },
): T {
  if (!claim || typeof claim !== 'object') {
    return claim;
  }

  const isAdmin = requester?.role === UserRole.ADMIN;
  const parentDonation = (claim as Partial<DonationClaim>).donation;
  const isParticipant =
    Boolean(requester?.userId) &&
    (requester?.userId === claim.ngoId ||
      requester?.userId === claim.volunteerId ||
      requester?.userId === parentDonation?.donorId);

  const isActiveHandover =
    claim.status === DonationClaimStatus.CLAIMED ||
    claim.status === DonationClaimStatus.PICKED_UP;

  const includeContact = isAdmin || (isParticipant && isActiveHandover);
  const sanitized: Record<string, any> = { ...claim };

  if (sanitized.ngo) {
    sanitized.ngo = sanitizeUserForPublicOrParticipant(sanitized.ngo, {
      includeContact,
      includeAdminFields: isAdmin,
    });
  }

  if (sanitized.volunteer) {
    sanitized.volunteer = sanitizeUserForPublicOrParticipant(
      sanitized.volunteer,
      {
        includeContact,
        includeAdminFields: isAdmin,
      },
    );
  }

  if (options.includeDonation && sanitized.donation) {
    const parentCopy = { ...sanitized.donation };
    delete parentCopy.claims;
    sanitized.donation = sanitizeDonationResponse(parentCopy, requester, {
      forceIncludeContact: includeContact,
    });
  } else if (!options.includeDonation) {
    delete sanitized.donation;
  }

  return sanitized as T;
}

export function sanitizeDonationResponse<T extends Partial<Donation>>(
  donation: T,
  requester?: DonationRequesterContext | null,
  options?: { forceIncludeContact?: boolean },
): T {
  if (!donation || typeof donation !== 'object') {
    return donation;
  }

  const isAdmin = requester?.role === UserRole.ADMIN;
  const isDonor =
    Boolean(requester?.userId) && requester?.userId === donation.donorId;
  const rawClaims = Array.isArray((donation as any).claims)
    ? ((donation as any).claims as DonationClaim[])
    : null;

  const requesterHasMatchingClaim = Boolean(
    requester?.userId &&
    rawClaims?.some(
      (c) => c.ngoId === requester.userId || c.volunteerId === requester.userId,
    ),
  );

  const isParticipant =
    Boolean(requester?.userId) &&
    (isDonor ||
      requester?.userId === donation.claimedById ||
      requester?.userId === donation.volunteerId ||
      requesterHasMatchingClaim);

  const isActiveHandover =
    donation.status === DonationStatus.CLAIMED ||
    donation.status === DonationStatus.PARTIALLY_CLAIMED ||
    donation.status === DonationStatus.FULLY_CLAIMED ||
    donation.status === DonationStatus.PARTIALLY_DELIVERED ||
    donation.status === DonationStatus.PICKED_UP;

  const includeContact =
    options?.forceIncludeContact !== undefined
      ? options.forceIncludeContact || isAdmin
      : isAdmin || (isParticipant && isActiveHandover);

  const sanitized: Record<string, any> = { ...donation };

  if (
    sanitized.quantity !== undefined &&
    sanitized.quantity !== null &&
    Number.isFinite(Number(sanitized.quantity))
  ) {
    const totalQty = roundToTwoDecimals(Number(sanitized.quantity));
    const claimedQty = roundToTwoDecimals(
      Number(sanitized.claimedQuantity || 0),
    );
    sanitized.claimedQuantity = claimedQty;
    sanitized.pickedUpQuantity = roundToTwoDecimals(
      Number(sanitized.pickedUpQuantity || 0),
    );
    sanitized.deliveredQuantity = roundToTwoDecimals(
      Number(sanitized.deliveredQuantity || 0),
    );
    sanitized.remainingQuantity = Math.max(
      0,
      roundToTwoDecimals(totalQty - claimedQty),
    );
  }

  if (sanitized.donor) {
    sanitized.donor = sanitizeUserForPublicOrParticipant(sanitized.donor, {
      includeContact,
      includeAdminFields: isAdmin,
    });
  }

  if (sanitized.claimedBy) {
    sanitized.claimedBy = sanitizeUserForPublicOrParticipant(
      sanitized.claimedBy,
      {
        includeContact,
        includeAdminFields: isAdmin,
      },
    );
  }

  if (sanitized.volunteer) {
    sanitized.volunteer = sanitizeUserForPublicOrParticipant(
      sanitized.volunteer,
      {
        includeContact,
        includeAdminFields: isAdmin,
      },
    );
  }

  if (rawClaims) {
    if (isAdmin || isDonor) {
      sanitized.claims = rawClaims.map((claim) =>
        sanitizeClaimResponse(
          { ...claim, donation } as DonationClaim,
          requester,
          { includeDonation: false },
        ),
      );
    } else if (requester?.userId) {
      sanitized.claims = rawClaims
        .filter(
          (claim) =>
            claim.ngoId === requester.userId ||
            claim.volunteerId === requester.userId,
        )
        .map((claim) =>
          sanitizeClaimResponse(
            { ...claim, donation } as DonationClaim,
            requester,
            { includeDonation: false },
          ),
        );
    } else {
      delete sanitized.claims;
    }
  }

  return sanitized as T;
}
