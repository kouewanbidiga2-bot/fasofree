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
  OneToMany,
  OneToOne,
} from 'typeorm';
import { OrderItem } from './order-item.entity';
import { Transaction } from '../../payments/entities/transaction.entity';

export enum OrderStatus {
  PENDING = 'PENDING',
  // 📅 Commande à l'avance : payée mais pas encore due. Le cron
  // `releaseScheduledOrders` la fait passer à PAID (et la dispatche)
  // quand `scheduledFor` est atteint.
  SCHEDULED = 'SCHEDULED',
  AWAITING_PAYMENT = 'AWAITING_PAYMENT',
  PAID = 'PAID',
  IN_PREPARATION = 'IN_PREPARATION',
  READY_FOR_PICKUP = 'READY_FOR_PICKUP',
  DRIVER_ASSIGNED = 'DRIVER_ASSIGNED',
  PROCESSING = 'PROCESSING',
  IN_DELIVERY = 'IN_DELIVERY',
  DELIVERED_PENDING_CONFIRMATION = 'DELIVERED_PENDING_CONFIRMATION',
  DELIVERED = 'DELIVERED',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
  FAILED = 'FAILED',
  DISPUTED = 'DISPUTED',
  REFUNDED = 'REFUNDED',
}

export enum OrderType {
  MERCHANT = 'MERCHANT', // Commande chez un marchand (panier d'articles)
  P2P_DELIVERY = 'P2P_DELIVERY', // Course à la demande (Point A vers Point B)
  DELIVERY = 'DELIVERY', // Legacy - pour compatibilité
  PICKUP = 'PICKUP', // Add for AnalyticsService
  RIDE = 'RIDE',
  EXPRESS = 'EXPRESS',
}

/**
 * 🚗 Options de confort pour Koliwa Ride
 */
export enum RideOption {
  ECONOMY = 'ECONOMY',       // Moto — tarif de base
  COMFORT = 'COMFORT',       // Moto premium / climatisé
  PREMIUM = 'PREMIUM',       // VTC / Berline — climatisé, espace
}

/**
 * 📦 Type de fulfillment (mode de retrait)
 */
export enum FulfillmentType {
  DELIVERY = 'DELIVERY', // Livraison à domicile
  PICKUP = 'PICKUP', // Click & Collect (À emporter)
  DINE_IN = 'DINE_IN', // Consommation sur place / Réservation
}

@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('UQ_orders_trackingReference', { unique: true })
  @Column({ type: 'varchar', length: 20, nullable: true })
  trackingReference?: string | null;

  @Index()
  @Column({ type: 'varchar', nullable: true })
  clientId: string | null;

  @Index('UQ_orders_guestCheckoutKeyHash', { unique: true })
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  guestCheckoutKeyHash?: string | null;

  @Index()
  @Column({ type: 'uuid', nullable: true })
  businessId: string;

  // 🏷️ Agence (branch) — null = commande legacy
  @Index()
  @Column({ type: 'uuid', nullable: true })
  branchId: string;

  @Column({ type: 'enum', enum: OrderType, default: OrderType.MERCHANT })
  orderType: OrderType;

  @Column({
    type: 'enum',
    enum: FulfillmentType,
    default: FulfillmentType.DELIVERY,
  })
  fulfillmentType: FulfillmentType;

  // 🚗 Option de confort Koliwa Ride (ECONOMY / COMFORT / PREMIUM)
  // Nullable pour les commandes non-RIDE (MERCHANT, P2P_DELIVERY)
  @Column({ type: 'varchar', length: 20, nullable: true })
  rideOption?: RideOption | null;

  @Column({ type: 'jsonb', nullable: true })
  fulfillmentDetails?: {
    tableNumber?: string;
    reservationTime?: string;
    numberOfGuests?: number;
    notes?: string;
  };

  // 📅 Livraison souhaitée pour une commande à l'avance (bloc H).
  // `null` = livraison immédiate (cas historique). Présent + statut
  // SCHEDULED = la commande est payée mais attend son heure de libération.
  @Column({ type: 'timestamp', nullable: true })
  scheduledFor?: Date | null;

  @Index()
  @Index('idx_orders_status')
  @Column({ type: 'enum', enum: OrderStatus, default: OrderStatus.PENDING })
  status: OrderStatus;

  // --- 💰 COLONNES FINANCIÈRES ---
  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
    transformer: { to: (v) => v, from: (v) => parseFloat(v) },
  })
  productsSubtotal: number;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
    transformer: { to: (v) => v, from: (v) => parseFloat(v) },
  })
  deliveryFee: number;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
    transformer: { to: (v) => v, from: (v) => parseFloat(v) },
  })
  totalAmount: number;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
    transformer: { to: (v) => v, from: (v) => parseFloat(v) },
  })
  platformCommission: number;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
    transformer: { to: (v) => v, from: (v) => parseFloat(v) },
  })
  merchantPayoutAmount: number;

  // --- 🧾 VENTILATION FINANCIÈRE (Modèle hybride Koliwa) ---
  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
    transformer: { to: (v) => v, from: (v) => parseFloat(v) },
  })
  itemsTotal: number;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
    transformer: { to: (v) => v, from: (v) => parseFloat(v) },
  })
  serviceFee: number;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
    transformer: { to: (v) => v, from: (v) => parseFloat(v) },
  })
  merchantCommissionAmount: number;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
    transformer: { to: (v) => v, from: (v) => parseFloat(v) },
  })
  driverCommissionAmount: number;

  @Column({ type: 'varchar', length: 32, nullable: true })
  promotionCode: string | null;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
    transformer: { to: (v) => v, from: (v) => parseFloat(v) },
  })
  promotionDiscount: number;

  @Column({ type: 'varchar', default: 'CLIENT' })
  commissionPayer: string;

  @Column({ type: 'varchar', nullable: true })
  paymentMethod?: string; // Add for PaymentsService

  // --- 📍 GPS & TRANSACTIONS ---
  @Column({ type: 'jsonb', nullable: true })
  deliveryLocation?: { latitude: number; longitude: number };

  @Column({ type: 'varchar', length: 255, nullable: true })
  landmark?: string;

  // --- 🚚 P2P DELIVERY FIELDS (Course à la demande) ---
  @Column({ type: 'jsonb', nullable: true })
  pickupLocation?: {
    address: string;
    latitude: number;
    longitude: number;
    contactName: string;
    contactPhone: string;
    instructions?: string;
  };

  @Column({ type: 'jsonb', nullable: true })
  dropoffLocation?: {
    address: string;
    latitude: number;
    longitude: number;
    contactName: string;
    contactPhone: string;
    instructions?: string;
  };

  @Column({ type: 'jsonb', nullable: true })
  packageDetails?: {
    description?: string;
    isFragile?: boolean;
    weight?: number; // en kg
    dimensions?: {
      length?: number;
      width?: number;
      height?: number;
    };
  };

  @Column({ type: 'varchar', nullable: true })
  paymentTransactionRef: string | null;

  // --- 🔗 RELATIONS REQUISES PAR ORDER-ITEM ET TRANSACTION ---
  @OneToMany(() => OrderItem, (item) => item.order)
  items: OrderItem[];

  @OneToOne(() => Transaction, (transaction) => transaction.order)
  transaction: Transaction;

  // --- 📌 CODE PIN DE LIVRAISON (6 chiffres, crypto.randomInt) ---
  // 🔒 select: false — le PIN n'est chargé que sur les flux qui en ont besoin
  // (création côté client, validation client/livreur). Jamais dans les listes.
  @Column({ type: 'varchar', length: 6, nullable: true, select: false })
  deliveryPinCode: string | null;

  // --- ✅ DOUBLE VALIDATION ---
  @Column({ type: 'timestamp', nullable: true })
  driverValidatedAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  clientValidatedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true, select: false })
  driverSettlementPendingAt: Date | null;

  // --- 🚚 ASSIGNATION LIVREUR/COURSIER ---
  @Column({ type: 'varchar', nullable: true })
  @Index()
  driverId: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  assignedAt: Date | null;

  @Column({ type: 'jsonb', nullable: true })
  pickupArrival: { driverId: string; at: string } | null;

  @Column({ type: 'jsonb', nullable: true })
  dropoffArrival: { driverId: string; at: string } | null;

  // --- 📨 TRACKING DISPATCH ---
  @Column({ type: 'jsonb', nullable: true })
  dispatchCandidates?: Array<{
    driverId: string;
    score?: number;
    notifiedAt?: Date;
    refused?: boolean;
    refusedAt?: string;
    offerExpiresAt?: string;
    pickupDistanceKm?: number;
  }>;

  @Column({ type: 'integer', default: 0 })
  p2pDispatchWave: number;

  @Column({ type: 'timestamptz', nullable: true })
  nextP2pDispatchAt: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  dispatchedAt: Date | null;

  // --- 🧭 DISPATCH MULTI-NIVEAUX (Delivery Providers / Fallback) ---
  // Nom du provider ayant pris en charge la course
  // ('internal' | 'agency' | 'manual' … selon DELIVERY_PROVIDERS).
  @Column({ type: 'varchar', length: 32, nullable: true })
  deliveryProvider: string | null;

  // Id du provider secondaire (ex. id de l'agence routière)
  @Column({ type: 'uuid', nullable: true })
  @Index()
  deliveryProviderId: string | null;

  // Référence externe de suivi (ex. AGENCY-<id>-<orderId>, MANUAL-<orderId>)
  @Column({ type: 'varchar', length: 128, nullable: true })
  deliveryExternalRef: string | null;

  // Statut provider-side : DISPATCHED | ROUTED | MANUAL_QUEUE | ESCALATED …
  @Column({ type: 'varchar', length: 32, nullable: true })
  deliveryProviderStatus: string | null;

  // Détails bruts du provider (commission, nom agence…) — jamais de contenu client
  @Column({ type: 'jsonb', nullable: true })
  deliveryProviderDetails: Record<string, any> | null;

  // Dernière tentative de dispatch (fail-over / escalade SLA)
  @Column({ type: 'timestamp', nullable: true })
  deliveryProviderTriedAt: Date | null;

  // 💶 Commission agence retenue sur les frais de livraison (FCFA)
  @Column({ type: 'numeric', precision: 12, scale: 2, nullable: true })
  agencyCommissionXof: number | null;

  // --- ⏱️ SLA DE LIVRAISON (suivi du temps de course) ---
  // Horodatage réel de la remise du colis (validation par le livreur).
  @Column({ type: 'timestamp', nullable: true })
  deliveredAt: Date | null;

  // ETA annoncée au dispatch (minutes) : distance ÷ 30 km/h,
  // majorée +30 % en heures de pointe, plancher 15 min.
  @Column({ type: 'int', nullable: true })
  deliveryEtaMinutes: number | null;

  // Échéance « en retard » = dispatch + ETA + tolérance.
  // Comparée à `deliveredAt` pour le drapeau `deliveryLate`.
  @Column({ type: 'timestamp', nullable: true })
  deliverySlaDeadline: Date | null;

  // Durée réelle de la course (minutes), calculée à la remise du colis.
  @Column({ type: 'int', nullable: true })
  deliveryDurationMinutes: number | null;

  // Retard constaté → déclenche l'alerte et l'avertissement qualité.
  @Column({ type: 'boolean', default: false })
  deliveryLate: boolean;

  // --- 📣 APPEL D'OFFRES MULTI-AGENCES (A4) ---
  // Fin de la fenêtre d'acceptation en cours (null = aucune offre ouverte).
  @Column({ type: 'timestamp', nullable: true })
  dispatchOfferExpiresAt: Date | null;

  // Tour d'appel d'offres : 0 = aucun, 1 = diffusion T+0,
  // 2 = re-diffusion T+5, 3 = clôture sans preneur T+10.
  @Column({ type: 'int', default: 0 })
  dispatchOfferRound: number;

  // --- 🎫 QR CODE (PICKUP / DINE_IN) ---
  @Column({ type: 'varchar', length: 32, nullable: true, unique: true })
  qrCode: string | null;

  // --- ⏳ SÉQUESTRE FINANCIER (3h holding) ---
  @Column({ type: 'timestamp', nullable: true })
  payoutScheduledAt: Date | null;

  @Column({ type: 'boolean', default: false })
  payoutReleased: boolean;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
