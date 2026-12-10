/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import {
  Controller,
  BadRequestException,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Get,
  Request,
  UseGuards,
  UploadedFiles,
  UseInterceptors,
  Ip,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { accountSpaces, type AccountSpace } from './dto/account-space';
import { ApplyDto } from './dto/apply.dto';
import { AuthGuard } from '@nestjs/passport';
import { ApiOperation, ApiTags, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  // 📝 Route publique : POST /auth/register
  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 300000 } })
  @ApiOperation({ summary: 'Créer un compte utilisateur' })
  async register(@Body() dto: RegisterDto, @Ip() ip: string) {
    return this.authService.register(dto, ip);
  }

  // 🚦 Route publique : POST /auth/apply (Candidature Marchand / Livreur avec KYC)
  @Post('apply')
  @Throttle({ default: { limit: 5, ttl: 300000 } })
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      "Candidater comme Marchand ou Livreur (KYC). Le compte est créé en attente d'approbation.",
  })
  @UseInterceptors(
    FileFieldsInterceptor([
      { name: 'identityCard', maxCount: 1 },
      { name: 'driverLicense', maxCount: 1 },
      { name: 'vehicleRegistration', maxCount: 1 },
      { name: 'companyRegistration', maxCount: 1 },
    ]),
  )
  async apply(
    @Body() dto: ApplyDto,
    @UploadedFiles() files?: Record<string, Express.Multer.File[]>,
    @Ip() ip?: string,
  ) {
    return this.authService.apply(dto, files, ip);
  }

  // 🔑 Route publique : POST /auth/login (Renvoie 200 OK au lieu de 201 Created)
  @HttpCode(HttpStatus.OK)
  @Post('login')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'Se connecter et obtenir un JWT' })
  async login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  // 👤 Route protégée : GET /auth/me (Obtenir le profil utilisateur connecté)
  @Get('me')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Obtenir le profil utilisateur connecté' })
  async getMe(@Request() req) {
    return this.authService.getMe(req.user.userId);
  }

  // 🔑 Demande de réinitialisation du mot de passe
  @HttpCode(HttpStatus.OK)
  @Post('forgot-password')
  @Throttle({ default: { limit: 3, ttl: 300000 } })
  @ApiOperation({ summary: 'Demander un lien de réinitialisation du mot de passe' })
  async forgotPassword(@Body('email') email: string, @Body('space') space: AccountSpace = 'client') {
    if (typeof email !== 'string' || !email.trim() || !accountSpaces.includes(space)) {
      throw new BadRequestException('Adresse e-mail ou espace invalide.');
    }
    await this.authService.forgotPassword(email, space);
    return { message: 'Si cet email existe, un lien de réinitialisation a été envoyé.' };
  }

  // 🔑 Réinitialiser le mot de passe avec le token
  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  @Throttle({ default: { limit: 5, ttl: 300000 } })
  @ApiOperation({ summary: 'Réinitialiser le mot de passe avec le token reçu' })
  async resetPassword(
    @Body('token') token: string,
    @Body('newPassword') newPassword: string,
  ) {
    return this.authService.resetPassword(token, newPassword);
  }

  // 🔑 Changer le mot de passe (utilisateur connecté)
  @HttpCode(HttpStatus.OK)
  @Post('change-password')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Changer son mot de passe (connecté)' })
  async changePassword(
    @Request() req,
    @Body('currentPassword') currentPassword: string,
    @Body('newPassword') newPassword: string,
  ) {
    return this.authService.changePassword(req.user.userId, currentPassword, newPassword);
  }
}
