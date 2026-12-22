import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseInterceptors,
  UploadedFiles,
  UseGuards,
  Req,
  BadRequestException,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { DonationsService } from './donations.service';
import { CloudinaryService } from '../common/cloudinary.service';
import {
  CreateDonationDto,
  ClaimDonationDto,
  CreateClaimDto,
  UpdateDonationStatusDto,
  GetDonationsQueryDto,
  GetClaimsQueryDto,
} from './dto/donations.dto';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiQuery,
  ApiConsumes,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

// ─── File upload validation ───────────────────────────────────────────────────
const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
];
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB per file

function validateUploadedFiles(files: Express.Multer.File[]): void {
  for (const file of files) {
    // 1. Reject non-image MIME types (pdf, exe, php, etc.)
    if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
      throw new BadRequestException(
        `File "${file.originalname}" is not allowed. ` +
          `Only JPEG, PNG, WEBP, and GIF images are accepted. ` +
          `Received: ${file.mimetype}`,
      );
    }
    // 2. Reject files over 5 MB
    if (file.size > MAX_FILE_SIZE_BYTES) {
      throw new BadRequestException(
        `File "${file.originalname}" exceeds the 5 MB size limit.`,
      );
    }
    // 3. Block double-extension attacks (e.g. malicious.php.jpg)
    const parts = file.originalname.split('.');
    if (parts.length > 2) {
      throw new BadRequestException(
        `File "${file.originalname}" has a suspicious double extension and was rejected.`,
      );
    }
  }
}

@ApiTags('Donations')
@Controller('donations')
export class DonationsController {
  constructor(
    private readonly donationsService: DonationsService,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  // ─── STATIC ROUTES FIRST (must come before any :id param routes) ─────────

  @Get()
  @ApiOperation({
    summary:
      'Get paginated food donations with optional PostGIS/radius discovery',
  })
  @ApiQuery({
    name: 'latitude',
    required: false,
    type: Number,
    description: 'Latitude for distance filtering',
  })
  @ApiQuery({
    name: 'longitude',
    required: false,
    type: Number,
    description: 'Longitude for distance filtering',
  })
  @ApiQuery({
    name: 'radiusMeters',
    required: false,
    type: Number,
    description: 'Search radius in meters (default: 5000)',
  })
  @ApiQuery({
    name: 'radius',
    required: false,
    type: Number,
    description: 'Legacy search radius in km (converted to meters)',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    type: String,
    description: 'Comma-separated statuses to filter (e.g. AVAILABLE,CLAIMED)',
  })
  @ApiQuery({
    name: 'foodType',
    required: false,
    type: String,
    description: 'Filter by food category (e.g. cooked, bakery)',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description: 'Page number (default: 1)',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Page size (default: 20, max: 100)',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated list of donations with metadata',
  })
  findAll(@Query() query: GetDonationsQueryDto) {
    return this.donationsService.findAll(query);
  }

  @Get('stats/monthly')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Get monthly donation stats for the authenticated user (NGO growth reports)',
  })
  @ApiResponse({
    status: 200,
    description: 'Monthly stats retrieved successfully',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getMonthlyStats(@Req() req: any) {
    return this.donationsService.getMonthlyStats(req.user.userId);
  }

  @Get('stats/community')
  @ApiOperation({
    summary: 'Get platform-wide community impact stats (public)',
  })
  @ApiResponse({
    status: 200,
    description: 'Community stats retrieved successfully',
  })
  async getCommunityStats() {
    return this.donationsService.getCommunityStats();
  }

  @Get('leaderboard')
  @ApiOperation({ summary: 'Get leaderboard rankings by karma points' })
  @ApiQuery({
    name: 'scope',
    required: false,
    enum: ['weekly', 'monthly', 'all'],
    description: 'Time scope (default: all)',
  })
  @ApiQuery({
    name: 'role',
    required: false,
    enum: ['DONOR', 'NGO', 'VOLUNTEER'],
    description: 'Filter by role',
  })
  @ApiResponse({
    status: 200,
    description: 'Leaderboard retrieved successfully',
  })
  async getLeaderboard(
    @Query('scope') scope: string = 'all',
    @Query('role') role?: string,
  ) {
    return this.donationsService.getLeaderboard(scope, role);
  }

  @Get('my-claims')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get paginated claims belonging to the authenticated NGO',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated claims for the authenticated NGO',
  })
  async getMyClaims(@Req() req: any, @Query() query: GetClaimsQueryDto) {
    return this.donationsService.getMyClaims(req.user.userId, query);
  }

  @Get('my-donations')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Get paginated donations created by the authenticated donor with claim breakdown',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated donations for the authenticated donor',
  })
  async getMyDonations(@Req() req: any, @Query() query: GetDonationsQueryDto) {
    return this.donationsService.getMyDonations(req.user.userId, query);
  }

  @Get('my-deliveries')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get claims/deliveries assigned to the current volunteer',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    type: String,
    description: 'Optional status filter (e.g. DELIVERED)',
  })
  @ApiResponse({
    status: 200,
    description: 'Claim deliveries for the volunteer',
  })
  async getMyDeliveries(@Req() req: any, @Query('status') status?: string) {
    return this.donationsService.getVolunteerDeliveries(
      req.user.userId,
      status,
    );
  }

  // ─── PARAMETERISED ROUTES ─────────────────────────────────────────────────

  @Get(':id/claims')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get paginated claims associated with a donation (role-scoped)',
  })
  @ApiResponse({ status: 200, description: 'Paginated claims for donation' })
  @ApiResponse({ status: 403, description: 'Forbidden for user role' })
  @ApiResponse({ status: 404, description: 'Donation not found' })
  getDonationClaims(
    @Param('id') id: string,
    @Query() query: GetClaimsQueryDto,
    @Req() req: any,
  ) {
    return this.donationsService.getDonationClaims(
      id,
      { userId: req.user.userId, role: req.user.role },
      query,
    );
  }

  @Post(':id/claims')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Create a partial or full quantity claim against a donation (NGO)',
  })
  @ApiResponse({ status: 201, description: 'Claim created successfully' })
  @ApiResponse({
    status: 400,
    description: 'Invalid quantity or expired donation',
  })
  @ApiResponse({
    status: 403,
    description: 'Only verified active NGOs can claim',
  })
  @ApiResponse({
    status: 409,
    description: 'Requested quantity exceeds remaining available quantity',
  })
  @ApiResponse({ status: 404, description: 'Donation not found' })
  createClaim(
    @Param('id') id: string,
    @Body() createClaimDto: CreateClaimDto,
    @Req() req: any,
  ) {
    return this.donationsService.createClaim(
      id,
      createClaimDto,
      req.user.userId,
    );
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get sanitized donation details by ID' })
  @ApiResponse({ status: 200, description: 'Donation details retrieved' })
  @ApiResponse({ status: 403, description: 'Not authorized to view details' })
  @ApiResponse({ status: 404, description: 'Donation not found' })
  findOne(@Param('id') id: string, @Req() req: any) {
    return this.donationsService.findOneById(id, {
      userId: req.user.userId,
      role: req.user.role,
    });
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a new food donation' })
  @ApiResponse({ status: 201, description: 'Donation created successfully' })
  @ApiResponse({
    status: 400,
    description: 'Validation error or invalid file type',
  })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FilesInterceptor('images', 5, {
      storage: memoryStorage(),
      limits: { fileSize: MAX_FILE_SIZE_BYTES },
    }),
  )
  async create(
    @Body() createDonationDto: CreateDonationDto,
    @UploadedFiles() files: Array<Express.Multer.File>,
    @Req() req: any,
  ) {
    if (files && files.length > 0) {
      validateUploadedFiles(files);
      const imageUrls = await this.cloudinaryService.uploadImages(files);
      createDonationDto.imageUrls = imageUrls;
    }
    return this.donationsService.create(createDonationDto, req.user.userId);
  }

  @Patch(':id/claim')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Claim a food donation (NGO only)' })
  @ApiResponse({ status: 200, description: 'Donation claimed successfully' })
  @ApiResponse({
    status: 400,
    description: 'Invalid request or expired donation',
  })
  @ApiResponse({ status: 409, description: 'Donation already claimed' })
  @ApiResponse({ status: 404, description: 'Donation not found' })
  claim(
    @Param('id') id: string,
    @Body() claimDto: ClaimDonationDto,
    @Req() req: any,
  ) {
    return this.donationsService.claim(id, claimDto, req.user.userId);
  }

  @Patch(':id/status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update food donation status' })
  @ApiResponse({
    status: 200,
    description: 'Donation status updated successfully',
  })
  @ApiResponse({ status: 400, description: 'Invalid status transition' })
  @ApiResponse({
    status: 403,
    description: 'Forbidden for user role or ownership',
  })
  @ApiResponse({ status: 404, description: 'Donation not found' })
  updateStatus(
    @Param('id') id: string,
    @Body() updateDto: UpdateDonationStatusDto,
    @Req() req: any,
  ) {
    return this.donationsService.updateStatus(
      id,
      updateDto.status,
      req.user.userId,
    );
  }

  @Patch(':id/deliver')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Mark a food donation as delivered' })
  @ApiResponse({
    status: 200,
    description: 'Donation marked as delivered successfully',
  })
  @ApiResponse({
    status: 400,
    description: 'Donation already delivered or mismatch',
  })
  @ApiResponse({ status: 404, description: 'Donation not found' })
  markAsDelivered(@Param('id') id: string, @Req() req: any) {
    return this.donationsService.updateStatus(
      id,
      'DELIVERED' as any,
      req.user.userId,
    );
  }

  @Patch(':id/cancel')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Cancel a donation listing before pickup (owning Donor or Admin only)',
  })
  @ApiResponse({
    status: 200,
    description: 'Donation cancelled and open unpicked claims closed',
  })
  @ApiResponse({
    status: 400,
    description: 'Donation already picked up, delivered, expired, or cancelled',
  })
  @ApiResponse({ status: 403, description: 'Forbidden for user or role' })
  @ApiResponse({ status: 404, description: 'Donation not found' })
  cancelDonationPatch(@Param('id') id: string, @Req() req: any) {
    return this.donationsService.cancelDonation(id, req.user.userId);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Soft-cancel a donation listing before pickup (owning Donor or Admin only)',
  })
  @ApiResponse({
    status: 200,
    description: 'Donation cancelled and open unpicked claims closed',
  })
  @ApiResponse({
    status: 400,
    description: 'Donation already picked up, delivered, expired, or cancelled',
  })
  @ApiResponse({ status: 403, description: 'Forbidden for user or role' })
  @ApiResponse({ status: 404, description: 'Donation not found' })
  cancelDonationDelete(@Param('id') id: string, @Req() req: any) {
    return this.donationsService.cancelDonation(id, req.user.userId);
  }
}
