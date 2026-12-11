/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { isRetiredAdminPassword } from './retired-admin-password';
import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Raw, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { User, NotificationChannel } from '../users/entities/user.entity';
import { UserRole } from '../users/entities/user-role.enum';
import { Brand } from '../brands/entities/brand.entity';
import { Business } from '../businesses/entities/business.entity';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { AccountSpace, accountRoles } from './dto/account-space';
import { ApplyDto } from './dto/apply.dto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { USER_REGISTERED } from '../promotions/events/promotion.events';
import { SubscriptionService } from '../subscriptions/subscription.service';
import { KycService } from '../kyc/kyc.service';
import { KycDocumentType } from '../kyc/entities/kyc-document.entity';
import { UsersService } from '../users/users.service';
import { OtpService } from '../otp/otp.service';
import { EmailService } from '../notifications/email.service';
import { LegalService } from '../legal/legal.service';
import { AcceptedDocDto } from '../legal/dto/legal.dto';

/** Champs fichiers KYC acceptés dans la candidature multipart */
const KYC_FILE_FIELDS: Record<string, KycDocumentType> = {
  identityCard: KycDocumentType.IDENTITY_CARD,
  driverLicense: KycDocumentType.DRIVER_LICENSE,
  vehicleRegistration: KycDocumentType.VEHICLE_REGISTRATION,
  companyRegistration: KycDocumentType.COMPANY_REGISTRATION,
};

const emailMatch = (email: string) =>
  Raw(column => `LOWER(${column}) = :normalizedEmail`, { normalizedEmail: email.trim().toLowerCase() });

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  // 🛡️ ANTI-BRUTE-FORCE PAR IDENTIFIANT (indépendant de l'IP)
  // Compte les échecs de connexion par e-mail/téléphone : une attaque qui
  // change d'IP à chaque essai reste bloquée. Fenêtre glissante de 15 min.
  private readonly loginFailures = new Map<
    string,
    { count: number; resetAt: number }
  >();
  private static readonly IDENTIFIER_MAX_FAILURES = 5;
  private static readonly IDENTIFIER_WINDOW_MS = 15 * 60 * 1000;
  private static readonly LOGIN_FAILURES_CAP = 50000;

  private assertLoginAllowed(identifier: string) {
    const key = identifier.trim().toLowerCase();
    const entry = this.loginFailures.get(key);
    if (!entry) return;
    if (entry.resetAt <= Date.now()) {
      this.loginFailures.delete(key);
      return;
    }
    if (entry.count >= AuthService.IDENTIFIER_MAX_FAILURES) {
      throw new HttpException(
        'Trop de tentatives de connexion. Réessayez dans 15 minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private recordLoginFailure(identifier: string) {
    const key = identifier.trim().toLowerCase();
    const now = Date.now();
    const entry = this.loginFailures.get(key);
    if (!entry || entry.resetAt <= now) {
      if (this.loginFailures.size >= AuthService.LOGIN_FAILURES_CAP) {
        this.loginFailures.clear();
      }
      this.loginFailures.set(key, {
        count: 1,
        resetAt: now + AuthService.IDENTIFIER_WINDOW_MS,
      });
      return;
    }
    entry.count += 1;
  }

  private clearLoginFailures(identifier: string) {
    this.loginFailures.delete(identifier.trim().toLowerCase());
  }

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Brand)
    private readonly brandRepository: Repository<Brand>,
    @InjectRepository(Business)
    private readonly businessRepository: Repository<Business>,
    private readonly jwtService: JwtService,
    private readonly events: EventEmitter2,
    private readonly subscriptionService: SubscriptionService,
    private readonly kycService: KycService,
    private readonly usersService: UsersService,
    private readonly otpService: OtpService,
    private readonly configService: ConfigService,
    private readonly emailService: EmailService,
    private readonly legalService: LegalService,
  ) {}

  // 📝 1. Inscription d'un nouvel utilisateur
  async register(dto: RegisterDto, ip?: string) {
    // ⚖️ PACK LÉGAL : l'inscription est BLOQUÉE tant que CGU + politique de
    // confidentialité (versions courantes) ne sont pas acceptées.
    const acceptedDocs = await this.legalService.assertOnboardingDocs(
      dto.acceptedDocs ?? [],
    );

    // Vérifier si l'email ou le téléphone existe déjà
    const existingUser = await this.userRepository.findOne({
      where: [
        { email: emailMatch(dto.email), role: UserRole.CLIENT },
        { phone: dto.phone, role: UserRole.CLIENT },
      ],
    });

    if (existingUser) {
      throw new ConflictException(
        'Un compte existe déjà avec cet email ou ce numéro de téléphone',
      );
    }

    // 🔒 Hachage du mot de passe avec Bcrypt (Salt factor = 10)
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(dto.password, salt);

    // 🛡️ SÉCURITÉ : L'inscription publique ne crée QUE des comptes CLIENT.
    // Les rôles sensibles (SUPER_ADMIN, ADMIN, SUPPORT) ne peuvent être
    // créés que par un SUPER_ADMIN connecté via POST /users.
    const user = this.userRepository.create({
      fullName: dto.fullName,
      email: dto.email.trim().toLowerCase(),
      phone: dto.phone,
      passwordHash,
      role: UserRole.CLIENT,
      preferredNotificationChannel:
        dto.preferredNotificationChannel || NotificationChannel.EMAIL,
      referralCode: `${dto.fullName
        .replace(/[^A-Za-z]/g, '')
        .slice(0, 6)
        .toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`,
    });

    await this.userRepository.save(user);

    // ⚖️ Enregistrement de la preuve d'acceptation (case à cocher, horodatée).
    // Non bloquant en cas d'échec DB : la validation stricte a déjà eu lieu
    // dans assertOnboardingDocs.
    await this.recordOnboardingAcceptances(user.id, acceptedDocs, ip);

    try {
      this.events.emit(USER_REGISTERED, {
        userId: user.id,
        referralCode: dto.referralCode,
        // 🔗 Code affilié transmis par le front (cookie `aff_code` lu au
        // montage, ou paramètre `?ref=` de l'URL). L'AffiliateService
        // l'écoute et rattache le client au commerce correspondant.
        affiliateCode: dto.affiliateCode ?? null,
      });
    } catch (err) {
      this.logger.warn(
        `Event USER_REGISTERED emit failed: ${(err as Error).message}`,
      );
    }

    const tokenPayload = this.generateToken(user);

    // Auto-send OTP for email/phone verification
    try {
      await this.otpService.sendOtp(user.id);
      this.logger.log(`[Register] OTP envoye automatiquement a ${user.email}`);
    } catch (err) {
      this.logger.warn(
        `[Register] Echec envoi OTP automatique: ${(err as Error).message}`,
      );
    }

    return tokenPayload;
  }

  // 🚦 1bis. Candidature MARCHAND / LIVREUR (onboarding avec KYC)
  async apply(
    dto: ApplyDto,
    files?: Record<string, Express.Multer.File[]>,
    ip?: string,
  ): Promise<{ message: string; applicationId: string; role: string }> {
    if (dto.role === 'DRIVER') {
      if (!files?.identityCard?.length || !files?.driverLicense?.length) {
        throw new BadRequestException('La pièce d’identité et le permis sont obligatoires.');
      }
      if (dto.vehicleType?.toUpperCase() !== 'BICYCLE' && !files?.vehicleRegistration?.length) {
        throw new BadRequestException('La carte grise du véhicule est obligatoire.');
      }
    }
    // ⚖️ PACK LÉGAL : la candidature exige aussi l'acceptation des CGU +
    // politique de confidentialité (JSON stringifié dans le multipart).
    let acceptedDocs: AcceptedDocDto[];
    try {
      acceptedDocs = JSON.parse(
        dto.acceptedDocsJson ?? '[]',
      ) as AcceptedDocDto[];
    } catch {
      throw new BadRequestException(
        'acceptedDocsJson invalide : JSON attendu de la forme [{"docCode":"FR-CGU-001","docVersion":"1.0"}, ...]',
      );
    }
    acceptedDocs = await this.legalService.assertOnboardingDocs(acceptedDocs);

    // Validation métier des champs spécifiques au rôle
    if (dto.role === 'MERCHANT') {
      if (!dto.businessName || !dto.businessAddress) {
        throw new BadRequestException(
          "Le nom et l'adresse du commerce sont obligatoires pour une candidature marchand",
        );
      }
    }
    // 📦 Entreprise de livraison : raison sociale + siège obligatoires.
    if (dto.role === 'AGENCY') {
      if (!files?.identityCard?.length || !files?.companyRegistration?.length) {
        throw new BadRequestException('La pièce d’identité du responsable et le justificatif d’immatriculation de la société sont obligatoires.');
      }
      if (!dto.agencyName || !dto.agencyAddress) {
        throw new BadRequestException(
          "La raison sociale et l'adresse de l'entreprise de livraison sont obligatoires",
        );
      }
    }

    // 🔒 SÉCURITÉ : l'inscription publique ne crée QUE des candidats en attente.
    // Le compte est désactivé (isActive=false) jusqu'à l'approbation par
    // l'administration. Le rôle final est posé immédiatement mais le JWT est
    // inutilisable (JwtStrategy re-vérifie isActive à chaque requête).
    const targetRole =
      dto.role === 'MERCHANT'
        ? UserRole.BUSINESS_ADMIN
        : dto.role === 'AGENCY'
          ? UserRole.AGENCY
          : UserRole.DRIVER;

    const applicationData: Record<string, any> = {
      role: dto.role,
    };

    if (dto.role === 'MERCHANT') {
      applicationData.businessName = dto.businessName;
      applicationData.businessAddress = dto.businessAddress;
      if (dto.businessCategory) {
        applicationData.businessCategory = dto.businessCategory;
      }
      if (dto.latitude !== undefined && dto.longitude !== undefined) {
        applicationData.latitude = dto.latitude;
        applicationData.longitude = dto.longitude;
      }
    } else if (dto.role === 'AGENCY') {
      applicationData.agencyName = dto.agencyName;
      applicationData.agencyAddress = dto.agencyAddress;
      if (dto.agencyCommissionPct) {
        applicationData.agencyCommissionPct = dto.agencyCommissionPct;
      }
      if (dto.latitude !== undefined && dto.longitude !== undefined) {
        applicationData.latitude = dto.latitude;
        applicationData.longitude = dto.longitude;
      }
    } else {
      if (dto.vehicleType) applicationData.vehicleType = dto.vehicleType;
      if (dto.driverLicenseNumber) {
        applicationData.driverLicenseNumber = dto.driverLicenseNumber;
      }
      if (dto.hasAirConditioning !== undefined) {
        applicationData.hasAirConditioning = dto.hasAirConditioning;
      }
      if (dto.vehicleCategory) {
        applicationData.vehicleCategory = dto.vehicleCategory;
      }
    }

    // Une candidature et un compte client ont des identifiants de compte distincts.
    const existingUser = await this.userRepository.findOne({
      where: [
        { email: emailMatch(dto.email), role: Not(UserRole.CLIENT) },
        { phone: dto.phone, role: Not(UserRole.CLIENT) },
        { email: emailMatch(dto.email), role: UserRole.CLIENT, applicationType: Not(IsNull()) },
        { phone: dto.phone, role: UserRole.CLIENT, applicationType: Not(IsNull()) },
      ],
    });
    if (existingUser) {
      throw new ConflictException('Un compte professionnel existe déjà avec cet e-mail ou ce téléphone.');
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(dto.password, salt);

    const user = this.userRepository.create({
      fullName: dto.fullName,
      email: dto.email.trim().toLowerCase(),
      phone: dto.phone,
      passwordHash,
      role: targetRole,
      isActive: false,
      applicationStatus: 'PENDING_APPROVAL',
      applicationType: dto.role,
      applicationData,
      preferredNotificationChannel:
        dto.preferredNotificationChannel || NotificationChannel.EMAIL,
      referralCode: `${dto.fullName
        .replace(/[^A-Za-z]/g, '')
        .slice(0, 6)
        .toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`,
    });

    await this.userRepository.save(user);

    // ⚖️ Preuve d'acceptation des documents légaux (case à cocher).
    await this.recordOnboardingAcceptances(user.id, acceptedDocs, ip);

    // 📎 Documents KYC fournis dans la candidature (via KycService existant)
    if (files) {
      for (const [field, type] of Object.entries(KYC_FILE_FIELDS)) {
        const uploaded = files[field];
        if (uploaded && uploaded.length > 0) {
          await this.kycService.submit(user.id, type, uploaded[0]);
        }
      }
    }

    return {
      message:
        'Candidature envoyée avec succès. Notre équipe examine votre dossier ; vous recevrez vos identifiants après validation.',
      applicationId: user.id,
      role: dto.role,
    };
  }

  // ⚖️ Pak légal : enregistre les acceptations CGU/confidentialité d'une
  // candidature. Non bloquant en cas d'échec DB (la validation stricte a déjà
  // eu lieu dans assertOnboardingDocs) — on trace quand même l'erreur.
  private async recordOnboardingAcceptances(
    userId: string,
    acceptedDocs: AcceptedDocDto[],
    ip?: string,
  ): Promise<void> {
    try {
      await this.legalService.recordAcceptances(
        userId,
        acceptedDocs,
        'case-a-cocher',
        'web',
        ip,
      );
    } catch (err) {
      this.logger.error(
        `[Auth] Échec enregistrement acceptations légales pour ${userId}: ${(err as Error).message}`,
      );
    }
  }

  // 🛡️ Paramètres anti-brute-force (compte)
  private static readonly MAX_FAILED_LOGIN_ATTEMPTS = 5;
  private static readonly LOGIN_LOCK_DURATION_MS = 15 * 60 * 1000; // 15 min

  // 🔑 2. Connexion (email OU téléphone)
  async login(dto: LoginDto) {
    const identifier = dto.email.trim();

    // 🛡️ Blocage AVANT toute requête DB si trop d'échecs récents.
    this.assertLoginAllowed(identifier);

    // Détecter si c'est un téléphone (commence par + ou contient 8+ chiffres)
    const isPhone = /^\+?\d{8,}$/.test(identifier.replace(/\s/g, ''));

    const qb = this.userRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash');

    if (isPhone) {
      qb.where('user.phone = :identifier', { identifier });
    } else {
      qb.where('LOWER(user.email) = LOWER(:identifier)', { identifier });
    }

    const user = await qb
      .andWhere('user.role IN (:...roles)', { roles: accountRoles[dto.space ?? 'client'] })
      .getOne();

    if (!user || !user.passwordHash) {
      this.recordLoginFailure(identifier);
      throw new UnauthorizedException('Identifiants invalides pour cet espace.');
    }

    // 🛡️ Vérification du verrouillage de compte (anti-brute-force)
    if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
      const remaining = Math.ceil(
        (new Date(user.lockedUntil).getTime() - Date.now()) / 60000,
      );
      throw new UnauthorizedException(
        `Compte temporairement verrouillé. Réessayez dans ${remaining} minute(s).`,
      );
    }

    // Vérification du mot de passe
    if (user.role === UserRole.SUPER_ADMIN && isRetiredAdminPassword(dto.password)) {
      throw new UnauthorizedException('Identifiants invalides. Utilisez Mot de passe oublié pour réactiver votre accès.');
    }

    const isPasswordValid = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );
    if (!isPasswordValid) {
      // 🛡️ Incrémenter le compteur d'échecs et verrouiller si seuil atteint
      const newAttempts = (user.failedLoginAttempts || 0) + 1;
      const updateData: Record<string, any> = {
        failedLoginAttempts: newAttempts,
      };
      if (newAttempts >= AuthService.MAX_FAILED_LOGIN_ATTEMPTS) {
        updateData.lockedUntil = new Date(
          Date.now() + AuthService.LOGIN_LOCK_DURATION_MS,
        );
        this.logger.warn(
          `[Auth] Compte ${user.email} verrouillé après ${newAttempts} échecs.`,
        );
      }
      await this.userRepository.update(user.id, updateData);
      this.recordLoginFailure(identifier);
      throw new UnauthorizedException('Identifiants invalides');
    }

    if (
      user.applicationStatus === 'PENDING_APPROVAL' ||
      user.applicationStatus === 'KYC_APPROVED'
    ) {
      throw new ForbiddenException(
        "Votre compte est en cours d'examen par Koliwa. Vous recevrez vos identifiants après validation de votre dossier.",
      );
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Ce compte est désactivé');
    }

    // 🔐 L'OTP est envoyé uniquement à l'inscription (register).
    // Pour un compte non vérifié, l'utilisateur peut renvoyer un code
    // depuis la page de vérification (POST /auth/send-otp).
    // 🛡️ Connexion réussie : réinitialiser le compteur d'échecs
    if (user.failedLoginAttempts && user.failedLoginAttempts > 0) {
      await this.userRepository.update(user.id, {
        failedLoginAttempts: 0,
        lockedUntil: null,
      });
    }

    // 🛡️ Connexion réussie : on remet le compteur par identifiant à zéro.
    this.clearLoginFailures(identifier);

    if (user.isEmailVerified) {
      return this.generateToken(user);
    }

    return this.generateToken(user, true);
  }

  // 👤 3. Obtenir le profil utilisateur connecté
  async getMe(userId: string) {
    const user = await this.userRepository.findOne({ where: { id: userId } });

    if (!user) {
      throw new UnauthorizedException('Utilisateur introuvable');
    }

    const result: Record<string, any> = {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      role: user.role,
      isActive: user.isActive,
      referralCode: user.referralCode,
      isEmailVerified: user.isEmailVerified,
      isPhoneVerified: user.isPhoneVerified,
      isPremium: await this.resolveIsPremium(user),
      applicationStatus: user.applicationStatus,
      applicationType: user.applicationType,
      vehicleType: user.vehicleType,
      isOnline: user.isOnline ?? false,
      isAvailable: user.isAvailable ?? false,
    };

    // 🏷️ Pour les marchands : inclure les marques et agences
    if (user.role === UserRole.BUSINESS_ADMIN) {
      const brands = await this.brandRepository.find({
        where: { ownerId: user.id },
        relations: { businesses: true },
      });

      if (brands.length > 0) {
        const brand = brands[0];
        result.brandId = brand.id;
        result.brandName = brand.name;
        result.branches = brand.businesses.map((b) => ({
          id: b.id,
          name: b.name,
          address: b.address,
          isOpen: b.isOpen,
        }));
        result.businessId = brand.businesses[0]?.id || null;
      } else {
        const business = await this.businessRepository.findOne({
          where: { ownerId: user.id },
        });
        if (business) {
          result.businessId = business.id;
        }
      }
    }

    return result;
  }

  // 💎 Client abonné Koliwa Pass VIP ? (frais de plateforme offerts)
  private async resolveIsPremium(user: User): Promise<boolean> {
    try {
      if (!user || user.role !== UserRole.CLIENT) return false;
      return await this.subscriptionService.isVipActive(user.id);
    } catch (err) {
      this.logger.warn(
        `resolveIsPremium failed for ${user?.id}: ${(err as Error).message}`,
      );
      return false;
    }
  }

  // 🔑 5. Demande de réinitialisation du mot de passe
  async forgotPassword(email: string, space: AccountSpace = 'client'): Promise<void> {
    const result = await this.usersService.generatePasswordResetToken(email, accountRoles[space]);
    if (!result) {
      // Ne jamais révéler si l'email existe ou non (sécurité)
      return;
    }

    const base = (
      this.configService.get<string>('CLIENT_URL') ||
      'https://www.fasofree.site'
    ).replace(/\/+$/, '');
    const resetUrl = `${base}/auth?space=${space}&token=${result.token}`;

    try {
      const sent = await this.emailService.sendPasswordResetEmail(
        email,
        result.fullName,
        resetUrl,
      );
      if (sent) {
        this.logger.log(`Email de réinitialisation envoyé à ${email}`);
      }
    } catch (err) {
      this.logger.warn(
        `Échec envoi email réinitialisation pour ${email}: ${(err as Error).message}`,
      );
    }
  }

  // 🔑 6. Réinitialiser le mot de passe avec le token
  async resetPassword(token: string, newPassword: string) {
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
      throw new BadRequestException('Ce lien de réinitialisation est invalide. Demandez un nouveau lien.');
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      throw new BadRequestException(
        'Le mot de passe doit contenir au moins 8 caractères',
      );
    }
    return this.usersService.resetPassword(token, newPassword);
  }

  // 🔑 7. Changer le mot de passe (utilisateur connecté)
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ) {
    if (!currentPassword || !newPassword) {
      throw new BadRequestException(
        'Mot de passe actuel et nouveau mot de passe requis',
      );
    }
    if (newPassword.length < 8) {
      throw new BadRequestException(
        'Le nouveau mot de passe doit contenir au moins 8 caractères',
      );
    }
    return this.usersService.changePassword(
      userId,
      currentPassword,
      newPassword,
    );
  }

  // 🎟️ 4. Génération du Jeton JWT avec format frontend-compatible
  private async generateToken(user: User, requiresVerification = false) {
    try {
      const payload: Record<string, any> = { sub: user.id, role: user.role };

      // 🏷️ Pour les marchands : inclure businessId dans le JWT (pour WebSocket room)
      if (user.role === UserRole.BUSINESS_ADMIN) {
        const brands = await this.brandRepository.find({
          where: { ownerId: user.id },
          relations: { businesses: true },
        });
        if (brands.length > 0) {
          payload.businessId = brands[0].businesses[0]?.id || null;
          payload.brandId = brands[0].id;
        } else {
          const business = await this.businessRepository.findOne({
            where: { ownerId: user.id },
          });
          if (business) {
            payload.businessId = business.id;
          }
        }
      }

      const accessToken = this.jwtService.sign(payload);

      const result: Record<string, any> = {
        access_token: accessToken,
        user: {
          id: user.id,
          fullName: user.fullName,
          email: user.email,
          phone: user.phone,
          role: user.role,
          isActive: user.isActive,
          isPremium: await this.resolveIsPremium(user),
          isEmailVerified: user.isEmailVerified,
          isPhoneVerified: user.isPhoneVerified,
        },
      };

      // 🏷️ Pour les marchands : inclure les marques et agences
      if (user.role === UserRole.BUSINESS_ADMIN) {
        const brands = await this.brandRepository.find({
          where: { ownerId: user.id },
          relations: { businesses: true },
        });

        if (brands.length > 0) {
          const brand = brands[0]; // Marchand = 1 marque
          result.user.brandId = brand.id;
          result.user.brandName = brand.name;
          result.user.branches = brand.businesses.map((b) => ({
            id: b.id,
            name: b.name,
            address: b.address,
            isOpen: b.isOpen,
          }));
          // L'agence par défaut est la première
          result.user.businessId = brand.businesses[0]?.id || null;
        } else {
          // Fallback : chercher le business par ownerId (pas de marque)
          const business = await this.businessRepository.findOne({
            where: { ownerId: user.id },
          });
          if (business) {
            result.user.businessId = business.id;
          }
        }
      }

      if (requiresVerification) {
        result.requiresVerification = true;
      }

      return result;
    } catch (err) {
      this.logger.error(
        `generateToken FAILED for user ${user?.id}: ${(err as Error).message}`,
        (err as Error).stack,
      );
      throw err;
    }
  }
}
