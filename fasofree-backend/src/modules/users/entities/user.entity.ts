/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { UserRole } from './user-role.enum';

export enum NotificationChannel {
  EMAIL = 'EMAIL',
  WHATSAPP = 'WHATSAPP',
  SMS = 'SMS',
  PUSH = 'PUSH',
}

export enum VehicleType {
  BICYCLE = 'BICYCLE',
  MOTORCYCLE = 'MOTORCYCLE',
  CAR = 'CAR',
}

export enum VehicleCategory {
  BERLINE = 'BERLINE',
  SUV = 'SUV',
  PREMIUM = 'PREMIUM',
}

export enum MobileMoneyProvider {
  WAVE = 'WAVE',
  ORANGE_MONEY = 'ORANGE_MONEY',
  MOOV_MONEY = 'MOOV_MONEY',
  TELECEL_MONEY = 'TELECEL_MONEY',
}

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 100 })
  fullName: string;

  @Column({ type: 'varchar', length: 150 })
  email: string;

  // Nullable : un compte peut n'avoir que son email (ex. superadmin
  // collaborateur, aucun numéro libre — l'unicité reste sur la colonne).
  @Column({ type: 'varchar', length: 20, nullable: true })
  phone: string | null;

  // 💰 NUMÉRO MOBILE MONEY DÉDIÉ AUX PAIEMENTS (retraits / dépôts)
  // Séparé du numéro de contact (phone) pour éviter les conflits.
  @Column({ type: 'varchar', length: 20, nullable: true })
  mobileMoneyNumber?: string | null;

  @Column({
    type: 'enum',
    enum: MobileMoneyProvider,
    nullable: true,
  })
  mobileMoneyProvider?: MobileMoneyProvider | null;

  @Column({ type: 'text', nullable: true })
  fcmToken?: string;

  @Column({ type: 'varchar', length: 500, nullable: true })
  avatarUrl?: string | null;

  // 🔗 Lien de suivi marchand qui a amené ce client (ex. "FF-RESTO123")
  @Column({ type: 'varchar', length: 32, nullable: true })
  affiliateCode?: string | null;

  @Column({
    type: 'enum',
    enum: NotificationChannel,
    default: NotificationChannel.EMAIL,
  })
  preferredNotificationChannel: NotificationChannel;

  @Column({ type: 'varchar', length: 16, unique: true, nullable: true })
  referralCode: string | null;

  // 🛡️ SÉCURITÉ : select: false empêche le mot de passe hashé de fuiter dans les réponses JSON
  @Column({ type: 'varchar', select: false })
  passwordHash: string;

  @Column({
    type: 'enum',
    enum: UserRole,
    default: UserRole.CLIENT,
  })
  role: UserRole;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  // 🚫 MÉTADONNÉES DE BANNISSEMENT
  @Column({ type: 'text', nullable: true })
  banReason?: string | null;

  @Column({ type: 'uuid', nullable: true })
  bannedBy?: string | null;

  @Column({ type: 'timestamp', nullable: true })
  bannedAt?: Date | null;

  // 🚦 ONBOARDING MARCHANDS & LIVREURS
  // Compte candidat créé via POST /auth/apply puis examiné par l'administration.
  @Column({ type: 'varchar', length: 20, nullable: true })
  applicationStatus?: string | null; // PENDING_APPROVAL | KYC_APPROVED | APPROVED | REJECTED

  @Column({ type: 'varchar', length: 20, nullable: true })
  applicationType?: string | null; // MERCHANT | DRIVER

  // 📦 Données de candidature (profil commerce / véhicule) au format JSON
  @Column({ type: 'jsonb', nullable: true })
  applicationData?: Record<string, any> | null;

  @Column({ type: 'uuid', nullable: true })
  reviewedBy?: string | null;

  @Column({ type: 'timestamp', nullable: true })
  reviewedAt?: Date | null;

  @Column({ type: 'text', nullable: true })
  rejectionReason?: string | null;

  // 🏢 AGCENCE PARTENAIRE (dispatch multi-niveaux, Niveau 2)
  // Agence de livraison à laquelle appartient ce compte (comptes AGENCY
  // et chauffeurs rattachés à une flotte partenaire).
  @Column({ type: 'uuid', nullable: true })
  @Index()
  agencyId?: string | null;

  // 🚚 CHAMPS LIVREUR / COURSIER (DISPATCH)
  @Column({ type: 'double precision', nullable: true })
  latitude?: number;

  @Column({ type: 'double precision', nullable: true })
  longitude?: number;

  @Column({ type: 'boolean', default: false })
  isOnline: boolean;

  @Column({ type: 'boolean', default: true })
  isAvailable: boolean;

  @Column({ type: 'float', nullable: true })
  averageRating?: number;

  // 🏍️ Type de véhicule du livreur (BICYCLE, MOTORCYCLE, CAR)
  // Utilisé par le dispatch pour préférer une moto/VTC sur les courses Koliwa Ride.
  @Column({ type: 'varchar', length: 20, nullable: true })
  vehicleType?: VehicleType | string;

  // 🚗 Confort / catégorie du véhicule (BERLINE, SUV, PREMIUM) — réservé aux voitures
  @Column({ type: 'varchar', length: 20, nullable: true })
  vehicleCategory?: VehicleCategory | string;

  // ❄️ Véhicule climatisé (pour Koliwa Ride)
  @Column({ type: 'boolean', default: false })
  hasAirConditioning: boolean;

  // 🔑 RÉINITIALISATION MOT DE PASSE
  @Column({ type: 'varchar', nullable: true, select: false })
  passwordResetToken?: string | null;

  @Column({ type: 'timestamp', nullable: true, select: false })
  passwordResetExpires?: Date | null;

  // 📧📱 VÉRIFICATION DU COMPTE (OTP)
  @Column({ type: 'boolean', default: false })
  isEmailVerified: boolean;

  @Column({ type: 'boolean', default: false })
  isPhoneVerified: boolean;

  // 🛡️ SÉCURITÉ ANTI-BRUTE-FORCE : verrouillage de compte après N échecs
  // de connexion. failedLoginAttempts compte les échecs consécutifs ;
  // lockedUntil est la date jusqu'à laquelle le compte est verrouillé.
  @Column({ type: 'int', default: 0 })
  failedLoginAttempts: number;

  @Column({ type: 'timestamp', nullable: true })
  lockedUntil?: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
