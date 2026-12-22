import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MinLength } from 'class-validator';

export class BlacklistDonorDto {
  @ApiProperty({
    example:
      'Repeatedly posted misleading food expiry details and cancelled claimed listings',
    description:
      'Mandatory policy violation reason for blacklisting a donor account',
  })
  @IsString()
  @MinLength(5)
  reason: string;
}

export class UnblacklistDonorDto {
  @ApiProperty({
    required: false,
    example: 'Reviewed appeal and verified donor compliance',
    description:
      'Optional audit reason for removing a donor from the blacklist',
  })
  @IsOptional()
  @IsString()
  reason?: string;
}
