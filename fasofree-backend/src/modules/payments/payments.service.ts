/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import * as crypto from 'crypto';
import {
  Injectable,
  BadRequestException,
  NotFoundException,
  Logger,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';

import { Transaction, TransactionStatus } from './entities/transaction.entity';
import { TopupRequest, TopupStatus } from './entities/topup-request.entity';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { InitiatePaymentDto } from './dto/initiate-payment.dto';
import { OrdersService } from '../orders/orders.service';
import { SasPayService, toSasPayNetwork } from './providers/saspay.service';
import {
  GeniusPayService,
  toGeniusPayNetwork,
} from './providers/geniuspay.service';
import { WalletService } from '../wallets/wallet.service';
import { UserRole as WalletUserRole } from '../wallets/entities/wallet.entity';
import {
  TransactionReason,
  TransactionType,
} from '../wallets/entities/wallet-transaction.entity';

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @InjectRepository(Transaction)
    private readonly transactionRepository: Repository<Transaction>,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(TopupRequest)
    private readonly topupRepository: Repository<TopupRequest>,
    private readonly configService: ConfigService,
    @Inject(forwardRef(() => OrdersService))
    private readonly ordersService: OrdersService,
    private readonly sasPayService: SasPayService,
    private readonly geniusPayService: GeniusPayService,
    private readonly walletService: WalletService,
  ) {}

  async initiatePayment(dto: InitiatePaymentDto, clientId: string) {
    const order = await this.orderRepository.findOne({
      where: { id: dto.orderId },
    });
    if (!order) {
      throw new NotFoundException('Commande introuvable');
    }
    if (order.clientId !== clientId) {
      throw new BadRequestException('Cette commande ne vous appartient pas');
    }

    const terminalStatuses = [
      OrderStatus.PAID,
      OrderStatus.IN_PREPARATION,
      OrderStatus.READY_FOR_PICKUP,
      OrderStatus.DRIVER_ASSIGNED,
      OrderStatus.PROCESSING,
      OrderStatus.IN_DELIVERY,
      OrderStatus.DELIVERED_PENDING_CONFIRMATION,
      OrderStatus.DELIVERED,
      OrderStatus.COMPLETED,
      OrderStatus.DISPUTED,
      OrderStatus.REFUNDED,
    ];
    if (terminalStatuses.includes(order.status)) {
      throw new BadRequestException('Cette commande ne peut plus être payée');
    }

    // 🔁 Retry : si la commande est FAILED, la remettre en AWAITING_PAYMENT
    if (order.status === 'FAILED') {
      await this.orderRepository.update(order.id, { status: OrderStatus.AWAITING_PAYMENT });
      this.logger.log(`Order ${order.id} remise en AWAITING_PAYMENT pour retry`);
    }

    if (!toGeniusPayNetwork(dto.paymentMethod)) {
      throw new BadRequestException('Moyen de paiement indisponible au Burkina Faso');
    }

    const reference = `FF-PAY-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const commissionAmount = Number(
      order.merchantCommissionAmount ?? order.platformCommission ?? 0,
    );

    let transaction = await this.transactionRepository.findOne({
      where: { orderId: order.id },
    });

    // 🔒 ANTI DOUBLE-PAIEMENT
    // Si une tentative est DÉJÀ en cours, on ne crée surtout pas une seconde
    // charge SasPay : on renvoie la session existante pour reprendre le
    // paiement au même endroit. Avant ce correctif, un double clic sur
    // « Payer » créait deux paiements chez l'agrégateur, et le client pouvait
    // être débité deux fois sur la même commande.
    if (
      transaction &&
      transaction.status === TransactionStatus.PENDING &&
      transaction.gatewayCheckoutUrl
    ) {
      this.logger.log(
        `Payment idempotent for order ${order.id} — session existante ${transaction.reference} renvoyée`,
      );
      return {
        reference: transaction.reference,
        checkoutUrl: transaction.gatewayCheckoutUrl,
        paymentUrl: transaction.gatewayCheckoutUrl,
        status: 'pending',
        message: 'Paiement déjà en cours',
      };
    }

    if (transaction) {
      // 🔁 Retry : remettre la transaction en PENDING si elle était FAILED
      if (transaction.status === TransactionStatus.FAILED) {
        transaction.status = TransactionStatus.PENDING;
      }
      transaction.reference = reference;
      transaction.paymentMethod = dto.paymentMethod;
      transaction.amount = order.totalAmount;
      transaction.commissionAmount = commissionAmount;
      // Nouvelle tentative → nouvelle session chez l'agrégateur
      transaction.paymentGatewayId = null;
      transaction.gatewayCheckoutUrl = null;
      await this.transactionRepository.save(transaction);
    } else {
      transaction = this.transactionRepository.create({
        reference,
        orderId: order.id,
        amount: order.totalAmount,
        commissionAmount,
        paymentMethod: dto.paymentMethod,
        status: TransactionStatus.PENDING,
      });
      await this.transactionRepository.save(transaction);
    }

    try {
      return await this.initiateGeniusPay(order, reference, dto);
    } catch (error) {
      this.logger.error(`Payment failed for order ${order.id}: ${error.message}`);
      // Marquer la commande ET la transaction en FAILED
      try {
        await this.orderRepository.update(order.id, { status: OrderStatus.FAILED });
        const tx = await this.transactionRepository.findOne({ where: { orderId: order.id } });
        if (tx && tx.status === TransactionStatus.PENDING) {
          await this.transactionRepository.update(tx.id, { status: TransactionStatus.FAILED });
        }
        this.logger.log(`Order ${order.id} + transaction marked FAILED after SasPay error`);
      } catch (updateErr) {
        this.logger.error(`Failed to mark order ${order.id} as FAILED: ${updateErr.message}`);
      }
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        'Impossible de contacter la passerelle de paiement. Veuillez réessayer.',
      );
    }
  }

  private async initiateGeniusPay(
    order: Order,
    reference: string,
    dto: InitiatePaymentDto,
  ) {
    // 🔗 URLS DE RETOUR — sans successUrl, le client reste bloqué sur la page
    // de l'agrégateur après paiement et ne voit jamais la confirmation.
    // Succès → suivi de la commande (webhook/réconciliation font foi) ;
    // échec/annulation → page dédiée « paiement non abouti » côté client.
    const clientUrl = (
      this.configService.get<string>('CLIENT_URL') || 'https://fasofree.site'
    ).replace(/\/+$/, '');
    const successUrl = this.safeReturnUrl(
      dto.successUrl,
      clientUrl,
      `${clientUrl}/order-tracking?orderId=${order.id}`,
    );
    const errorUrl = this.safeReturnUrl(
      dto.errorUrl,
      clientUrl,
      `${clientUrl}/payment-error?orderId=${order.id}&reason=returned_failed`,
    );

    const network = toGeniusPayNetwork(dto.paymentMethod);
    if (!network) {
      throw new BadRequestException('Moyen de paiement indisponible au Burkina Faso');
    }

    const payment = await this.geniusPayService.createPayment({
      amount: Number(order.totalAmount),
      currency: 'XOF',
      country: this.geniusPayService.defaultCountry,
      customer: {
        phone: dto.phoneNumber,
        country: this.geniusPayService.defaultCountry,
      },
      network,
      description: `Commande #${order.id.substring(0, 8)}`,
      metadata: {
        order_id: order.id,
        reference,
      },
      returnUrl: successUrl,
      errorUrl,
      otp: dto.otp,
      idempotencyKey: reference,
    });

    const checkoutUrl = payment.checkoutUrl;

    // 🔒 On PERSISTE l'identifiant de la demande SasPay : c'est lui que la
    // réconciliation interroge. Sans lui, un second appel « Payer » créerait
    // une charge supplémentaire.
    await this.transactionRepository.update(
      { reference },
      {
        paymentGatewayId: payment.id,
        gatewayCheckoutUrl: checkoutUrl ?? null,
      },
    );

    return {
      reference,
      checkoutUrl,
      paymentUrl: payment.checkoutUrl,
      status: payment.status,
      message: 'Paiement SasPay initié',
    };
  }

  /**
   * URL de retour après paiement : seule l'origine de CLIENT_URL est
   * acceptée (anti open-redirect — un successUrl arbitraire permettrait de
   * diriger un client fraîchement débité vers un site hameçonneur).
   * Toute autre valeur est ignorée avec un warning au profit du défaut sûr.
   */
  private safeReturnUrl(
    candidate: string | undefined,
    clientUrl: string,
    fallback: string,
  ): string {
    if (!candidate) return fallback;
    try {
      if (new URL(candidate).origin === new URL(clientUrl).origin) {
        return candidate;
      }
    } catch {
      // URL illisible → repli sur le défaut
    }
    this.logger.warn(
      `[Payments] URL de retour ignorée (origine non autorisée): ${candidate}`,
    );
    return fallback;
  }

  /**
   * RECONCILIATION : interroger l'agregateur sur l'etat REEL d'une commande.
   *
   * Appele par le client au retour de SasPay. On interroge l'API
   * merchant avec la reference reellement stockee (paymentGatewayId) et :
   *  - si l'agregateur dit completed ET le montant correspond -> on applique
   *    la MEME logique que le webhook (transaction SUCCESS + commande PAID) ;
   *  - sinon on renvoie l'etat reel, sans jamais annoncer "paye".
   *
   * Cela rend l'affichage honnete meme si un webhook a ete perdu, et empeche
   * definitivement l'interface d'afficher "paye" sans encaissement.
   */
  async reconcileOrderPayment(
    orderId: string,
    clientId: string,
  ): Promise<{ status: string; paid: boolean; reference: string | null }> {
    const order = await this.orderRepository.findOne({ where: { id: orderId } });
    if (!order) {
      throw new NotFoundException('Commande introuvable');
    }
    if (order.clientId !== clientId) {
      throw new BadRequestException('Cette commande ne vous appartient pas');
    }

    return this.reconcilePaidState(orderId, order);
  }

  /**
   * Réconciliation ADMIN — même logique que `reconcileOrderPayment` mais
   * SANS contrôle d'appartenance : réservée aux rôles backoffice via le
   * contrôleur. Ne modifie jamais la logique de la route client existante.
   */
  async reconcileOrderPaymentAdmin(
    orderId: string,
  ): Promise<{ status: string; paid: boolean; reference: string | null }> {
    const order = await this.orderRepository.findOne({ where: { id: orderId } });
    if (!order) {
      throw new NotFoundException('Commande introuvable');
    }

    return this.reconcilePaidState(orderId, order);
  }

  private async reconcilePaidState(
    orderId: string,
    order: Order,
  ): Promise<{ status: string; paid: boolean; reference: string | null }> {
    const paidStatuses = [
      OrderStatus.PAID,
      OrderStatus.SCHEDULED,
      OrderStatus.PROCESSING,
      OrderStatus.IN_PREPARATION,
      OrderStatus.READY_FOR_PICKUP,
      OrderStatus.DRIVER_ASSIGNED,
      OrderStatus.IN_DELIVERY,
      OrderStatus.DELIVERED_PENDING_CONFIRMATION,
      OrderStatus.DELIVERED,
      OrderStatus.COMPLETED,
    ];
    if (paidStatuses.includes(order.status)) {
      return { status: order.status, paid: true, reference: order.paymentTransactionRef ?? null };
    }

    const transaction = await this.transactionRepository.findOne({
      where: { orderId },
    });
    if (!transaction || !transaction.paymentGatewayId) {
      return { status: order.status, paid: false, reference: transaction?.reference ?? null };
    }
    // Interroge l'agrégateur — une erreur réseau ne doit pas faire mentir
    // l'interface : on renvoie alors l'état local, jamais « payé ».
    let gatewayStatus: string;
    let gatewayAmount: number | undefined;
    let gatewayCurrency: string | undefined;
    try {
      const remote = await this.geniusPayService.verifyPayment(
        transaction.paymentGatewayId,
      );
      gatewayStatus = remote.status === 'SUCCESS' ? 'completed'
        : remote.status === 'FAILED' ? 'failed'
        : 'pending';
      if (remote.id !== transaction.paymentGatewayId) {
        return { status: order.status, paid: false, reference: transaction.reference };
      }
      gatewayAmount = remote.amount;
      gatewayCurrency = remote.currency;
    } catch (err) {
      this.logger.warn(
        `[Reconcile] Impossible de joindre SasPay pour ${orderId}: ${(err as Error).message}`,
      );
      return { status: order.status, paid: false, reference: transaction.reference };
    }

    const expectedAmount = Number(order.totalAmount);
    // 🔒 FAIL-CLOSED : le montant doit être présent, numérique et cohérent.
    // La version précédente considérait « pas de montant » comme un montant
    // valide (`undefined ||` en tête), ce qui laissait un webhook/JSON
    // incomplet marquer la commande payée.
    const amountMatches =
      gatewayAmount !== undefined &&
      Number.isFinite(gatewayAmount) &&
      Number.isFinite(expectedAmount) &&
      (gatewayCurrency == null || gatewayCurrency === 'XOF') && expectedAmount === gatewayAmount;

    if (gatewayStatus === 'completed' && !amountMatches) {
      this.logger.warn(
        `[Reconcile] ${orderId}: statut completed mais montant agrégateur non vérifiable (reçu: ${String(gatewayAmount)}, attendu: ${expectedAmount}) — NON confirmé`,
      );
    }

    if (gatewayStatus === 'completed' && amountMatches) {
      const status = await this.ordersService.markAsPaidAndDispatch(orderId, transaction.reference);
      return { status, paid: paidStatuses.includes(status), reference: transaction.reference };
    }

    if (gatewayStatus === 'failed') {
      await this.ordersService.markAsPaymentFailed(orderId, transaction.reference);
      const current = await this.orderRepository.findOne({ where: { id: orderId } });
      const status = current?.status ?? order.status;
      return { status, paid: paidStatuses.includes(status), reference: transaction.reference };
    }

    // pending / processing → toujours en cours, jamais « payé ».
    return { status: order.status, paid: false, reference: transaction.reference };
  }

  async validatePaymentAmount(
    orderId: string,
    receivedAmount: number | string | undefined | null,
  ): Promise<boolean> {
    if (receivedAmount === undefined || receivedAmount === null) {
      this.logger.warn(`Webhook: montant absent pour la commande ${orderId}`);
      return false;
    }
    const order = await this.orderRepository.findOne({
      where: { id: orderId },
    });
    if (!order) {
      this.logger.warn(`Webhook: commande ${orderId} introuvable`);
      return false;
    }
    const expected = Number(order.totalAmount);
    const received = Number(receivedAmount);
    return Number.isFinite(received) && Number.isFinite(expected) && expected > 0 && expected === received;
  }

  async processSuccessfulPayment(
    orderId: string,
    transactionRef: string,
    paymentMethod: string,
  ): Promise<void> {
    const order = await this.orderRepository.findOne({
      where: { id: orderId },
    });

    if (!order) {
      this.logger.error(`Commande introuvable pour l'ID : ${orderId}`);
      return;
    }

    const terminalPaidStatuses = [
      OrderStatus.PAID,
      OrderStatus.IN_PREPARATION,
      OrderStatus.READY_FOR_PICKUP,
      OrderStatus.DRIVER_ASSIGNED,
      OrderStatus.IN_DELIVERY,
      OrderStatus.DELIVERED_PENDING_CONFIRMATION,
      OrderStatus.DELIVERED,
      OrderStatus.COMPLETED,
      OrderStatus.DISPUTED,
      OrderStatus.REFUNDED,
    ];

    if (terminalPaidStatuses.includes(order.status)) {
      this.logger.warn(
        `Webhook ignoré : la commande ${orderId} est déjà dans un état payé/terminé (${order.status}).`,
      );
      return;
    }

    await this.ordersService.markAsPaidAndDispatch(orderId, transactionRef);
    this.logger.log(
      `Commande ${orderId} validée avec succès via ${paymentMethod}`,
    );
  }

  // ========================================================================
  // 💳 RECHARGE DE PORTEFEUILLE (top-up) — via SasPay
  // ========================================================================

  /**
   * Crée une demande de recharge et renvoie l'URL de paiement SasPay.
   * La ligne `topup_requests` est écrite AVANT l'appel SasPay : si l'appel échoue,
   * elle passe en FAILED ; sinon l'id du paiement SasPay est enregistré pour
   * retrouver la recharge au webhook (SasPay ne renvoie pas notre référence).
   */
  async createTopup(params: {
    userId: string;
    role: string;
    branchId?: string;
    amount: number;
    paymentMethod: string;
    customerName?: string;
    customerEmail?: string;
  }): Promise<{ reference: string; checkoutUrl: string | null }> {
    const network = toSasPayNetwork(params.paymentMethod);
    if (!network) {
      throw new BadRequestException('Moyen de paiement indisponible au Burkina Faso');
    }

    const clientUrl = (
      this.configService.get<string>('CLIENT_URL') || 'https://fasofree.site'
    ).replace(/\/+$/, '');
    const reference = `TOPUP-${crypto.randomUUID()}`;

    const row = await this.topupRepository.save(
      this.topupRepository.create({
        reference,
        userId: params.userId,
        walletRole: this.resolveWalletRole(params.role),
        branchId: params.branchId ?? null,
        amount: params.amount,
        status: TopupStatus.PENDING,
      }),
    );

    try {
      const payment = await this.sasPayService.createPayment({
        amount: params.amount,
        currency: 'XOF',
        country: this.sasPayService.defaultCountry,
        customer: {
          email: params.customerEmail,
          firstName: params.customerName ?? 'Client',
          lastName: 'Koliwa',
        },
        network,
        description: `Recharge portefeuille Koliwa - ${params.customerName ?? params.userId}`,
        metadata: { type: 'topup', reference },
        returnUrl: `${clientUrl}/?topup=success`,
        idempotencyKey: reference,
      });
      await this.topupRepository.update(row.id, { providerPaymentId: payment.id });
      return { reference, checkoutUrl: payment.checkoutUrl };
    } catch (err) {
      await this.topupRepository.update(row.id, { status: TopupStatus.FAILED });
      this.logger.error(`Recharge ${reference} : échec SasPay — ${(err as Error).message}`);
      throw new BadRequestException(
        'Impossible de contacter la passerelle de paiement. Veuillez réessayer.',
      );
    }
  }

  /**
   * Applique le résultat SasPay à une recharge.
   * @returns `false` si le paiement n'est pas une recharge (il appartient alors à une commande).
   *
   * Idempotence : le passage PENDING → CREDITED est conditionnel ; un webhook
   * rejoué ne crédite donc jamais deux fois. Le montant crédité est celui de la
   * demande enregistrée, jamais celui annoncé par le webhook.
   */
  async settleTopupFromSasPay(
    providerPaymentId: string,
    outcome: 'SUCCESS' | 'FAILED',
    verification?: { amount?: number },
  ): Promise<boolean> {
    const topup = await this.topupRepository.findOne({ where: { providerPaymentId } });
    if (!topup) return false;
    if (outcome === 'SUCCESS' && verification && verification.amount !== Number(topup.amount)) {
      throw new BadRequestException('Montant de recharge fournisseur incohérent.');
    }

    if (outcome === 'FAILED') {
      await this.topupRepository.update(
        { id: topup.id, status: TopupStatus.PENDING },
        { status: TopupStatus.FAILED },
      );
      return true;
    }

    const claimed = await this.topupRepository.update(
      { id: topup.id, status: TopupStatus.PENDING },
      { status: TopupStatus.CREDITED },
    );
    if (!claimed.affected) {
      this.logger.warn(`Recharge ${topup.reference} déjà traitée — ignorée`);
      return true;
    }

    try {
      await this.walletService.creditWallet(
        topup.userId,
        this.resolveWalletRole(topup.walletRole),
        Number(topup.amount),
        TransactionReason.TOPUP,
        topup.reference,
        `Recharge portefeuille via SasPay (réf. ${topup.reference})`,
        TransactionType.DEPOSIT,
        topup.branchId ?? undefined,
      );
    } catch (err) {
      // Crédit non appliqué : on remet la recharge en attente pour qu'un nouveau webhook réessaie.
      await this.topupRepository.update(topup.id, { status: TopupStatus.PENDING });
      throw err;
    }

    this.logger.log(
      `✅ Recharge ${topup.reference} créditée : +${topup.amount} XOF → ${topup.walletRole} ${topup.userId}`,
    );
    return true;
  }

  /**
   * Traduit le rôle applicatif (transmis dans le metadata à l'initiation) vers
   * le rôle de PORTEFEUILLE. Les deux enums sont distincts : `AGENCY` n'existe
   * pas dans `wallets_userrole_enum`, une société de livraison utilise donc un
   * portefeuille marchand (cf. Lot 3).
   */
  private resolveWalletRole(raw: unknown): WalletUserRole {
    const key = String(raw ?? '').toUpperCase();
    const map: Record<string, WalletUserRole> = {
      BUSINESS_ADMIN: WalletUserRole.MERCHANT,
      MERCHANT: WalletUserRole.MERCHANT,
      AGENCY: WalletUserRole.MERCHANT,
      DRIVER: WalletUserRole.DRIVER,
      COURIER: WalletUserRole.COURIER,
      CUSTOMER: WalletUserRole.CUSTOMER,
      CLIENT: WalletUserRole.CUSTOMER,
      SUPER_ADMIN: WalletUserRole.SUPER_ADMIN,
    };
    const resolved = map[key];
    if (!resolved) {
      this.logger.warn(
        `Webhook topup: rôle "${key || '(vide)'}" inconnu — repli sur MERCHANT`,
      );
      return WalletUserRole.MERCHANT;
    }
    return resolved;
  }
}
