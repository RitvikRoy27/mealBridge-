import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsString, MinLength } from 'class-validator';
import { DonationStatus } from '../../donations/entities/donation.entity';

export class AdminOverrideStatusDto {
  @ApiProperty({
    enum: [DonationStatus.AVAILABLE, DonationStatus.EXPIRED],
    description: 'Target donation status for explicit admin override',
  })
  @IsEnum(DonationStatus)
  status: DonationStatus;

  @ApiProperty({
    example: 'Emergency release: assigned NGO could not reach pickup point',
    description: 'Mandatory audit reason for administrative override',
  })
  @IsString()
  @MinLength(5)
  reason: string;
}
