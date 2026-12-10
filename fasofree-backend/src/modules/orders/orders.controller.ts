/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  Request as NestRequest,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  Header,
  ParseUUIDPipe,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import { OrdersService } from './orders.service';
import { BusinessesService } from '../businesses/businesses.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { QuoteOrderDto } from './dto/quote-order.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import {
  ClientValidateDeliveryDto,
  DriverValidateDeliveryDto,
  DisputeOrderDto,
} from './dto/validate-delivery.dto';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Request as ExpressRequest } from 'express';
import { UserRole } from '../users/entities/user-role.enum';
import { DisputesService } from '../disputes/disputes.service';
import { RolesGuard } from '../../core/security/roles.guard';
import { Roles } from '../../core/security/roles.decorator';
import { OrderStatus } from './entities/order.entity';
import { FraudBlockService } from '../fraud/fraud-block.service';

type RequestWithUser = ExpressRequest & {
  user?: { userId?: string; role?: UserRole };
};

@ApiTags('Orders')
@ApiBearerAuth('JWT-auth')
@Controller('orders')
@UseGuards(AuthGuard('jwt'))
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly disputesService: DisputesService,
    private readonly businessesService: BusinessesService,
    private readonly fraudBlockService: FraudBlockService,
  ) {}

  // 🎛️ Tour de contrôle : toutes les commandes (SUPER_ADMIN / ADMIN / SUPPORT)
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.SUPPORT)
  @Get()
  @ApiOperation({
    summary:
      'Tour de contrôle : toutes les commandes avec position live des livreurs (SUPER_ADMIN, ADMIN, SUPPORT)',
  })
  @ApiResponse({ status: 200, description: 'Liste globale des commandes' })
  async findAllForAdmin(
    @NestRequest() req: RequestWithUser,
    @Query('status') status?: string,
  ) {
    const role = req.user?.role;
    if (!role) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.ordersService.findAllForAdmin({
      status: status as OrderStatus | undefined,
    });
  }

  // 🛍️ Passer une commande
  @Post()
  @ApiOperation({ summary: 'Créer une nouvelle commande' })
  @ApiResponse({ status: 201, description: 'Commande créée avec succès' })
  @ApiResponse({ status: 400, description: 'Données de la commande invalides' })
  @ApiResponse({ status: 401, description: 'Utilisateur non authentifié' })
  @ApiResponse({
    status: 429,
    description:
      'Compte bloqué temporairement (activité inhabituelle : trop de commandes sur une courte période)',
  })
  async createOrder(
    @NestRequest() req: RequestWithUser,
    @Body() dto: CreateOrderDto,
  ) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    // 🚫 Anti-fraude : vérifie le blocage éventuel et le rythme des commandes
    //    AVANT de créer quoi que ce soit. Lève une 429 si le compte est bloqué
    //    ou s'il dépasse le seuil (fenêtre, max et durée pilotables par env).
    await this.fraudBlockService.assertCanCreateOrder(userId);
    return this.ordersService.createOrder(userId, dto);
  }

  // 💬 Devis tarifaire (montants calculés & verrouillés côté serveur)
  @Post('quote')
  @ApiOperation({
    summary:
      'Obtenir un devis : sous-total, frais de livraison (min 800 FCFA), frais plateforme (100 FCFA) et total',
  })
  @ApiResponse({ status: 201, description: 'Devis calculé' })
  @ApiResponse({ status: 401, description: 'Utilisateur non authentifié' })
  @ApiResponse({ status: 400, description: 'Données de devis invalides' })
  async quoteOrder(
    @NestRequest() req: RequestWithUser,
    @Body() dto: QuoteOrderDto,
  ) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.ordersService.quoteOrder(userId, dto);
  }

  // 📋 Obtenir mes commandes
  @Get('my-orders')
  @ApiOperation({ summary: 'Lister les commandes du client ou livreur connecté' })
  @ApiResponse({ status: 200, description: 'Liste des commandes récupérée' })
  @ApiResponse({ status: 401, description: 'Utilisateur non authentifié' })
  async getMyOrders(
    @NestRequest() req: RequestWithUser,
    @Query('status') status?: string,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
    @Query('includeFailed') includeFailed?: string,
  ) {
    const userId = req.user?.userId;
    const role = req.user?.role;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    const isDriver = role === UserRole.DRIVER || role === UserRole.COURIER;
    if (isDriver) {
      const statuses = status ? status.split(',').map(s => s.trim()) : ['DRIVER_ASSIGNED', 'IN_DELIVERY'];
      return this.ordersService.findDriverOrders(userId, statuses, limit, offset);
    }
    // 🔎 ?status= côté client : les valeurs sont validées contre l'enum avant
    // d'atteindre Postgres (une saisie inconnue casserait la colonne enum).
    let statuses: OrderStatus[] | undefined;
    if (status) {
      const requested = status
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const invalid = requested.filter(
        (s) => !Object.values(OrderStatus).includes(s as OrderStatus),
      );
      if (invalid.length) {
        throw new BadRequestException(`Statut inconnu : ${invalid.join(', ')}`);
      }
      statuses = requested as OrderStatus[];
    }
    return this.ordersService.findClientOrders(userId, limit, offset, {
      statuses,
      // includeFailed=true remonte les commandes FAILED (masquées par défaut)
      includeFailed: includeFailed === 'true',
    });
  }

  @Get('my-recent')
  @ApiOperation({ summary: 'Recent orders for personalization' })
  async getMyRecentOrders(@NestRequest() req: RequestWithUser) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifie');
    }
    return this.ordersService.findRecentForUser(userId, 5);
  }

  // 🏪 Commandes d'un commerce (marchand connecté)
  @Get('business/:businessId')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.BUSINESS_ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: "Lister les commandes d'un commerce (marchand)" })
  @ApiResponse({ status: 200, description: 'Commandes du commerce' })
  async getBusinessOrders(
    @NestRequest() req: RequestWithUser,
    @Param('businessId') businessId: string,
    @Query('includeFailed') includeFailed?: string,
  ) {
    const role = req.user?.role as UserRole;
    const userId = req.user?.userId;
    if (!userId) throw new UnauthorizedException('Utilisateur non authentifié');
    // 🔒 Vérifier que le marchand administre bien ce commerce
    if (role === UserRole.BUSINESS_ADMIN) {
      await this.businessesService.assertManagedBy(businessId, userId, role);
    }
    // `includeUnpaid` : le marchand doit consulter son filtre dédié
    // « En attente de paiement » ; `includeFailed=true` pour l'audit.
    return this.ordersService.findAllByBusiness(businessId, {
      includeUnpaid: true,
      includeFailed: includeFailed === 'true',
    });
  }

  // 🏪 Commandes de toutes les branches d'une marque
  @Post('brand')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.BUSINESS_ADMIN, UserRole.SUPER_ADMIN)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: "Commandes de toutes les branches d'une marque" })
  async getBrandOrders(
    @NestRequest() req: RequestWithUser,
    @Body('businessIds') businessIds: string[],
    @Body('includeFailed') includeFailed?: boolean | string,
  ) {
    if (!businessIds || !Array.isArray(businessIds) || businessIds.length === 0) {
      throw new UnauthorizedException('businessIds est requis');
    }
    // 🔒 Vérifier que le marchand administre AU MOINS UN des commerces demandés
    const role = req.user?.role as UserRole;
    if (role === UserRole.BUSINESS_ADMIN) {
      const userId = req.user?.userId;
      if (!userId) throw new UnauthorizedException('Utilisateur non authentifié');
      for (const bid of businessIds) {
        await this.businessesService.assertManagedBy(bid, userId, role);
      }
    }
    return this.ordersService.findAllByBusinesses(businessIds, {
      includeUnpaid: true,
      includeFailed: includeFailed === true || includeFailed === 'true',
    });
  }

  // 🎯 Liste des livreurs disponibles (pour assignation manuelle)
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.SUPPORT, UserRole.BUSINESS_ADMIN)
  @Get('available-drivers')
  @ApiOperation({
    summary:
      'Liste des livreurs/coursiers actifs',
  })
  @ApiResponse({ status: 200, description: 'Liste des livreurs' })
  async getAvailableDrivers() {
    return this.ordersService.listAvailableDrivers();
  }

  // 🔍 Détail d'une commande
  @Get(':id')
  @ApiOperation({ summary: "Obtenir le détail d'une commande par son ID" })
  @ApiResponse({ status: 200, description: 'Détail de la commande' })
  @ApiResponse({
    status: 401,
    description: 'Utilisateur non authentifié ou rôle manquant',
  })
  @ApiResponse({ status: 404, description: 'Commande introuvable' })
  async findOne(@NestRequest() req: RequestWithUser, @Param('id') id: string) {
    const userId = req.user?.userId;
    const role = req.user?.role;

    if (!userId || !role) {
      throw new UnauthorizedException(
        'Utilisateur non authentifié ou rôle manquant',
      );
    }

    // 🏢 Lot 1 : le détail inclut le badge de la société de livraison
    // (nom, logo, vérification) pour le client comme pour le marchand.
    return this.ordersService.findOneForUserWithAgency(id, userId, role);
  }

  // 🗺️ Suivi live GPS + estimateur de temps
  @Header('Cache-Control', 'no-store')
  @Get(':id/tracking')
  @ApiOperation({
    summary:
      'Suivi live : statut, position GPS du livreur, tracé du parcours et ETA',
  })
  @ApiResponse({ status: 200, description: 'Données de suivi récupérées' })
  @ApiResponse({
    status: 401,
    description: 'Utilisateur non authentifié ou rôle manquant',
  })
  @ApiResponse({ status: 404, description: 'Commande introuvable' })
  async getOrderTracking(
    @Param('id') id: string,
    @NestRequest() req: RequestWithUser,
  ) {
    const userId = req.user?.userId;
    const role = req.user?.role;

    if (!userId || !role) {
      throw new UnauthorizedException(
        'Utilisateur non authentifié ou rôle manquant',
      );
    }

    return this.ordersService.getOrderTracking(id, userId, role);
  }

  // 🔄 Changer le statut d'une commande
  // ⚠️ @Roles explicite OBLIGATOIRE : sans lui, n'importe quel utilisateur
  // authentifié (y compris un simple client) pouvait appeler cet endpoint.
  @Patch(':id/status')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(
    UserRole.BUSINESS_ADMIN,
    UserRole.DRIVER,
    UserRole.COURIER,
    UserRole.SUPER_ADMIN,
    UserRole.ADMIN,
    UserRole.SUPPORT,
  )
  @ApiOperation({ summary: "Mettre à jour le statut d'une commande" })
  @ApiResponse({ status: 200, description: 'Statut mis à jour avec succès' })
  @ApiResponse({ status: 400, description: 'Statut invalide' })
  @ApiResponse({ status: 401, description: 'Utilisateur non authentifié' })
  @ApiResponse({ status: 404, description: 'Commande introuvable' })
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateOrderStatusDto,
    @NestRequest() req: RequestWithUser,
  ) {
    const userId = req.user?.userId;
    const role = req.user?.role;

    if (!userId || !role) {
      throw new UnauthorizedException(
        'Utilisateur non authentifié ou rôle manquant',
      );
    }

    return this.ordersService.updateStatus(id, dto.status, userId, role);
  }

  // 🛵 Un livreur/coursier accepte une course — DÉPRÉCIÉ
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.DRIVER, UserRole.COURIER)
  @Post(':id/accept')
  @ApiOperation({
    summary:
      '[DÉPRÉCIÉ] Utiliser POST /dispatch/accept/:orderId à la place.',
  })
  @ApiResponse({ status: 410, description: 'Route dépréciée' })
  async acceptOrder(@Param('id') id: string, @NestRequest() req: RequestWithUser) {
    // 🔒 Cette route est dépréciée — rediriger vers /dispatch/accept
    throw new BadRequestException(
      'Cette route est dépréciée. Utilisez POST /dispatch/accept/:orderId',
    );
  }

  // ========================================================================
  // 🚚 VALIDATION DU LIVREUR/COURSIER
  // Le livreur signale qu'il a effectué la livraison
  // ========================================================================
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.DRIVER, UserRole.COURIER)
  @Post(':id/driver-validate')
  @ApiOperation({
    summary: 'Le livreur/coursier confirme avoir effectué la livraison',
  })
  @ApiResponse({
    status: 200,
    description: 'Livraison marquée - en attente du Code PIN du client',
  })
  @ApiResponse({
    status: 403,
    description: 'Non autorisé (pas le bon livreur)',
  })
  async driverValidate(
    @Param('id') id: string,
    @Body() dto: DriverValidateDeliveryDto,
    @NestRequest() req: RequestWithUser,
  ) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.ordersService.driverValidateDelivery(id, userId);
  }

  // ========================================================================
  // ✅ VALIDATION DU CLIENT AVEC CODE PIN
  // Le client confirme la réception en saisissant le Code PIN
  // ========================================================================
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.CLIENT, UserRole.DRIVER, UserRole.COURIER)
  @Post(':id/client-validate')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({
    summary:
      'Le client confirme la réception avec son Code PIN à 6 chiffres (max 5 essais/min)',
  })
  @ApiResponse({ status: 200, description: 'Commande complétée avec succès !' })
  @ApiResponse({ status: 400, description: 'Code PIN invalide' })
  @ApiResponse({
    status: 403,
    description: 'Cette commande ne vous appartient pas',
  })
  async clientValidate(
    @Param('id') id: string,
    @Body() dto: ClientValidateDeliveryDto,
    @NestRequest() req: RequestWithUser,
  ) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.ordersService.clientValidateWithPin(id, userId, dto.pinCode);
  }

  @Post(':id/courier-confirm-pin')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.DRIVER, UserRole.COURIER)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  async courierConfirmPin(
    @Param('id') id: string,
    @Body() dto: ClientValidateDeliveryDto,
    @NestRequest() req: RequestWithUser,
  ) {
    const driverId = req.user?.userId;
    if (!driverId) throw new UnauthorizedException('Utilisateur non authentifié');
    const order = await this.ordersService.clientValidateWithPin(id, null, dto.pinCode, driverId);
    return { id: order.id, status: order.status };
  }

  // ========================================================================
  // ✅ CONFIRMATION DE LIVRAISON (admin / marchand — sans PIN)
  // Le marchand ou l'admin confirme la réception sans saisie de PIN
  // ========================================================================
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.BUSINESS_ADMIN)
  @Post(':id/confirm-delivery')
  @ApiOperation({
    summary: 'Confirmer la livraison d\'une commande (admin/marchand, sans PIN)',
  })
  @ApiResponse({ status: 200, description: 'Commande confirmée avec succès' })
  async confirmDelivery(
    @Param('id') id: string,
    @NestRequest() req: RequestWithUser,
  ) {
    const userId = req.user?.userId;
    const role = req.user?.role;
    if (!userId || !role) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.ordersService.confirmDeliveryByAdmin(id, userId, role);
  }

  // ========================================================================
  // 📍 LOCALISATION DU LIVREUR (temps réel)
  // Le livreur envoie sa position GPS
  // ========================================================================
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.DRIVER, UserRole.COURIER)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post(':id/driver-location')
  @ApiOperation({
    summary: 'Enregistrer la position GPS du livreur pour une commande',
  })
  @ApiResponse({ status: 200, description: 'Position mise à jour' })
  async updateDriverLocation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { latitude: number; longitude: number },
    @NestRequest() req: RequestWithUser,
  ) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    return this.ordersService.updateDriverLocation(id, userId, body.latitude, body.longitude);
  }

  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.DRIVER, UserRole.COURIER)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post(':id/courier-arrival')
  courierArrival(
    @Param('id', ParseUUIDPipe) id: string,
    @Body('stop') stop: unknown,
    @NestRequest() req: RequestWithUser,
  ) {
    const driverId = req.user?.userId;
    if (!driverId) throw new UnauthorizedException();
    if (stop !== 'pickup' && stop !== 'dropoff') {
      throw new BadRequestException('Point d’arrivée invalide.');
    }
    return this.ordersService.recordCourierArrival(id, driverId, stop);
  }

  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.DRIVER, UserRole.COURIER)
  @Throttle({ default: { limit: 12, ttl: 60000 } })
  @Header('Cache-Control', 'no-store')
  @Get(':id/courier-route')
  getCourierRoute(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('latitude') latitude: string,
    @Query('longitude') longitude: string,
    @NestRequest() req: RequestWithUser,
  ) {
    const driverId = req.user?.userId;
    if (!driverId) throw new UnauthorizedException();
    return this.ordersService.getCourierRoute(
      id, driverId,
      typeof latitude === 'string' && latitude.trim() ? Number(latitude) : NaN,
      typeof longitude === 'string' && longitude.trim() ? Number(longitude) : NaN,
    );
  }

  // ========================================================================
  // 🎯 ASSIGNATION MANUELLE D'UN LIVREUR (admin / support / marchand)
  // ========================================================================
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN, UserRole.SUPPORT, UserRole.BUSINESS_ADMIN)
  @Post(':id/assign')
  @ApiOperation({
    summary:
      "Assigner manuellement un livreur à une commande",
  })
  @ApiResponse({ status: 201, description: 'Livreur assigné avec succès' })
  @ApiResponse({
    status: 403,
    description: 'Rôle non autorisé',
  })
  @ApiResponse({ status: 404, description: 'Commande ou livreur introuvable' })
  async assignDriver(
    @Param('id') orderId: string,
    @Body('driverId') driverId: string,
    @NestRequest() req: RequestWithUser,
  ) {
    if (!driverId) {
      throw new BadRequestException('driverId est requis');
    }
    // 🔒 Vérifier que le marchand administre le commerce de cette commande
    const role = req.user?.role as UserRole;
    if (role === UserRole.BUSINESS_ADMIN) {
      const userId = req.user?.userId;
      if (!userId) throw new UnauthorizedException('Utilisateur non authentifié');
      const order = await this.ordersService.findOne(orderId);
      if (!order.businessId) {
        throw new ForbiddenException('Cette commande ne dépend pas de votre commerce.');
      }
      await this.businessesService.assertManagedBy(order.businessId, userId, role);
    }
    return this.ordersService.assignDriverToOrder(orderId, driverId,
      role === UserRole.BUSINESS_ADMIN ? req.user?.userId : undefined);
  }

  // ========================================================================
  // ⚠️ OUVRIR UN LITIGE (DISPUTE)
  // Le client conteste la livraison
  // ========================================================================
  @Post(':id/dispute')
  @ApiOperation({
    summary: 'Le client ouvre un litige sur une commande livrée',
  })
  @ApiResponse({ status: 200, description: 'Litige ouvert - commande gelée' })
  @ApiResponse({
    status: 400,
    description: 'Statut incompatible pour un litige',
  })
  @ApiResponse({
    status: 403,
    description: 'Cette commande ne vous appartient pas',
  })
  async disputeOrder(
    @Param('id') id: string,
    @Body() dto: DisputeOrderDto,
    @NestRequest() req: RequestWithUser,
  ) {
    const userId = req.user?.userId;
    if (!userId) {
      throw new UnauthorizedException('Utilisateur non authentifié');
    }
    await this.disputesService.open(id, userId, { reason: dto.reason, password: dto.password });
    // Compatibilité ascendante : cette route historique retournait la commande,
    // tandis que le nouveau détail du dossier est disponible sous /disputes.
    return this.ordersService.findOne(id);
  }
}
