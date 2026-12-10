/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

  import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  ParseFilePipeBuilder,
  HttpStatus,
  Request as NestRequest,
  UnauthorizedException,
  Inject,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard } from '@nestjs/passport';
import { UsersService } from './users.service';
import { Audited } from '../audit/audited.decorator';
import { RolesGuard } from '../../core/security/roles.guard';
import { Roles } from '../../core/security/roles.decorator';
import { UserRole } from './entities/user-role.enum';
import { User } from './entities/user.entity';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { UpdateDriverStatusDto } from './dto/update-driver-status.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdatePaymentInfoDto } from './dto/update-payment-info.dto';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request as ExpressRequest } from 'express';
import { STORAGE_DRIVER } from '../upload/upload.tokens';

type RequestWithUser = ExpressRequest & {
  user?: { userId?: string; role?: UserRole };
};

@ApiTags('Users')
@ApiBearerAuth('JWT-auth')
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    @Inject(STORAGE_DRIVER)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private readonly storageDriver: any,
  ) {}

  // 👤 Route protégée : Récupérer son propre profil
  @UseGuards(AuthGuard('jwt'))
  @Get('me')
  @ApiOperation({ summary: "Obtenir le profil de l'utilisateur connecté" })
  async getProfile(@NestRequest() req: RequestWithUser) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.usersService.findProfileWithBusiness(userId);
  }

  // 👤 Route protégée : Mettre à jour son propre profil
  @UseGuards(AuthGuard('jwt'))
  @Patch('me')
  @ApiOperation({ summary: "Mettre à jour le profil de l'utilisateur connecté" })
  async updateProfile(
    @Body() dto: UpdateProfileDto,
    @NestRequest() req: RequestWithUser,
  ) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.usersService.updateProfile(userId, dto);
  }

  // 💰 Route protégée : Mettre à jour les informations de paiement Mobile Money
  @UseGuards(AuthGuard('jwt'))
  @Patch('me/payment-info')
  @ApiOperation({ summary: "Mettre à jour le numéro Mobile Money et l'opérateur de paiement" })
  async updatePaymentInfo(
    @Body() dto: UpdatePaymentInfoDto,
    @NestRequest() req: RequestWithUser,
  ) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.usersService.updatePaymentInfo(userId, dto);
  }

  // 📸 Mettre à jour l'avatar de profil (upload vers Cloudinary)
  @UseGuards(AuthGuard('jwt'))
  @Post('me/avatar')
  @ApiOperation({ summary: "Uploader un avatar de profil (JPEG, PNG, WebP — max 5 Mo)" })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('avatar'))
  async uploadAvatar(
    @UploadedFile(
      new ParseFilePipeBuilder()
        .addFileTypeValidator({
          fileType: /(jpg|jpeg|png|webp)$/i,
        })
        .addMaxSizeValidator({ maxSize: 5 * 1024 * 1024 })
        .build({
          errorHttpStatusCode: HttpStatus.BAD_REQUEST,
          exceptionFactory: () => {
            throw new BadRequestException(
              'Avatar: type non supporté ou fichier trop volumineux (max 5 Mo, JPEG/PNG/WebP)',
            );
          },
        }),
    )
    file: Express.Multer.File,
    @NestRequest() req: RequestWithUser,
  ) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }

    const result = await this.storageDriver.uploadFile(file, 'avatars');
    await this.usersService.updateAvatar(userId, result.url);
    return { avatarUrl: result.url };
  }

  // 🛵 Statut de disponibilité du livreur/coursier (DRIVER / COURIER)
  @UseGuards(AuthGuard('jwt'))
  @Patch('me/driver-status')
  @ApiOperation({
    summary:
      'Mettre à jour son statut de livreur (en ligne, position GPS, véhicule)',
  })
  async setDriverStatus(
    @Body() dto: UpdateDriverStatusDto,
    @NestRequest() req: RequestWithUser,
  ) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.usersService.setDriverStatus(userId, dto);
  }

  // 🗑️ Auto-suppression de compte (self-service)
  @UseGuards(AuthGuard('jwt'))
  @Delete('me')
  @ApiOperation({ summary: 'Supprimer son propre compte (self-service)' })
  async selfDelete(@NestRequest() req: RequestWithUser) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.usersService.selfDelete(userId);
  }

  // 📦 Exporter mes données personnelles (RGPD)
  @UseGuards(AuthGuard('jwt'))
  @Get('me/export')
  @ApiOperation({ summary: 'Exporter toutes ses données personnelles (RGPD)' })
  async exportData(@NestRequest() req: RequestWithUser) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.usersService.exportUserData(userId);
  }

  // 📋 Lister les utilisateurs (ADMIN / SUPPORT / SUPER_ADMIN)
  // La gestion des utilisateurs s'ouvre à l'admin et au support EN LECTURE
  // (filtres + pagination). Les écritures sensibles (créer un compte,
  // changer un rôle, supprimer) restent réservées au SUPER_ADMIN.
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.SUPPORT)
  @Get()
  @ApiOperation({
    summary: 'Lister les utilisateurs (ADMIN / SUPPORT / SUPER_ADMIN)',
  })
  async getAllUsers(
    @Query('role') role?: string,
    @Query('search') search?: string,
    @Query('applicationStatus') applicationStatus?: string,
    @Query('isActive') isActive?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.usersService.findAllForBackoffice({
      role: role || undefined,
      search: search || undefined,
      applicationStatus: applicationStatus || undefined,
      isActive:
        isActive === undefined
          ? undefined
          : isActive.toLowerCase() === 'true',
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  // 📊 Compteurs plateforme pour les dashboards ADMIN / SUPPORT.
  // Calculés en direct à chaque appel : c'est la source de vérité qui rend
  // les cartes de statistiques dynamiques (une candidature se reflète
  // immédiatement).
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.SUPPORT)
  @Get('platform-stats')
  @ApiOperation({
    summary: 'Statistiques plateforme (commerçants, clients, livreurs…)',
  })
  async getPlatformStats() {
    return this.usersService.getPlatformStats();
  }

  // 🛡️ Créer un utilisateur avec un rôle donné (réservé au Super Admin).
  // C'est l'UNIQUE moyen de créer des comptes ADMIN / SUPPORT / SUPER_ADMIN.
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  @Post()
  @Audited({ action: 'user.create', entityType: 'USER' })
  @ApiOperation({
    summary: 'Créer un utilisateur (SUPER_ADMIN) — seul moyen de créer un ADMIN/SUPPORT',
  })
  async createUser(
    @Body() dto: CreateUserDto,
    @NestRequest() req: RequestWithUser,
  ) {
    const operatorId = req.user?.userId;
    if (!operatorId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    const operator = await this.usersService.findById(operatorId);
    return this.usersService.create({
      email: dto.email,
      password: dto.password,
      role: dto.role ?? UserRole.CLIENT,
      fullName: dto.fullName,
      phone: dto.phone,
    });
  }

  // 🚫 Bannir / réactiver un compte
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  @Patch(':id/status')
  @Audited({ action: 'user.status.update', entityType: 'USER', entityParam: 'id' })
  @ApiOperation({ summary: 'Bannir ou réactiver un compte (SUPER_ADMIN)' })
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
    @NestRequest() req: RequestWithUser,
  ) {
    const operatorId = req.user?.userId;
    if (!operatorId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    const operator = await this.usersService.findById(operatorId);
    return this.usersService.setActiveStatus(operator, id, dto.isActive);
  }

  // 🔄 Changer le rôle d'un utilisateur
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  @Patch(':id/role')
  @Audited({ action: 'user.role.update', entityType: 'USER', entityParam: 'id' })
  @ApiOperation({ summary: 'Changer le rôle d’un utilisateur (SUPER_ADMIN)' })
  async updateRole(
    @Param('id') id: string,
    @Body() dto: UpdateUserRoleDto,
    @NestRequest() req: RequestWithUser,
  ) {
    const operatorId = req.user?.userId;
    if (!operatorId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    const operator = await this.usersService.findById(operatorId);
    return this.usersService.updateRole(operator, id, dto.role);
  }

  // 🗑️ Supprimer définitivement un compte (Super Admin)
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  @Delete(':id')
  @Audited({ action: 'user.delete', entityType: 'USER', entityParam: 'id' })
  @ApiOperation({ summary: 'Supprimer définitivement un utilisateur (SUPER_ADMIN)' })
  async deleteUser(
    @Param('id') id: string,
    @NestRequest() req: RequestWithUser,
  ) {
    const operatorId = req.user?.userId;
    if (!operatorId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    const operator = await this.usersService.findById(operatorId);
    return this.usersService.deleteUser(operator, id);
  }

  // 🔑 Réinitialiser le mot de passe (Super Admin)
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  @Post(':id/reset-password')
  @Audited({ action: 'user.password.reset', entityType: 'USER', entityParam: 'id' })
  @ApiOperation({ summary: 'Réinitialiser le mot de passe d\'un utilisateur (SUPER_ADMIN)' })
  async resetPassword(
    @Param('id') id: string,
    @Body('newPassword') newPassword: string,
    @NestRequest() req: RequestWithUser,
  ) {
    const operatorId = req.user?.userId;
    if (!operatorId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    if (!newPassword || newPassword.length < 8) {
      throw new BadRequestException('Le mot de passe doit faire au moins 8 caractères');
    }
    const operator = await this.usersService.findById(operatorId);
    return this.usersService.adminResetPassword(operator, id, newPassword);
  }
}
