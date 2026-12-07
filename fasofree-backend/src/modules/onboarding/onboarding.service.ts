/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { DriverApplicationNote } from './driver-application-note.entity';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { User } from '../users/entities/user.entity';
import { BusinessesService } from '../businesses/businesses.service';
import { WalletService } from '../wallets/wallet.service';
import { UserRole as WalletUserRole } from '../wallets/entities/wallet.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { EmailService } from '../notifications/email.service';
import { KycService } from '../kyc/kyc.service';
import { KycDocumentType, KycStatus } from '../kyc/entities/kyc-document.entity';
import { UserRole } from '../users/entities/user-role.enum';
import { PromotionsService } from '../promotions/promotions.service';
import { PromotionKind } from '../promotions/entities/promotion.entity';
import { AgenciesService } from '../agencies/agencies.service';

/** Commission par défaut d'une agence de livraison (% des frais). */
const DEFAULT_AGENCY_COMMISSION_PCT = 10;

export interface Moderator {
  userId: string;
  role: UserRole;
}

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly businessesService: BusinessesService,
    private readonly walletService: WalletService,
    private readonly notificationsService: NotificationsService,
    private readonly emailService: EmailService,
    private readonly kycService: KycService,
    private readonly promotionsService: PromotionsService,
    private readonly agenciesService: AgenciesService,
  ) {}

  /**
   * 📋 Liste les candidatures (Marchands & Livreurs), filtrées par statut / type.
   */
  async list(
    status?: string,
    type?: string,
  ): Promise<User[]> {
    const query = this.userRepository
      .createQueryBuilder('user')
      .where('user.applicationStatus IS NOT NULL')
      .orderBy('user.createdAt', 'DESC');

    if (status) {
      const statuses = status
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (statuses.length > 1) {
        query.andWhere('user.applicationStatus IN (:...statuses)', { statuses });
      } else if (statuses.length === 1) {
        query.andWhere('user.applicationStatus = :status', { status: statuses[0] });
      }
    }
    if (type) {
      query.andWhere('user.applicationType = :type', { type });
    }

    return query.getMany();
  }

  private async findDriverApplication(id: string, type: 'DRIVER' | 'AGENCY' = 'DRIVER') {
    const user = await this.userRepository.findOneBy({ id, applicationType: type });
    if (!user?.applicationStatus) throw new NotFoundException('Candidature introuvable.');
    return user;
  }

  async pendingDriverCount() {
    return this.userRepository.countBy({
      applicationType: 'DRIVER',
      applicationStatus: In(['PENDING_APPROVAL', 'KYC_APPROVED']),
    });
  }

  async driverDetail(id: string, type: 'DRIVER' | 'AGENCY' = 'DRIVER') {
    const user = await this.findDriverApplication(id, type);
    const [documents, notes, reviewer] = await Promise.all([
      this.kycService.mine(id),
      this.userRepository.manager.find(DriverApplicationNote, {
        where: { applicationId: id }, order: { createdAt: 'DESC' }, take: 50,
      }),
      user.reviewedBy ? this.userRepository.findOne({
        where: { id: user.reviewedBy }, select: { id: true, fullName: true },
      }) : null,
    ]);
    const authors = notes.length ? await this.userRepository.find({
      where: { id: In([...new Set(notes.map(note => note.authorId))]) },
      select: { id: true, fullName: true },
    }) : [];
    return {
      id, fullName: user.fullName, phone: user.phone, email: user.email,
      status: user.applicationStatus, createdAt: user.createdAt,
      vehicleType: user.applicationData?.vehicleType ?? user.vehicleType ?? null,
      agencyName: type === 'AGENCY' ? user.applicationData?.agencyName ?? null : null,
      agencyAddress: type === 'AGENCY' ? user.applicationData?.agencyAddress ?? null : null,
      reviewedAt: user.reviewedAt, reviewedBy: reviewer?.fullName ?? user.reviewedBy,
      rejectionReason: user.rejectionReason,
      documents: documents.map(({ id: documentId, type, status, rejectionReason }) =>
        ({ id: documentId, type, status, rejectionReason })),
      notes: notes.map(({ id: noteId, text, createdAt, authorId }) =>
        ({ id: noteId, text, createdAt, author: authors.find(author => author.id === authorId)?.fullName ?? authorId })),
    };
  }

  async addDriverNote(id: string, authorId: string, text: string, type: 'DRIVER' | 'AGENCY' = 'DRIVER') {
    await this.findDriverApplication(id, type);
    await this.userRepository.manager.insert(DriverApplicationNote, {
      applicationId: id, authorId, text: text.trim(),
    });
    return { saved: true };
  }

  async reviewDriver(id: string, moderator: Moderator, reason?: string, type: 'DRIVER' | 'AGENCY' = 'DRIVER') {
    await this.findDriverApplication(id, type);
    if (reason == null) await this.approve(id, moderator);
    else await this.reject(id, moderator, reason);
    return { saved: true };
  }

  /**
   * ✅ Approuve une candidature :
   * - active le compte (isActive = true)
   * - génère un mot de passe temporaire (envoyé au candidat)
   * - crée le profil Business (Marchand) ou finalise le profil Livreur
   * - crée le portefeuille Koliwa (MERCHANT / DRIVER)
   */
  async approve(
    applicationId: string,
    moderator: Moderator,
    coverImage?: string,
  ): Promise<{ user: User; tempPassword: string }> {
    const user = await this.findPendingApplication(applicationId);

    // Vérification KYC obligatoire
    const kycDocs = await this.kycService.mine(applicationId);
    const approvedTypes = new Set(
      kycDocs
        .filter((d) => d.status === KycStatus.APPROVED)
        .map((d) => d.type),
    );

    if (!approvedTypes.has(KycDocumentType.IDENTITY_CARD)) {
      throw new BadRequestException(
        'La pièce d\'identité (CNI ou passeport) doit être validée par l\'administration avant l\'approbation.',
      );
    }
    if (user.applicationType === 'AGENCY' && !approvedTypes.has(KycDocumentType.COMPANY_REGISTRATION)) {
      throw new BadRequestException('Le justificatif d’immatriculation de la société doit être validé.');
    }

    if (user.applicationType === 'DRIVER') {
      if (!approvedTypes.has(KycDocumentType.DRIVER_LICENSE)) {
        throw new BadRequestException(
          'Le permis de conduire doit être validé par l\'administration avant l\'approbation.',
        );
      }
      if (
        String(user.applicationData?.vehicleType ?? '').toUpperCase() !== 'BICYCLE' &&
        !approvedTypes.has(KycDocumentType.VEHICLE_REGISTRATION)
      ) {
        throw new BadRequestException(
          'La carte grise doit être validée avant l’approbation de la candidature.',
        );
      }
    }

    const applicationType = user.applicationType;

    // 🔑 Mot de passe temporaire de première connexion (tous types) :
    // `FF-` + 64 bits en hex majuscules (19 caractères). L'ancien PIN 6 chiffres
    // des marchands (business admin) était trop court : sous le minimum de
    // 8 caractères exigé par le changement de mot de passe, et trop simple à
    // deviner. Même format pour tous → un seul comportement à transmettre.
    const tempPassword = `FF-${randomBytes(8).toString('hex').toUpperCase()}`;
    const salt = await bcrypt.genSalt(10);
    user.passwordHash = await bcrypt.hash(tempPassword, salt);
    user.isActive = true;
    user.applicationStatus = 'APPROVED';
    user.role =
      applicationType === 'MERCHANT'
        ? UserRole.BUSINESS_ADMIN
        : applicationType === 'AGENCY'
          ? UserRole.AGENCY
          : UserRole.DRIVER;
    user.reviewedBy = moderator.userId;
    user.reviewedAt = new Date();

    let businessId: string | undefined;
    let businessName: string | undefined;

    if (applicationType === 'MERCHANT') {
      await this.setupMerchantProfile(user, coverImage);
      // Récupérer le businessId créé pour le code promo
      const business = await this.businessesService.findByOwner(user.id);
      businessId = business?.id;
      businessName = business?.name;
    } else if (applicationType === 'DRIVER') {
      await this.setupDriverProfile(user);
    } else if (applicationType === 'AGENCY') {
      // 📦 Entreprise de livraison : on crée l'entité `delivery_agencies`
      // liée au compte utilisateur AGENCY. La commission est bornée à 0-100.
      const data = user.applicationData ?? {};
      const parsedCommission = Number(data.agencyCommissionPct);
      const commissionPct =
        Number.isFinite(parsedCommission) &&
        parsedCommission >= 0 &&
        parsedCommission <= 100
          ? parsedCommission
          : DEFAULT_AGENCY_COMMISSION_PCT;

      await this.userRepository.manager.transaction(async manager => {
        const claimed = await manager.update(User, {
          id: user.id, applicationType: 'AGENCY',
          applicationStatus: In(['PENDING_APPROVAL', 'KYC_APPROVED']),
        }, {
          passwordHash: user.passwordHash, isActive: true, role: user.role,
          applicationStatus: 'APPROVED', reviewedBy: user.reviewedBy, reviewedAt: user.reviewedAt,
        });
        if (!claimed.affected) throw new ConflictException('Ce dossier a déjà été traité.');
        await this.agenciesService.create({
        name: data.agencyName || user.fullName,
        phone: user.phone ?? undefined,
        email: user.email ?? undefined,
        commissionPct,
        isActive: true,
        isVerified: true,
        userId: user.id,
        }, manager);
      });
    }

    if (applicationType === 'DRIVER') {
      const result = await this.userRepository.update({
        id: user.id, applicationStatus: In(['PENDING_APPROVAL', 'KYC_APPROVED']),
      }, {
        passwordHash: user.passwordHash, isActive: true, role: user.role, vehicleType: user.vehicleType,
        applicationStatus: user.applicationStatus, reviewedBy: user.reviewedBy, reviewedAt: user.reviewedAt,
      });
      if (!result.affected) throw new ConflictException('Ce dossier a déjà été traité.');
    } else if (applicationType !== 'AGENCY') {
      await this.userRepository.save(user);
    }

    // 🎉 Marchand : e-mail de bienvenue enrichi + code promo
    if (applicationType === 'MERCHANT' && user.email) {
      const promoCode = await this.generateWelcomePromo(businessId);
      try {
        await this.emailService.sendWelcomeMerchantEmail(
          user.email,
          user.fullName,
          businessName || user.fullName,
          tempPassword,
          promoCode,
        );
      } catch (err) {
        this.logger.warn(`[Onboarding] Échec email bienvenue marchand: ${(err as Error).message}`);
      }
    }

    // 🎉 Notification multi-canal (SMS / WhatsApp / Push) en complément
    try {
      await this.notificationsService.sendApprovalNotification(user, tempPassword);
    } catch (err) {
      this.logger.warn(`[Onboarding] Échec notification approbation pour ${user.email}: ${(err as Error).message}`);
    }

    this.logger.log(
      `[Onboarding] Candidature ${applicationType} approuvée : ${user.email}`,
    );

    return { user, tempPassword };
  }

  /**
   * ❌ Rejette une candidature (motif obligatoire, conservé en base).
   */
  async reject(
    applicationId: string,
    moderator: Moderator,
    reason: string,
  ): Promise<User> {
    if (!reason?.trim()) {
      throw new BadRequestException('Le motif du rejet est obligatoire');
    }
    const user = await this.findPendingApplication(applicationId);

    user.applicationStatus = 'REJECTED';
    user.rejectionReason = reason.trim();
    user.reviewedBy = moderator.userId;
    user.reviewedAt = new Date();
    // isActive reste false : le compte ne peut pas se connecter.

    if (user.applicationType === 'DRIVER' || user.applicationType === 'AGENCY') {
      const result = await this.userRepository.update({
        id: user.id, applicationStatus: In(['PENDING_APPROVAL', 'KYC_APPROVED']),
      }, {
        applicationStatus: user.applicationStatus, rejectionReason: user.rejectionReason,
        reviewedBy: user.reviewedBy, reviewedAt: user.reviewedAt,
      });
      if (!result.affected) throw new ConflictException('Ce dossier a déjà été traité.');
    } else {
      await this.userRepository.save(user);
    }

    // ❌ Notification de refus multi-canal (email + push + SMS)
    try {
      await this.notificationsService.sendRejectionNotification(user, reason);
    } catch (err) {
      this.logger.warn(`[Onboarding] Échec notification rejet pour ${user.email}: ${(err as Error).message}`);
    }

    this.logger.log(
      `[Onboarding] Candidature rejetée : ${user.email} — ${reason}`,
    );

    return user;
  }

  /**
   * 🏪 Crée le profil Business du marchand approuvé (+ portefeuille MERCHANT).
   */
  private async setupMerchantProfile(user: User, coverImage?: string): Promise<void> {
    const data = user.applicationData ?? {};
    const business = await this.businessesService.create(
      {
        name: data.businessName || user.fullName,
        address: data.businessAddress || 'Ouagadougou',
        phone: user.phone || '',
        latitude:
          typeof data.latitude === 'number' ? data.latitude : 12.3714,
        longitude:
          typeof data.longitude === 'number' ? data.longitude : -1.5197,
        // Affiche fournie par l'admin au moment de l'approbation (optionnelle :
        // sans elle, le client affiche le fallback catégorie).
        ...(coverImage ? { coverImage } : {}),
      },
      user.id,
    );

    if (data.businessCategory) {
      await this.businessesService.update(business.id, {
        category: data.businessCategory,
      });
    }

    // 💰 Portefeuille marchand clé par businessId (convention WalletService)
    await this.walletService.getOrCreateWallet(
      business.id,
      WalletUserRole.MERCHANT,
    );
  }

  /**
   * 🏍️ Finalise le profil Livreur approuvé (+ portefeuille DRIVER).
   */
  private async setupDriverProfile(user: User): Promise<void> {
    const data = user.applicationData ?? {};
    if (data.vehicleType) {
      user.vehicleType = data.vehicleType;
    }

    // 💰 Portefeuille livreur clé par userId (convention WalletService)
    await this.walletService.getOrCreateWallet(user.id, WalletUserRole.DRIVER);
  }

  /**
   * 🎁 Génère un code promo de bienvenue pour un marchand approuvé.
   * Code : WELCOME-{4 hex chars} — 10% de réduction, valable 30 jours.
   */
  private async generateWelcomePromo(businessId?: string): Promise<string | null> {
    if (!businessId) return null;
    try {
      const code = `WELCOME-${randomBytes(2).toString('hex').toUpperCase()}`;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000); // 30 jours

      await this.promotionsService.create({
        code,
        kind: PromotionKind.PERCENTAGE,
        value: 10,
        startsAt: now.toISOString(),
        endsAt: expiresAt.toISOString(),
        minimumOrderAmount: 1000,
        usageLimit: 100,
      });

      this.logger.log(`[Onboarding] Code promo bienvenue créé : ${code} pour business ${businessId}`);
      return code;
    } catch (err) {
      this.logger.warn(`[Onboarding] Échec création promo bienvenue: ${(err as Error).message}`);
      return null;
    }
  }

  private async findPendingApplication(id: string): Promise<User> {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundException('Candidature introuvable');
    }
    // PENDING_APPROVAL : dossier déposé, KYC en cours.
    // KYC_APPROVED : tous les documents sont validés, le dossier attend
    // la décision finale (Approuver / Rejeter). Sans ce statut, l'approbation
    // échouait et le profil Business n'était jamais créé.
    if (
      user.applicationStatus !== 'PENDING_APPROVAL' &&
      user.applicationStatus !== 'KYC_APPROVED'
    ) {
      throw new BadRequestException('Cette candidature a déjà été traitée');
    }
    return user;
  }
}
