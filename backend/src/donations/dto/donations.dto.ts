import { ApiProperty } from '@nestjs/swagger';
import {
  IsString,
  IsNumber,
  IsDateString,
  IsOptional,
  Min,
  Max,
  IsEnum,
  IsInt,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { DonationStatus } from '../entities/donation.entity';
import { DonationClaimStatus } from '../entities/donation-claim.entity';

const toOptionalNumber = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return Number(value);
};

export class CreateDonationDto {
  @ApiProperty({
    example: 'Vegetable Biryani',
    description: 'Name of the food item',
  })
  @IsString()
  name: string;

  @ApiProperty({ example: 'donor-123', description: 'ID of the donor' })
  @IsString()
  donorId: string;

  @ApiProperty({
    example: 'Green Restaurant',
    description: 'Name of the donor',
  })
  @IsString()
  donorName: string;

  @ApiProperty({ required: false, description: 'Food description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ description: 'Hygiene checklist' })
  @IsOptional()
  // Automatically parse the JSON string from FormData back to an Object
  @Transform(({ value }) => {
    if (typeof value === 'string') {
      try {
        return JSON.parse(value);
      } catch {
        return value;
      }
    }
    return value;
  })
  hygiene?: any;

  @ApiProperty({ required: false, description: 'Donor trust score' })
  @IsOptional()
  @Type(() => Number)
  donorTrustScore?: number;

  @ApiProperty({ example: 'cooked', description: 'Type of food' })
  @IsString()
  foodType: string;

  @ApiProperty({ example: 50, description: 'Quantity' })
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  quantity: number;

  @ApiProperty({ example: 'kg', description: 'Unit' })
  @IsString()
  unit: string;

  @ApiProperty({
    example: '2025-01-30T10:00:00Z',
    description: 'Preparation time',
  })
  @IsDateString()
  preparationTime: string;

  @ApiProperty({ example: 17.6868, description: 'Latitude', required: false })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiProperty({
    example: 83.2185,
    description: 'Longitude',
    required: false,
  })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiProperty({ required: false, description: 'Address' })
  @IsOptional()
  @IsString()
  address?: string;

  @ApiProperty({ required: false, description: 'Image URLs', type: [String] })
  @IsOptional()
  @IsString({ each: true })
  imageUrls?: string[];

  @ApiProperty({ example: '2025-01-31T10:00:00Z', description: 'Expiry time' })
  @IsDateString()
  expiryTime: string;
}

export class ClaimDonationDto {
  @ApiProperty({
    example: 30,
    description:
      'Requested quantity to claim from the remaining available donation quantity (optional only for legacy full-claim clients)',
    required: false,
  })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  quantity?: number;

  @ApiProperty({
    example: '2025-01-30T15:00:00Z',
    description: 'Estimated pickup time',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  estimatedPickupTime?: string;

  @ApiProperty({
    example: 120,
    description:
      'Optional claim hold duration in minutes (capped at original donation expiry)',
    required: false,
  })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  expiresInMinutes?: number;
}

export class CreateClaimDto {
  @ApiProperty({
    example: 30,
    description: 'Quantity to claim (must be > 0 and <= remainingQuantity)',
  })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  quantity: number;

  @ApiProperty({
    example: '2025-01-30T15:00:00Z',
    description: 'Estimated pickup time',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  estimatedPickupTime?: string;

  @ApiProperty({
    example: 120,
    description:
      'Optional claim hold duration in minutes (capped at original donation expiry)',
    required: false,
  })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  expiresInMinutes?: number;
}

export class UpdateClaimStatusDto {
  @ApiProperty({
    enum: DonationClaimStatus,
    example: DonationClaimStatus.PICKED_UP,
  })
  @IsEnum(DonationClaimStatus)
  status: DonationClaimStatus;
}

export class GetClaimsQueryDto {
  @ApiProperty({ required: false, type: String })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiProperty({ required: false, type: Number, default: 1 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiProperty({ required: false, type: Number, default: 20 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class UpdateDonationStatusDto {
  @ApiProperty({ enum: DonationStatus, example: DonationStatus.PICKED_UP })
  @IsEnum(DonationStatus)
  status: DonationStatus;
}

export class GetDonationsQueryDto {
  @ApiProperty({ required: false, type: Number })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiProperty({ required: false, type: Number })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiProperty({
    required: false,
    type: Number,
    description: 'Search radius in meters (default: 5000)',
  })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  @Min(1)
  radiusMeters?: number;

  @ApiProperty({
    required: false,
    type: Number,
    description: 'Legacy search radius in km (converted to meters)',
  })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  @Min(0.001)
  radius?: number;

  @ApiProperty({ required: false, type: String })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiProperty({ required: false, type: String })
  @IsOptional()
  @IsString()
  foodType?: string;

  @ApiProperty({ required: false, type: Number, default: 1 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiProperty({ required: false, type: Number, default: 20 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
