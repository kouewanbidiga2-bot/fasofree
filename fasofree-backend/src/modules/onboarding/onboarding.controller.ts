/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Request,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../core/security/roles.decorator';
import { RolesGuard } from '../../core/security/roles.guard';
import { UserRole } from '../users/entities/user-role.enum';
import {
  ApproveApplicationDto,
  DriverApplicationNoteDto,
  ListApplicationsQueryDto,
  RejectApplicationDto,
} from './dto/application.dto';
import { OnboardingService } from './onboarding.service';
import { Request as ExpressRequest } from 'express';
import { Audited } from '../audit/audited.decorator';

const ADMIN_ROLES = [UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.SUPPORT];

type AuthRequest = ExpressRequest & {
  user?: { userId?: string; role?: UserRole };
};

@ApiTags('Onboarding')
@ApiBearerAuth('JWT-auth')
@Controller('users/applications')
@UseGuards(AuthGuard('jwt'), RolesGuard)
export class OnboardingController {
  constructor(private readonly onboardingService: OnboardingService) {}

  // 📋 Lister les candidatures (Marchands & Livreurs)
  @Get()
  @Roles(...ADMIN_ROLES)
  @ApiOperation({
    summary:
      'Lister les candidatures marchands & livreurs (statut, type, recherche)',
  })
  list(@Query() query: ListApplicationsQueryDto) {
    return this.onboardingService.list(query.status, query.type);
  }

  @Get('drivers')
  @Roles(...ADMIN_ROLES)
  @Header('Cache-Control', 'private, no-store')
  async listDrivers() {
    const drivers = await this.onboardingService.list(undefined, 'DRIVER');
    return drivers.map(({ id, fullName, applicationStatus, createdAt }) =>
      ({ id, fullName, status: applicationStatus, createdAt }));
  }

  @Get('drivers/pending-count')
  @Roles(...ADMIN_ROLES)
  @Header('Cache-Control', 'private, no-store')
  async pendingDriverCount() {
    return { count: await this.onboardingService.pendingDriverCount() };
  }

  @Get('drivers/:id')
  @Roles(...ADMIN_ROLES)
  @Header('Cache-Control', 'private, no-store')
  detailDriver(@Param('id', ParseUUIDPipe) id: string) {
    return this.onboardingService.driverDetail(id);
  }

  @Post('drivers/:id/notes')
  @Roles(...ADMIN_ROLES)
  noteDriver(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DriverApplicationNoteDto, @Request() req: AuthRequest) {
    return this.onboardingService.addDriverNote(id, req.user!.userId!, dto.text);
  }

  @Post('drivers/:id/approve')
  @Roles(...ADMIN_ROLES)
  @Audited({ action: 'onboarding.driver.approve', entityType: 'USER', entityParam: 'id' })
  approveDriver(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthRequest) {
    return this.onboardingService.reviewDriver(id, { userId: req.user!.userId!, role: req.user!.role! });
  }

  @Post('drivers/:id/reject')
  @Roles(...ADMIN_ROLES)
  @Audited({ action: 'onboarding.driver.reject', entityType: 'USER', entityParam: 'id' })
  rejectDriver(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectApplicationDto, @Request() req: AuthRequest) {
    return this.onboardingService.reviewDriver(id, { userId: req.user!.userId!, role: req.user!.role! }, dto.reason);
  }

  @Get('agencies')
  @Roles(...ADMIN_ROLES)
  @Header('Cache-Control', 'private, no-store')
  async listAgencies() {
    const agencies = await this.onboardingService.list(undefined, 'AGENCY');
    return agencies.map(({ id, fullName, applicationData, applicationStatus, createdAt }) => ({
      id, fullName: applicationData?.agencyName || fullName, status: applicationStatus, createdAt,
    }));
  }

  @Get('agencies/:id')
  @Roles(...ADMIN_ROLES)
  @Header('Cache-Control', 'private, no-store')
  detailAgency(@Param('id', ParseUUIDPipe) id: string) {
    return this.onboardingService.driverDetail(id, 'AGENCY');
  }

  @Post('agencies/:id/notes')
  @Roles(...ADMIN_ROLES)
  noteAgency(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DriverApplicationNoteDto, @Request() req: AuthRequest) {
    return this.onboardingService.addDriverNote(id, req.user!.userId!, dto.text, 'AGENCY');
  }

  @Post('agencies/:id/approve')
  @Roles(...ADMIN_ROLES)
  @Audited({ action: 'onboarding.agency.approve', entityType: 'USER', entityParam: 'id' })
  approveAgency(@Param('id', ParseUUIDPipe) id: string, @Request() req: AuthRequest) {
    return this.onboardingService.reviewDriver(id, { userId: req.user!.userId!, role: req.user!.role! }, undefined, 'AGENCY');
  }

  @Post('agencies/:id/reject')
  @Roles(...ADMIN_ROLES)
  @Audited({ action: 'onboarding.agency.reject', entityType: 'USER', entityParam: 'id' })
  rejectAgency(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectApplicationDto, @Request() req: AuthRequest) {
    return this.onboardingService.reviewDriver(id, { userId: req.user!.userId!, role: req.user!.role! }, dto.reason, 'AGENCY');
  }

  // ✅ Approuver une candidature
  @Post(':id/approve')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({
    summary:
      'Approuver une candidature : active le compte, crée le profil Business/Livreur + portefeuille, envoie les identifiants',
  })
  async approve(
    @Param('id') id: string,
    // DefaultValuePipe d'abord : l'app front envoie parfois aucun corps, et
    // class-validator plante sur `undefined` (TypeError → 500). On fournit une
    // instance vide que le ValidationPipe valide ensuite avec les mêmes règles
    // que le pipe global (whitelist strict).
    @Body(
      new DefaultValuePipe(new ApproveApplicationDto()),
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    )
    dto: ApproveApplicationDto,
    @Request() req: AuthRequest,
  ) {
    const result = await this.onboardingService.approve(
      id,
      {
        userId: req.user?.userId as string,
        role: req.user?.role as UserRole,
      },
      dto.coverImage,
    );
    // Return both user and temporary password for admin display
    return {
      user: result.user,
      tempPassword: result.tempPassword,
    };
  }

  // ❌ Rejeter une candidature (motif obligatoire)
  @Post(':id/reject')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Rejeter une candidature avec motif' })
  async reject(
    @Param('id') id: string,
    @Body() dto: RejectApplicationDto,
    @Request() req: AuthRequest,
  ) {
    return this.onboardingService.reject(
      id,
      { userId: req.user?.userId as string, role: req.user?.role as UserRole },
      dto.reason,
    );
  }
}
