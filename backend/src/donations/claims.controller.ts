import {
  Controller,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DonationsService } from './donations.service';
import { UpdateClaimStatusDto } from './dto/donations.dto';
import { DonationClaimStatus } from './entities/donation-claim.entity';

@ApiTags('Claims')
@Controller('claims')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class ClaimsController {
  constructor(private readonly donationsService: DonationsService) {}

  @Patch(':claimId/status')
  @ApiOperation({
    summary: 'Update individual donation claim lifecycle status',
  })
  @ApiResponse({
    status: 200,
    description: 'Claim status updated successfully',
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid transition or terminal claim state',
  })
  @ApiResponse({ status: 403, description: 'Forbidden for user or ownership' })
  @ApiResponse({ status: 404, description: 'Claim not found' })
  updateClaimStatus(
    @Param('claimId') claimId: string,
    @Body() body: UpdateClaimStatusDto,
    @Req() req: any,
  ) {
    return this.donationsService.updateClaimStatus(
      claimId,
      body.status,
      req.user.userId,
    );
  }

  @Patch(':claimId/deliver')
  @ApiOperation({ summary: 'Mark an individual donation claim as delivered' })
  @ApiResponse({ status: 200, description: 'Claim marked as delivered' })
  @ApiResponse({ status: 400, description: 'Invalid transition' })
  @ApiResponse({ status: 403, description: 'Forbidden for volunteer' })
  @ApiResponse({ status: 404, description: 'Claim not found' })
  deliverClaim(@Param('claimId') claimId: string, @Req() req: any) {
    return this.donationsService.updateClaimStatus(
      claimId,
      DonationClaimStatus.DELIVERED,
      req.user.userId,
    );
  }

  @Delete(':claimId')
  @ApiOperation({
    summary:
      'Cancel an unpicked donation claim and release its quantity back while donation is valid',
  })
  @ApiResponse({
    status: 200,
    description: 'Claim cancelled and quantity released',
  })
  @ApiResponse({
    status: 400,
    description: 'Claim cannot be cancelled or parent donation is expired',
  })
  @ApiResponse({ status: 403, description: 'Forbidden for user or ownership' })
  @ApiResponse({ status: 404, description: 'Claim not found' })
  cancelClaim(@Param('claimId') claimId: string, @Req() req: any) {
    return this.donationsService.cancelClaim(claimId, req.user.userId);
  }
}
