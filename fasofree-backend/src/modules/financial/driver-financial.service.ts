/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Cron } from '@nestjs/schedule';
import { IsNull, Repository } from 'typeorm';
import { Order, OrderStatus, OrderType } from '../orders/entities/order.entity';
import { WalletService } from '../wallets/wallet.service';
import { UserRole, Wallet } from '../wallets/entities/wallet.entity';
import { TransactionReason, TransactionStatus, TransactionType, WalletTransaction } from '../wallets/entities/wallet-transaction.entity';
import { ReceiptsService } from '../receipts/receipts.service';
import { User } from '../users/entities/user.entity';

// Legacy : ancien modèle (Pass Journée 500 FCFA + 1%), conservé pour les
// historiques de wallet déjà écrits — plus jamais prélevé.
export const DAILY_PASS_FEE_AMOUNT = 500; // FCFA
export const DRIVER_MICRO_COMMISSION_RATE = 0.01;

// Commission de Koliwa sur le prix de la livraison, arrondie au franc CFA.
export const DRIVER_COMMISSION_RATE = 0.10;

@Injectable()
export class DriverFinancialService {
  private readonly logger = new Logger(DriverFinancialService.name);

  constructor(
    private readonly walletService: WalletService,
    private readonly receiptsService: ReceiptsService,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
  ) {}

  @Cron('*/30 * * * * *', { waitForCompletion: true })
  async resumeParcelSettlements(): Promise<void> {
    const pending = await this.orderRepository.createQueryBuilder('o')
      .select('o.id', 'id')
      .where('o."driverSettlementPendingAt" IS NOT NULL')
      .orderBy('o."driverSettlementPendingAt"', 'ASC')
      .addOrderBy('o.id', 'ASC')
      .limit(30)
      .getRawMany<{ id: string }>();
    for (const { id } of pending) {
      await this.tryParcelSettlement(id);
    }
  }

  private async tryParcelSettlement(id: string): Promise<void> {
    try {
      await this.settleParcel(id);
    } catch (error) {
      this.logger.error(`[Driver Settlement] Échec du règlement du colis ${id}: ${error instanceof Error ? error.message : 'erreur inconnue'}`);
    }
  }

  private async settleParcel(id: string): Promise<void> {
    await this.orderRepository.manager.transaction(async (manager) => {
      const order = await manager.createQueryBuilder(Order, 'o')
        .addSelect('o.driverSettlementPendingAt')
        .where('o.id = :id', { id })
        .setLock('pessimistic_write')
        .getOne();
      if (!order?.driverSettlementPendingAt || order.status !== OrderStatus.COMPLETED ||
        order.orderType !== OrderType.P2P_DELIVERY || !order.driverId) return;

      const { driverId } = order;
      const earnings = Number(order.deliveryFee);
      if (!Number.isFinite(earnings) || earnings < 0) throw new Error('Gain colis invalide.');
      if (earnings === 0) {
        await manager.update(Order, id, { driverCommissionAmount: 0, driverSettlementPendingAt: null });
        return;
      }

      // Sérialise aussi la création du portefeuille lors de la première course.
      await manager.findOneOrFail(User, { where: { id: driverId }, lock: { mode: 'pessimistic_write' } });
      const wallet = await manager.findOne(Wallet, {
        where: { userId: driverId, userRole: UserRole.DRIVER, branchId: IsNull() },
        lock: { mode: 'pessimistic_write' },
        order: { createdAt: 'ASC', id: 'ASC' },
      }) ?? await manager.save(manager.create(Wallet, {
        userId: driverId, userRole: UserRole.DRIVER, branchId: null,
      }));

      const ledgerEntry = {
        walletId: wallet.id, reference: id, status: TransactionStatus.COMPLETED,
      };
      // Une ancienne version pouvait créditer ce colis dès la remise signalée.
      const existing = await manager.findOneBy(WalletTransaction, {
        ...ledgerEntry, reason: TransactionReason.DELIVERY_FEE,
      });
      if (existing) {
        await manager.update(Order, id, { driverSettlementPendingAt: null });
        return;
      }

      const commission = Math.round(earnings * DRIVER_COMMISSION_RATE);
      const grossBalance = Number(wallet.balance) + earnings;
      wallet.balance = grossBalance - commission;
      wallet.availableBalance = Number(wallet.availableBalance) + earnings - commission;
      await manager.save(wallet);
      await manager.insert(WalletTransaction, {
        ...ledgerEntry, type: TransactionType.CREDIT, reason: TransactionReason.DELIVERY_FEE,
        amount: earnings, balanceAfter: grossBalance, description: `Gain course #${id.slice(-8)}`,
      });
      if (commission > 0) {
        await manager.insert(WalletTransaction, {
          ...ledgerEntry, type: TransactionType.DEBIT, reason: TransactionReason.COMMISSION,
          amount: commission, balanceAfter: wallet.balance, description: 'Commission livraison Koliwa',
        });
      }
      await this.receiptsService.createDriverOrderReceipt(order, driverId, earnings, manager);
      await manager.update(Order, id, { driverCommissionAmount: commission, driverSettlementPendingAt: null });
    });
  }

  /**
   * 🛵 Settlement livreur à la livraison :
   * 1. Crédite le gain de la course (deliveryFee)
   * 2. Prélève la commission Koliwa de 10 %,
   *    directement sur le gain qui vient d'être crédité
   */
  @OnEvent('order.delivered')
  async handleOrderDelivered(order: Order): Promise<void> {
    if (order.orderType === OrderType.P2P_DELIVERY) {
      await this.tryParcelSettlement(order.id);
      return;
    }
    try {
      if (!order.driverId) {
        return; // PICKUP / DINE_IN : aucun livreur assigné
      }

      const driverId = order.driverId;
      const orderId = order.id;
      const earnings = Number(order.deliveryFee) || 0;

      // Garde-fou d'idempotence : le gain de cette commande est déjà crédité ?
      const alreadyCredited = await this.walletService.hasLedgerEntry(
        driverId,
        UserRole.DRIVER,
        orderId,
        TransactionReason.DELIVERY_FEE,
      );
      if (alreadyCredited) {
        this.logger.warn(
          `[Driver Settlement] Déjà traité pour la commande #${orderId}`,
        );
        return;
      }

      // 1. Crédit des gains de course
      if (earnings > 0) {
        await this.walletService.creditWallet(
          driverId,
          UserRole.DRIVER,
          earnings,
          TransactionReason.DELIVERY_FEE,
          orderId,
          `Gain course #${orderId.slice(-8)}`,
        );

        // 🧾 Reçu prestataire LIVREUR automatique
        await this.receiptsService.createDriverOrderReceipt(
          order,
          driverId,
          earnings,
        );
      }

      const commission = Math.round(Math.max(0, earnings) * DRIVER_COMMISSION_RATE);

      if (commission > 0) {
        // Dette autorisée : si le livreur a déjà retiré ses gains, la commission
        // reste due — montant plafonné, donc jamais de dette importante.
        await this.walletService.debitWalletAllowNegative(
          driverId,
          UserRole.DRIVER,
          commission,
          TransactionReason.COMMISSION,
          orderId,
          `Commission Koliwa ${commission} FCFA`,
        );
        await this.orderRepository.update(orderId, {
          driverCommissionAmount: commission,
        });
        this.logger.log(
          `[Commission] ${commission} FCFA prélevés sur la course #${orderId}`,
        );
      } else {
        await this.orderRepository.update(orderId, {
          driverCommissionAmount: 0,
        });
        this.logger.log(
          `[Commission] Course #${orderId} sans commission`,
        );
      }
    } catch (error) {
      this.logger.error(
        `[Driver Financial Error] Échec settlement livreur #${order.id}: ${error?.message}`,
      );
    }
  }
}
