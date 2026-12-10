/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { OrderType, FulfillmentType, RideOption } from '../entities/order.entity';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsPositive,
  IsString,
  Length,
  IsObject,
  IsNumber,
  IsISO8601,
  ValidateIf,
  IsNotEmpty,
  IsBoolean,
  Min,
  Max,
  ValidateNested,
  IsArray,
  IsUUID,
} from 'class-validator';
import { P2PLocationDto } from './p2p-location.dto';
import { PackageDetailsDto } from './package-details.dto';

export class OrderItemDto {
  @ApiProperty({ description: 'Identifiant du produit' })
  @IsUUID()
  @IsNotEmpty()
  productId: string;

  @ApiProperty({ description: 'Nom du produit (pour le reçu)' })
  @IsString()
  @IsNotEmpty()
  productName: string;

  @ApiProperty({ description: 'Quantité commandée', example: 2, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity: number;

  @ApiProperty({ description: 'Prix unitaire en FCFA', example: 2500 })
  @Type(() => Number)
  @IsPositive()
  unitPrice: number;
}

export class CreateOrderDto {
  @ApiProperty({
    description:
      'Identifiant du commerce (optionnel pour P2P)',
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    required: false,
  })
  @IsString()
  @IsOptional()
  @ValidateIf(
    (o) =>
      o.orderType !== OrderType.P2P_DELIVERY &&
      o.orderType !== OrderType.RIDE,
  )
  @IsUUID()
  businessId?: string;

  @ApiProperty({
    description: 'Montant total de la commande en FCFA (XOF). Optionnel pour P2P_DELIVERY et RIDE (recalculé backend).',
    example: 5000,
    minimum: 0,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @ValidateIf(
    (o) =>
      o.orderType !== OrderType.P2P_DELIVERY &&
      o.orderType !== OrderType.RIDE,
  )
  @IsPositive()
  totalAmount?: number;

  @ApiPropertyOptional({
    description: 'Articles de la commande (pour les commandes MERCHANT)',
    type: [OrderItemDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items?: OrderItemDto[];

  @ApiPropertyOptional({
    description: 'Coordonnée GPS Latitude de livraison à Ouagadougou',
    example: 12.3714,
  })
  @IsOptional()
  @Type(() => Number)
  @IsLatitude()
  deliveryLatitude?: number;

  @ApiPropertyOptional({
    description: 'Coordonnée GPS Longitude de livraison à Ouagadougou',
    example: -1.5197,
  })
  @IsOptional()
  @Type(() => Number)
  @IsLongitude()
  deliveryLongitude?: number;

  @ApiPropertyOptional({
    description: 'Repere local pour la livraison (ex: a cote de la pharmacie X)',
  })
  @IsOptional()
  @IsString()
  landmark?: string;

  @ApiProperty({
    description: 'Type de commande (ex: LIVRAISON, EMPORTER)',
    enum: OrderType,
  })
  @IsEnum(OrderType)
  orderType: OrderType;

  @ApiPropertyOptional({
    description: 'Type de fulfillment (DELIVERY, PICKUP, DINE_IN)',
    enum: FulfillmentType,
  })
  @IsOptional()
  @IsEnum(FulfillmentType)
  fulfillmentType?: FulfillmentType;

  @ApiPropertyOptional({
    description:
      'Détails de fulfillment (tableNumber, reservationTime, numberOfGuests, notes)',
    example: { tableNumber: '5', numberOfGuests: 2 },
  })
  @IsOptional()
  @IsObject()
  fulfillmentDetails?: {
    tableNumber?: string;
    reservationTime?: string;
    numberOfGuests?: number;
    notes?: string;
  };

  // 📅 Bloc H — livraison souhaitée pour une commande à l'avance.
  // Validée côté serveur contre `business.advanceOrderConfig` (délai min /
  // max) : une valeur hors limites est un 400 explicite, jamais un silence.
  @ApiPropertyOptional({
    description:
      'Livraison souhaitée (ISO 8601). Absent = livraison immédiate. Nécessite que le commerce accepte les commandes à l\u2019avance.',
    example: '2026-10-17T18:30:00.000Z',
  })
  @IsOptional()
  @IsISO8601()
  scheduledFor?: string;

  @ApiPropertyOptional({
    description: 'Frais de livraison appliqués en FCFA (XOF)',
    example: 1000,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsPositive()
  deliveryFee?: number;

  @ApiPropertyOptional({
    description: 'Code promotionnel contextuel appliqué à la commande',
    example: 'BIENVENUE10',
  })
  @IsOptional()
  @IsString()
  @Length(2, 32)
  promoCode?: string;

  // --- 🚚 P2P DELIVERY FIELDS (Course à la demande) ---

  @ApiPropertyOptional({
    description: 'Lieu de ramassage pour livraison P2P',
    type: P2PLocationDto,
  })
  @IsOptional()
  @ValidateIf((o) => o.orderType === OrderType.P2P_DELIVERY)
  @ValidateNested()
  @Type(() => P2PLocationDto)
  pickupLocation?: P2PLocationDto;

  @ApiPropertyOptional({
    description: 'Lieu de livraison pour livraison P2P',
    type: P2PLocationDto,
  })
  @IsOptional()
  @ValidateIf((o) => o.orderType === OrderType.P2P_DELIVERY)
  @ValidateNested()
  @Type(() => P2PLocationDto)
  dropoffLocation?: P2PLocationDto;

  @ApiPropertyOptional({
    description: 'Détails du colis pour livraison P2P',
    type: PackageDetailsDto,
  })
  @IsOptional()
  @ValidateIf((o) => o.orderType === OrderType.P2P_DELIVERY)
  @ValidateNested()
  @Type(() => PackageDetailsDto)
  packageDetails?: PackageDetailsDto;

  // --- 🚗 RIDE OPTIONS (Koliwa Ride) ---

  @ApiPropertyOptional({
    description: 'Option de confort Koliwa Ride (ECONOMY / COMFORT / PREMIUM)',
    enum: RideOption,
    required: false,
  })
  @IsOptional()
  @ValidateIf((o) => o.orderType === OrderType.RIDE)
  @IsEnum(RideOption)
  rideOption?: RideOption;

  @ApiPropertyOptional({
    description: 'Mode de paiement: cash, orange_money, moov_money, wave. Si cash, la commande est marquée PAID immédiatement.',
    example: 'cash',
    enum: ['cash', 'orange_money', 'moov_money', 'wave'],
  })
  @IsOptional()
  @IsString()
  paymentMethod?: string;

  // Orange Money Burkina Faso : code OTP obtenu en composant *144*4*6#.
  @ApiPropertyOptional({ example: '123456', description: 'Code OTP Orange Money (Burkina Faso)' })
  @IsOptional()
  @IsString()
  otp?: string;
}
