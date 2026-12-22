import { ApiProperty } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  TicketPriority,
  TicketStatus,
} from '../entities/support-ticket.entity';
import { FlagStatus } from '../entities/flagged-donation.entity';

export class CreateTicketDto {
  @ApiProperty({ example: 'Pickup delay at gate' })
  @IsString()
  @MinLength(3)
  @MaxLength(160)
  subject: string;

  @ApiProperty({ example: 'Security requires gate pass number for pickup.' })
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  description: string;

  @ApiProperty({ required: false, enum: TicketPriority })
  @IsOptional()
  @IsEnum(TicketPriority)
  priority?: TicketPriority;
}

export class UpdateTicketDto {
  @ApiProperty({ required: false, enum: TicketStatus })
  @IsOptional()
  @IsEnum(TicketStatus)
  status?: TicketStatus;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  adminNote?: string;
}

export class FlagDonationDto {
  @ApiProperty()
  @IsUUID()
  donationId: string;

  @ApiProperty({ example: 'Packaging appears damaged' })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason: string;
}

export class UpdateFlaggedDonationDto {
  @ApiProperty({ enum: FlagStatus })
  @IsEnum(FlagStatus)
  status: FlagStatus;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  adminNote?: string;
}
