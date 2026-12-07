/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { Receipt, ReceiptType, ReceiptStatus } from './entities/receipt.entity';
import { Order } from '../orders/entities/order.entity';

export interface TopupReceiptParams {
  clientUserId: string;
  amount: number;
  reference: string;
  walletTransactionId?: string;
  balanceAfter?: number;
  description?: string;
}

@Injectable()
export class ReceiptsService {
  private readonly logger = new Logger(ReceiptsService.name);

  constructor(
    @InjectRepository(Receipt)
    private readonly receiptsRepo: Repository<Receipt>,
  ) {}

  /** Génère un numéro de reçu lisible : RC-YYYYMMDD-XXXX */
  private async nextReceiptNumber(repository = this.receiptsRepo): Promise<string> {
    const today = new Date();
    const date = today.toISOString().slice(0, 10).replace(/-/g, '');
    const prefix = `RC-${date}-`;

    // ✅ FIX #29 : Boucle avec retry pour gérer les concurrences
    for (let attempt = 0; attempt < 10; attempt++) {
      const todayCount = await repository
        .createQueryBuilder('r')
        .where('r.receiptNumber LIKE :prefix', { prefix: `${prefix}%` })
        .getCount();

      const seq = String(todayCount + 1 + attempt).padStart(4, '0');
      const number = `${prefix}${seq}`;

      const exists = await repository.findOne({
        where: { receiptNumber: number },
      });
      if (!exists) return number;
    }

    // Fallback improbable : timestamp comme suffixe
    return `${prefix}${Date.now().toString().slice(-4)}`;
  }

  private async persist(data: Partial<Receipt>, repository = this.receiptsRepo): Promise<Receipt> {
    const receiptNumber = await this.nextReceiptNumber(repository);
    const receipt = repository.create({ ...data, receiptNumber });
    return repository.save(receipt);
  }

  /** 🧾 Reçu de recharge wallet (client) */
  async createTopupReceipt(
    params: TopupReceiptParams,
  ): Promise<Receipt> {
    return this.persist({
      type: ReceiptType.TOPUP,
      status: ReceiptStatus.COMPLETED,
      amount: params.amount,
      reference: params.reference,
      description: params.description ?? 'Recharge de portefeuille Koliwa',
      clientUserId: params.clientUserId,
      walletTransactionId: params.walletTransactionId ?? null,
      balanceAfter: params.balanceAfter ?? null,
    });
  }

  /** 🧾 Reçu de paiement de commande (client) */
  async createClientOrderReceipt(order: Order): Promise<Receipt> {
    return this.persist({
      type: ReceiptType.ORDER_PAYMENT,
      status: ReceiptStatus.COMPLETED,
      amount: Number(order.totalAmount),
      reference: order.paymentTransactionRef ?? order.id,
      description: `Paiement de la commande ${order.id}`,
      clientUserId: order.clientId,
      driverUserId: order.driverId ?? null,
      businessId: order.businessId,
      orderId: order.id,
    });
  }

  /** 🧾 Reçu prestataire MARCHAND (règlement à COMPLETED) */
  async createMerchantOrderReceipt(
    order: Order,
    merchantUserId: string,
    amount: number,
  ): Promise<Receipt> {
    return this.persist({
      type: ReceiptType.ORDER_PAYMENT,
      status: ReceiptStatus.COMPLETED,
      amount,
      reference: order.paymentTransactionRef ?? order.id,
      description: `Vente de la commande ${order.id} (net de commission Koliwa)`,
      merchantUserId,
      businessId: order.businessId,
      orderId: order.id,
    });
  }

  /** 🧾 Reçu prestataire LIVREUR (gain de livraison à DELIVERED) */
  async createDriverOrderReceipt(
    order: Order,
    driverUserId: string,
    amount: number,
    manager?: EntityManager,
  ): Promise<Receipt> {
    return this.persist({
      type: ReceiptType.DELIVERY_FEE,
      status: ReceiptStatus.COMPLETED,
      amount,
      reference: order.id,
      description: `Gain de livraison de la commande ${order.id}`,
      driverUserId,
      clientUserId: order.clientId,
      businessId: order.businessId,
      orderId: order.id,
    }, manager?.getRepository(Receipt));
  }

  /** Retrouver ses reçus (client OU marchand OU livreur) */
  async findMyReceipts(
    userId: string,
    options: { type?: ReceiptType; limit?: number } = {},
  ): Promise<Receipt[]> {
    const qb = this.receiptsRepo
      .createQueryBuilder('r')
      .where(
        'r.clientUserId = :userId OR r.merchantUserId = :userId OR r.driverUserId = :userId',
        { userId },
      )
      .orderBy('r.createdAt', 'DESC')
      .limit(options.limit ?? 50);

    if (options.type) {
      qb.andWhere('r.type = :type', { type: options.type });
    }

    return qb.getMany();
  }

  /** Reçu unique (vérifie l'appartenance) */
  async findMyReceiptById(userId: string, receiptId: string): Promise<Receipt> {
    const receipt = await this.receiptsRepo.findOne({
      where: { id: receiptId },
    });
    if (
      !receipt ||
      (receipt.clientUserId !== userId &&
        receipt.merchantUserId !== userId &&
        receipt.driverUserId !== userId)
    ) {
      throw new NotFoundException('Reçu introuvable');
    }
    return receipt;
  }
}
