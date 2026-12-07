/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { randomUUID } from 'crypto';
import { Injectable, Logger, NotFoundException, BadRequestException, HttpException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, EntityManager, In, IsNull } from 'typeorm';
import { Wallet, UserRole } from './entities/wallet.entity';
import { WalletTransaction, TransactionType, TransactionReason, TransactionStatus } from './entities/wallet-transaction.entity';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { Business } from '../businesses/entities/business.entity';
import { PayoutRequest, PayoutStatus, UserRole as PayoutUserRole } from '../financial/entities/payout-request.entity';
import { ConfigService } from '@nestjs/config';

// Définition propre pour le retour des requêtes SUM()
interface SumResult {
  sum: string | null;
}

// Éligibilité au payout (utilisé par le cron calculateAvailablePayouts)
interface PayoutEligibility {
  userId: string;
  userRole: UserRole;
  walletId: string;
  currentBalance: number;
  availableForPayout: number;
  periodRevenue: number;
  periodPaid: number;
  branchId?: string;
}

@Injectable()
export class WalletService {
  private readonly logger = new Logger(WalletService.name);

  constructor(
    @InjectRepository(Wallet)
    private readonly walletRepository: Repository<Wallet>,
    @InjectRepository(WalletTransaction)
    private readonly transactionRepository: Repository<WalletTransaction>,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(Business)
    private readonly businessRepository: Repository<Business>,
    @InjectRepository(PayoutRequest)
    private readonly payoutRequestRepository: Repository<PayoutRequest>,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Obtient ou crée automatiquement le portefeuille d'un utilisateur
   * branchId optionnel : pour les marchands, 1 wallet par agence
   */
  async getOrCreateWallet(userId: string, userRole: UserRole, branchId?: string): Promise<Wallet> {
    const where: any = { userId, userRole };
    if (branchId) where.branchId = branchId;

    let wallet = await this.walletRepository.findOne({ where });

    if (!wallet) {
      wallet = this.walletRepository.create({
        userId,
        userRole,
        branchId: branchId || null,
        balance: 0,
        availableBalance: 0,
        heldBalance: 0,
      });
      await this.walletRepository.save(wallet);
      this.logger.log(
        `[Wallet Created] NOUVEAU portefeuille pour ${userRole} ${userId}${branchId ? ` (agence ${branchId})` : ''}`,
      );
    }

    return wallet;
  }

  /**
   * Crédite le solde d'un portefeuille de manière atomique (ACID)
   */
  async creditWallet(
    userId: string,
    userRole: UserRole,
    amount: number,
    reason: TransactionReason,
    reference?: string,
    description?: string,
    transactionType: TransactionType = TransactionType.CREDIT,
    branchId?: string,
  ): Promise<{ wallet: Wallet; transaction: WalletTransaction }> {
    if (amount <= 0) {
      throw new BadRequestException('Le montant doit être supérieur à 0');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      // 1. Récupérer le wallet avec verrouillage écriture
      const whereCredit: any = { userId, userRole };
      if (branchId) whereCredit.branchId = branchId;

      let wallet = await queryRunner.manager.findOne(Wallet, {
        where: whereCredit,
        lock: { mode: 'pessimistic_write' },
      });

      if (!wallet) {
        wallet = queryRunner.manager.create(Wallet, {
          userId,
          userRole,
          branchId: branchId || null,
          balance: 0,
          availableBalance: 0,
          heldBalance: 0,
        });
        await queryRunner.manager.save(wallet);
      }

      // 🔒 Idempotence forte : si une opération avec la même référence a DÉJÀ été
      // créditée sur ce wallet, on ignore (pas de double crédit). Le lock
      // pessimiste sur le wallet sérialise les écritures concurrentes du même wallet.
      if (reference) {
        const existing = await queryRunner.manager.findOne(WalletTransaction, {
          where: {
            walletId: wallet.id,
            reference,
            reason,
            status: TransactionStatus.COMPLETED,
          },
        });
        if (existing) {
          await queryRunner.rollbackTransaction();
          this.logger.warn(
            `[Wallet Credit] Ignoré (déjà crédité) : ref=${reference} pour ${userRole} ${userId}`,
          );
          return {
            wallet,
            transaction: existing,
          };
        }
      }

      // 2. Calculer le nouveau solde
      wallet.balance = Number(wallet.balance) + Number(amount);
      wallet.availableBalance = Number(wallet.availableBalance) + Number(amount);
      await queryRunner.manager.save(wallet);

      // 3. Enregistrer l'écriture au grand livre (Ledger)
      const transaction = queryRunner.manager.create(WalletTransaction, {
        walletId: wallet.id,
        branchId: branchId || null,
        type: transactionType,
        reason,
        status: TransactionStatus.COMPLETED,
        amount,
        balanceAfter: wallet.balance,
        reference,
        description,
      });
      await queryRunner.manager.save(transaction);

      await queryRunner.commitTransaction();
      this.logger.log(
        `[Wallet Credit] +${amount} XOF pour ${userRole} ${userId}. Nouveau solde: ${wallet.balance}`,
      );

      return { wallet, transaction };
    } catch (error: unknown) {
      // Annulation OBLIGATOIRE de la transaction en cas d'erreur
      await queryRunner.rollbackTransaction();

      const errorMessage =
        error instanceof Error ? error.message : 'Erreur inconnue';
      this.logger.error(`[Wallet Credit Error] ${errorMessage}`);

      // Si c'est déjà une exception HTTP NestJS, on la relance telle quelle
      if (error instanceof HttpException) {
        throw error;
      }
      throw new BadRequestException(
        'Une erreur inattendue est survenue lors du crédit',
      );
    } finally {
      // Libération OBLIGATOIRE du queryRunner pour éviter les fuites de mémoire
      await queryRunner.release();
    }
  }

  /**
   * 💰 Crédit MANUEL d'un portefeuille par le SUPER_ADMIN.
   *
   * Réutilise `creditWallet` (transaction ACID + écriture au grand livre) pour
   * ne PAS dupliquer la logique d'écriture. Une `reference` externe rend
   * l'opération IDEMPOTENTE : rejouer la même requête (double clic, retry
   * réseau) ne crédite pas deux fois.
   */
  async adminCreditWallet(params: {
    userId: string;
    userRole: UserRole;
    amount: number;
    branchId?: string;
    reason?: string;
    reference?: string;
    actorId?: string;
  }): Promise<{ wallet: Wallet; transaction: WalletTransaction }> {
    const reference =
      params.reference?.trim() || `ADMIN-CREDIT-${randomUUID()}`;
    const motive = params.reason?.trim();
    const description = motive
      ? `Crédit manuel Super Admin — ${motive}`
      : 'Crédit manuel Super Admin';

    const result = await this.creditWallet(
      params.userId,
      params.userRole,
      params.amount,
      // On réutilise `TOPUP` : c'est une recharge de portefeuille. Aucune
      // nouvelle valeur d'enum n'est donc nécessaire (pas de migration).
      TransactionReason.TOPUP,
      reference,
      description,
      TransactionType.CREDIT,
      params.branchId,
    );

    this.logger.log(
      `[Admin Credit] +${params.amount} XOF ${params.userRole} ${
        params.userId
      }${params.branchId ? ` (agence ${params.branchId})` : ''} par ${
        params.actorId ?? 'super-admin'
      } — ref ${reference}`,
    );

    return result;
  }

  /**
   * Débite le solde d'un portefeuille (avec vérification de solde suffisant).
   * Si externalManager est fourni, le débit s'effectue dans la transaction existante.
   */
  async debitWallet(
    userId: string,
    userRole: UserRole,
    amount: number,
    reason: TransactionReason,
    reference?: string,
    description?: string,
    branchId?: string,
    externalManager?: any,
  ): Promise<{ wallet: Wallet; transaction: WalletTransaction }> {
    if (amount <= 0) {
      throw new BadRequestException('Le montant doit être supérieur à 0');
    }

    // Si un EntityManager externe est fourni, l'utiliser (même transaction)
    if (externalManager) {
      return this.debitWalletWithManager(externalManager, userId, userRole, amount, reason, reference, description, branchId);
    }

    // Sinon, créer sa propre transaction
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const result = await this.debitWalletWithManager(queryRunner.manager, userId, userRole, amount, reason, reference, description, branchId);
      await queryRunner.commitTransaction();
      return result;
    } catch (error: unknown) {
      await queryRunner.rollbackTransaction();
      const errorMessage = error instanceof Error ? error.message : 'Erreur inconnue';
      this.logger.error(`[Wallet Debit Error] ${errorMessage}`);
      if (error instanceof HttpException) throw error;
      throw new BadRequestException('Une erreur inattendue est survenue lors du débit');
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Logique interne de débit — opère sur un EntityManager donné.
   */
  private async debitWalletWithManager(
    manager: any,
    userId: string,
    userRole: UserRole,
    amount: number,
    reason: TransactionReason,
    reference?: string,
    description?: string,
    branchId?: string,
  ): Promise<{ wallet: Wallet; transaction: WalletTransaction }> {
    const whereDebit: any = { userId, userRole };
    if (branchId) whereDebit.branchId = branchId;

    const wallet = await manager.findOne(Wallet, {
      where: whereDebit,
      lock: { mode: 'pessimistic_write' },
    });

    if (!wallet) {
      throw new NotFoundException(
        `Portefeuille introuvable pour ${userRole} ${userId}${branchId ? ` (agence ${branchId})` : ''}`,
      );
    }

    if (reference) {
      const existing = await manager.findOne(WalletTransaction, {
        where: { walletId: wallet.id, reference, status: TransactionStatus.COMPLETED },
      });
      if (existing) return { wallet, transaction: existing };
    }

    if (
      Number(wallet.balance) < Number(amount) ||
      Number(wallet.availableBalance) < Number(amount)
    ) {
      throw new BadRequestException(
        `Solde disponible insuffisant. Disponible: ${wallet.availableBalance} XOF, Requis: ${amount} XOF`,
      );
    }

    wallet.balance = Number(wallet.balance) - Number(amount);
    wallet.availableBalance = Number(wallet.availableBalance) - Number(amount);
    await manager.save(wallet);

    const transaction = manager.create(WalletTransaction, {
      walletId: wallet.id,
      branchId: branchId || null,
      type: TransactionType.DEBIT,
      reason,
      status: TransactionStatus.COMPLETED,
      amount,
      balanceAfter: wallet.balance,
      reference,
      description,
    });
    await manager.save(transaction);

    this.logger.log(
      `[Wallet Debit] -${amount} XOF pour ${userRole} ${userId}. Nouveau solde: ${wallet.balance}`,
    );

    return { wallet, transaction };
  }

  /**
   * 💳 Débit autorisant le passage en négatif (dette)
   * Utilisé pour le "Pass Journée" (500 FCFA) du livreur : la course est payée
   * même si le solde est insuffisant, le wallet passe alors en dette.
   */
  async debitWalletAllowNegative(
    userId: string,
    userRole: UserRole,
    amount: number,
    reason: TransactionReason,
    reference?: string,
    description?: string,
    branchId?: string,
  ): Promise<{ wallet: Wallet; transaction: WalletTransaction }> {
    if (amount <= 0) {
      throw new BadRequestException('Le montant doit être supérieur à 0');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const whereNegative: any = { userId, userRole };
      if (branchId) whereNegative.branchId = branchId;

      const wallet = await queryRunner.manager.findOne(Wallet, {
        where: whereNegative,
        lock: { mode: 'pessimistic_write' },
      });

      if (!wallet) {
        throw new NotFoundException(
          `Portefeuille introuvable pour ${userRole} ${userId}${branchId ? ` (agence ${branchId})` : ''}`,
        );
      }

      wallet.balance = Number(wallet.balance) - Number(amount);
      wallet.availableBalance = Number(wallet.availableBalance) - Number(amount);
      await queryRunner.manager.save(wallet);

      const transaction = queryRunner.manager.create(WalletTransaction, {
        walletId: wallet.id,
        branchId: branchId || null,
        type: TransactionType.DEBIT,
        reason,
        status: TransactionStatus.COMPLETED,
        amount,
        balanceAfter: wallet.balance,
        reference,
        description,
      });
      await queryRunner.manager.save(transaction);

      await queryRunner.commitTransaction();
      this.logger.log(
        `[Wallet Debit (Negative)] -${amount} XOF pour ${userRole} ${userId}. Nouveau solde: ${wallet.balance}`,
      );

      return { wallet, transaction };
    } catch (error: unknown) {
      await queryRunner.rollbackTransaction();

      const errorMessage =
        error instanceof Error ? error.message : 'Erreur inconnue';
      this.logger.error(`[Wallet Debit Error] ${errorMessage}`);

      if (error instanceof HttpException) {
        throw error;
      }
      throw new BadRequestException(
        'Une erreur inattendue est survenue lors du débit',
      );
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Bloquer des fonds pour un retrait en cours (hold/release pattern).
   * Déplace `amount` de availableBalance → heldBalance.
   * Vérifie que availableBalance >= amount.
   */
  async holdFunds(
    userId: string,
    userRole: UserRole,
    amount: number,
    branchId?: string,
    reference?: string,
    manager?: EntityManager,
  ): Promise<Wallet> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Le montant doit être supérieur à 0');
    }
    if (manager) return this.recordHold(manager, userId, userRole, amount, branchId, reference);

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const wallet = await this.recordHold(queryRunner.manager, userId, userRole, amount, branchId, reference);
      await queryRunner.commitTransaction();
      return wallet;
    } catch (error: unknown) {
      await queryRunner.rollbackTransaction();
      if (error instanceof HttpException) throw error;
      throw new BadRequestException('Erreur lors du blocage des fonds');
    } finally {
      await queryRunner.release();
    }
  }

  private async recordHold(
    manager: EntityManager, userId: string, userRole: UserRole,
    amount: number, branchId?: string, reference?: string,
  ): Promise<Wallet> {
      const wallet = await manager.findOne(Wallet, {
        where: { userId, userRole, branchId: branchId ?? IsNull() },
        lock: { mode: 'pessimistic_write' },
        order: { createdAt: 'ASC', id: 'ASC' },
      });

      if (!wallet) {
        throw new NotFoundException(
          `Portefeuille introuvable pour ${userRole} ${userId}${branchId ? ` (agence ${branchId})` : ''}`,
        );
      }

      if (Number(wallet.availableBalance) < Number(amount)) {
        throw new BadRequestException(
          `Solde disponible insuffisant. Disponible: ${wallet.availableBalance} XOF, Requis: ${amount} XOF`,
        );
      }

      wallet.availableBalance = Number(wallet.availableBalance) - Number(amount);
      wallet.heldBalance = Number(wallet.heldBalance) + Number(amount);
      await manager.save(wallet);

      await manager.save(
        manager.create(WalletTransaction, {
          walletId: wallet.id,
          branchId: branchId || null,
          type: TransactionType.DEBIT,
          reason: TransactionReason.WITHDRAWAL,
          status: TransactionStatus.PENDING,
          amount,
          balanceAfter: wallet.balance,
          reference: reference || `HOLD-${wallet.id}-${Date.now()}`,
          description: 'Blocage temporaire pour retrait',
        }),
      );

      return wallet;
  }

  async settleWithdrawalReservation(manager: EntityManager, payout: PayoutRequest, paid: boolean) {
    const amount = Number(payout.reservedAmount);
    if (!payout.walletId || !payout.transactionReference || !Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Réservation de retrait invalide.');
    }
    const wallet = await manager.findOne(Wallet, {
      where: { id: payout.walletId, userId: payout.userId },
      lock: { mode: 'pessimistic_write' },
    });
    const hold = wallet && await manager.findOneBy(WalletTransaction, {
      walletId: wallet.id, reference: payout.transactionReference,
      status: TransactionStatus.PENDING, reason: TransactionReason.WITHDRAWAL,
      type: TransactionType.DEBIT,
    });
    if (!wallet || !hold || Number(hold.amount) !== amount || Number(wallet.heldBalance) < amount) {
      throw new BadRequestException('La réservation de ce retrait doit être rapprochée.');
    }
    wallet.heldBalance = Number(wallet.heldBalance) - amount;
    if (paid) wallet.balance = Number(wallet.balance) - amount;
    else wallet.availableBalance = Number(wallet.availableBalance) + amount;
    hold.status = paid ? TransactionStatus.COMPLETED : TransactionStatus.FAILED;
    hold.balanceAfter = wallet.balance;
    await manager.save(wallet);
    await manager.save(hold);
  }

  /**
   * Libérer des fonds tenus (échec du retrait).
   * Déplace `amount` de heldBalance → availableBalance.
   */
  async releaseHeldFunds(
    userId: string,
    userRole: UserRole,
    amount: number,
    branchId?: string,
    reference?: string,
  ): Promise<Wallet> {
    if (amount <= 0) {
      throw new BadRequestException('Le montant doit être supérieur à 0');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const wallet = await queryRunner.manager.findOne(Wallet, {
        where: { userId, userRole, branchId: branchId ?? IsNull() },
        lock: { mode: 'pessimistic_write' },
        order: { createdAt: 'ASC', id: 'ASC' },
      });

      if (!wallet) {
        throw new NotFoundException(
          `Portefeuille introuvable pour ${userRole} ${userId}${branchId ? ` (agence ${branchId})` : ''}`,
        );
      }

      const heldAmount = Number(wallet.heldBalance);
      if (heldAmount < Number(amount)) {
        this.logger.warn(
          `[Wallet Release] Tentative de libération de ${amount} XOF mais heldBalance = ${heldAmount}. Clamp à ${heldAmount}.`,
        );
        amount = heldAmount;
      }

      wallet.heldBalance = Number(wallet.heldBalance) - Number(amount);
      wallet.availableBalance = Number(wallet.availableBalance) + Number(amount);
      await queryRunner.manager.save(wallet);

      if (reference) {
        await queryRunner.manager.update(
          WalletTransaction,
          { walletId: wallet.id, reference, status: TransactionStatus.PENDING },
          { status: TransactionStatus.FAILED },
        );
      }

      await queryRunner.manager.save(
        queryRunner.manager.create(WalletTransaction, {
          walletId: wallet.id,
          branchId: branchId || null,
          type: TransactionType.CREDIT,
          reason: TransactionReason.WITHDRAWAL,
          status: TransactionStatus.COMPLETED,
          amount,
          balanceAfter: wallet.balance,
          reference: `RELEASE-${wallet.id}-${Date.now()}`,
          description: 'Libération d’un retrait échoué',
        }),
      );

      await queryRunner.commitTransaction();
      this.logger.log(
        `[Wallet Release] ${amount} XOF libérés pour ${userRole} ${userId}. Disponible: ${wallet.availableBalance}, En attente: ${wallet.heldBalance}`,
      );

      return wallet;
    } catch (error: unknown) {
      await queryRunner.rollbackTransaction();
      if (error instanceof HttpException) throw error;
      throw new BadRequestException('Erreur lors de la libération des fonds');
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * Confirmer un hold (retrait réussi → débit définitif).
   * Décremente heldBalance et balance du montant retenu.
   */
  async confirmHold(
    userId: string,
    userRole: UserRole,
    amount: number,
    reason: TransactionReason,
    reference?: string,
    description?: string,
    branchId?: string,
  ): Promise<{ wallet: Wallet; transaction: WalletTransaction }> {
    if (amount <= 0) {
      throw new BadRequestException('Le montant doit être supérieur à 0');
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      const wallet = await queryRunner.manager.findOne(Wallet, {
        where: { userId, userRole, branchId: branchId ?? IsNull() },
        lock: { mode: 'pessimistic_write' },
        order: { createdAt: 'ASC', id: 'ASC' },
      });

      if (!wallet) {
        throw new NotFoundException(
          `Portefeuille introuvable pour ${userRole} ${userId}${branchId ? ` (agence ${branchId})` : ''}`,
        );
      }

      // FIX #7 : vérifier que le montant retenu est suffisant
      if (Number(wallet.heldBalance) < Number(amount)) {
        throw new BadRequestException(
          `Solde en attente insuffisant pour confirmer le hold. En attente: ${wallet.heldBalance} XOF, Requis: ${amount} XOF`,
        );
      }

      wallet.heldBalance = Number(wallet.heldBalance) - Number(amount);
      wallet.balance = Number(wallet.balance) - Number(amount);
      await queryRunner.manager.save(wallet);

      if (reference) {
        await queryRunner.manager.update(
          WalletTransaction,
          { walletId: wallet.id, reference, status: TransactionStatus.PENDING },
          { status: TransactionStatus.COMPLETED },
        );
      }

      let transaction = reference
        ? await queryRunner.manager.findOne(WalletTransaction, {
            where: { walletId: wallet.id, reference, status: TransactionStatus.COMPLETED },
          })
        : null;
      if (!transaction) {
        transaction = queryRunner.manager.create(WalletTransaction, {
        walletId: wallet.id,
        branchId: branchId || null,
        type: TransactionType.DEBIT,
        reason,
        status: TransactionStatus.COMPLETED,
        amount,
        balanceAfter: wallet.balance,
        reference,
        description,
        });
        await queryRunner.manager.save(transaction);
      }

      await queryRunner.commitTransaction();
      this.logger.log(
        `[Wallet Confirm Hold] -${amount} XOF confirmé pour ${userRole} ${userId}. Balance: ${wallet.balance}, En attente: ${wallet.heldBalance}`,
      );

      return { wallet, transaction };
    } catch (error: unknown) {
      await queryRunner.rollbackTransaction();
      if (error instanceof HttpException) throw error;
      throw new BadRequestException('Erreur lors de la confirmation du hold');
    } finally {
      await queryRunner.release();
    }
  }

  /**
   * 🔍 Vérifie si une écriture au grand livre existe déjà (garde-fou d'idempotence)
   * Ex: un crédit de gain de course, un débit de Pass, déjà enregistré pour une commande.
   */
  async hasLedgerEntry(
    userId: string,
    userRole: UserRole,
    reference: string,
    reason: TransactionReason,
    branchId?: string,
  ): Promise<boolean> {
    if (!reference) return false;

    const whereLedger: any = { userId, userRole };
    if (branchId) whereLedger.branchId = branchId;

    const wallet = await this.walletRepository.findOne({
      where: whereLedger,
    });
    if (!wallet) return false;

    const existing = await this.transactionRepository.findOne({
      where: { walletId: wallet.id, reference, reason },
    });

    return Boolean(existing);
  }

  /**
   * 🕐 Le "Pass Journée" (500 FCFA) a-t-il déjà été débité aujourd'hui pour ce livreur ?
   */
  async hasDailyPassFeeBeenChargedToday(driverId: string): Promise<boolean> {
    if (!driverId) return true;

    const wallet = await this.walletRepository.findOne({
      where: { userId: driverId, userRole: UserRole.DRIVER },
    });
    if (!wallet) return false;

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const existing = await this.transactionRepository
      .createQueryBuilder('tx')
      .where('tx.walletId = :walletId', { walletId: wallet.id })
      .andWhere('tx.reason = :reason', {
        reason: TransactionReason.DAILY_PASS_FEE,
      })
      .andWhere('tx.createdAt >= :startOfDay', { startOfDay })
      .getOne();

    return Boolean(existing);
  }

  /**
   * Méthode requise par FinancialMonitoringService
   * Calcule le total du passif virtuel (la somme de l'argent dû à tous les livreurs et marchands)
   */
  async getTotalVirtualLiabilities(): Promise<{
    driversTotal: number;
    merchantsTotal: number;
    grandTotal: number;
  }> {
    // Utilisation d'un typage strict avec getRawOne<SumResult>()
    const driversResult = await this.walletRepository
      .createQueryBuilder('wallet')
      .select('SUM(wallet.balance)', 'sum')
      .where('wallet.userRole = :role', { role: UserRole.DRIVER })
      .getRawOne<SumResult>();

    const merchantsResult = await this.walletRepository
      .createQueryBuilder('wallet')
      .select('SUM(wallet.balance)', 'sum')
      .where('wallet.userRole = :role', { role: UserRole.MERCHANT })
      .getRawOne<SumResult>();

    // Nullish coalescing operator (??) est plus sûr que (||) pour gérer le cas où la table est vide
    const driversTotal = parseFloat(driversResult?.sum ?? '0');
    const merchantsTotal = parseFloat(merchantsResult?.sum ?? '0');

    return {
      driversTotal,
      merchantsTotal,
      grandTotal: driversTotal + merchantsTotal,
    };
  }

  /**
   * Récupère l'historique des transactions
   */
  async getTransactionHistory(
    walletId: string,
    limit = 20,
  ): Promise<WalletTransaction[]> {
    return this.transactionRepository.find({
      where: { walletId },
      order: { createdAt: 'DESC' },
      take: limit,
    });
  }

  async getTransactionHistoryForUser(
    walletId: string,
    userId: string,
    isSuperAdmin: boolean,
    limit = 20,
  ): Promise<WalletTransaction[]> {
    const wallet = await this.walletRepository.findOne({
      where: { id: walletId },
    });

    if (!wallet) {
      throw new NotFoundException('Portefeuille introuvable');
    }

    if (!isSuperAdmin && wallet.userId !== userId) {
      throw new BadRequestException('Accès non autorisé à ce portefeuille');
    }

    return this.getTransactionHistory(
      walletId,
      Math.min(Math.max(limit, 1), 100),
    );
  }

  // ========================================================================
  // 💰 CRON JOB: Calcul des soldes disponibles pour les payouts (Commerçants & Livreurs)
  // S'exécute tous les jours à minuit
  // ========================================================================
  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async calculateAvailablePayouts(): Promise<void> {
    this.logger.log(
      '[Payout Cron] Début du calcul des soldes disponibles pour les payouts',
    );

    try {
      // 1. Calculer les soldes des commerçants
      const merchantWallets = await this.walletRepository.find({
        where: { userRole: UserRole.MERCHANT },
      });

      const merchantPayouts: PayoutEligibility[] = [];
      for (const wallet of merchantWallets) {
        // 🔒 Si le wallet a un branchId, calculer les revenus de CETTE agence uniquement
        const targetBusinessIds = wallet.branchId
          ? [wallet.branchId]
          : (await this.businessRepository.find({
              where: { ownerId: wallet.userId },
              select: { id: true },
            })).map((b) => b.id);

        if (targetBusinessIds.length === 0) continue;

        const totalRevenue = await this.orderRepository
          .createQueryBuilder('o')
          .select('SUM(o.merchantPayoutAmount)', 'sum')
          .where('o.businessId IN (:...businessIds)', { businessIds: targetBusinessIds })
          .andWhere('o.status = :status', { status: OrderStatus.COMPLETED })
          .andWhere('o.createdAt >= :cutoff', {
            cutoff: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
          })
          .getRawOne<{ sum: string }>();

        const revenue = parseFloat(totalRevenue?.sum || '0');

        // Déduire les commissions déjà payées
        const paidCommissions = await this.transactionRepository
          .createQueryBuilder('tx')
          .select('SUM(tx.amount)', 'sum')
          .where('tx.walletId = :walletId', { walletId: wallet.id })
          .andWhere('tx.reason = :reason', { reason: TransactionReason.PAYOUT })
          .andWhere('tx.createdAt >= :cutoff', {
            cutoff: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
          })
          .getRawOne<{ sum: string }>();

        const paid = parseFloat(paidCommissions?.sum || '0');
        const availableBalance = revenue - paid;

        if (availableBalance > 0) {
          merchantPayouts.push({
            userId: wallet.userId,
            userRole: UserRole.MERCHANT,
            walletId: wallet.id,
            branchId: wallet.branchId ?? undefined,
            currentBalance: Number(wallet.balance),
            availableForPayout: availableBalance,
            periodRevenue: revenue,
            periodPaid: paid,
          });
        }
      }

      // 2. Calculer les gains des livreurs
      const driverWallets = await this.walletRepository.find({
        where: { userRole: In([UserRole.DRIVER, UserRole.COURIER]) },
      });

      const driverPayouts: PayoutEligibility[] = [];
      for (const wallet of driverWallets) {
        // Calculer les frais de livraison gagnés
        const totalEarnings = await this.orderRepository
          .createQueryBuilder('o')
          .select('SUM(o.deliveryFee)', 'sum')
          .where('o.driverId = :driverId', { driverId: wallet.userId })
          .andWhere('o.status = :status', { status: OrderStatus.COMPLETED })
          .andWhere('o.createdAt >= :cutoff', {
            cutoff: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
          })
          .getRawOne<{ sum: string }>();

        const earnings = parseFloat(totalEarnings?.sum || '0');

        // Déduire les payouts déjà effectués
        const paidEarnings = await this.transactionRepository
          .createQueryBuilder('tx')
          .select('SUM(tx.amount)', 'sum')
          .where('tx.walletId = :walletId', { walletId: wallet.id })
          .andWhere('tx.reason = :reason', { reason: TransactionReason.PAYOUT })
          .andWhere('tx.createdAt >= :cutoff', {
            cutoff: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
          })
          .getRawOne<{ sum: string }>();

        const paid = parseFloat(paidEarnings?.sum || '0');
        const availableBalance = earnings - paid;

        if (availableBalance > 0) {
          driverPayouts.push({
            userId: wallet.userId,
            userRole: wallet.userRole,
            walletId: wallet.id,
            branchId: wallet.branchId ?? undefined,
            currentBalance: Number(wallet.balance),
            availableForPayout: availableBalance,
            periodRevenue: earnings,
            periodPaid: paid,
          });
        }
      }

      this.logger.log(
        `[Payout Cron] ${merchantPayouts.length} commerçant(s) éligible(s) pour payout - Total: ${merchantPayouts.reduce((sum, p) => sum + p.availableForPayout, 0).toLocaleString()} FCFA`,
      );
      this.logger.log(
        `[Payout Cron] ${driverPayouts.length} livreur(s) éligible(s) pour payout - Total: ${driverPayouts.reduce((sum, p) => sum + p.availableForPayout, 0).toLocaleString()} FCFA`,
      );

      // 3. Persister les demandes de payout dans payout_requests (file d'attente
      // pour approbation Super Admin) — idempotent : une seule demande PENDING
      // par (userId, userRole) pour éviter de re-empiler chaque nuit.
      const minPayoutAmount = this.configService.get<number>(
        'MIN_PAYOUT_AMOUNT',
        5000,
      );

      const eligibleMerchantPayouts = merchantPayouts.filter(
        (p) => p.availableForPayout >= minPayoutAmount,
      );
      const eligibleDriverPayouts = driverPayouts.filter(
        (p) => p.availableForPayout >= minPayoutAmount,
      );

      this.logger.log(
        `[Payout Cron] ${eligibleMerchantPayouts.length} commerçant(s) au-dessus du seuil (${minPayoutAmount} FCFA)`,
      );
      this.logger.log(
        `[Payout Cron] ${eligibleDriverPayouts.length} livreur(s) au-dessus du seuil (${minPayoutAmount} FCFA)`,
      );

      let created = 0;
      for (const payout of [...eligibleMerchantPayouts, ...eligibleDriverPayouts]) {
        let held = false;
        let payoutReference = '';
        try {
          const existing = await this.payoutRequestRepository.findOne({
            where: {
              userId: payout.userId,
              userRole: payout.userRole as unknown as PayoutUserRole,
              status: In([PayoutStatus.PENDING, PayoutStatus.APPROVED]),
            },
          });
          if (existing) continue;

          payoutReference = `CRON-PAYOUT-${payout.userId}-${Date.now()}`;
          await this.holdFunds(
            payout.userId,
            payout.userRole,
            payout.availableForPayout,
            payout.branchId,
            payoutReference,
          );
          held = true;
          const request = this.payoutRequestRepository.create({
            userId: payout.userId,
            userRole: payout.userRole as unknown as PayoutUserRole,
            walletId: payout.walletId,
            branchId: payout.branchId ?? null,
            amount: payout.availableForPayout,
            fees: 0,
            netAmount: payout.availableForPayout,
            transactionReference: payoutReference,
            phoneNumber: '', // renseigné au moment de l'exécution par le Super Admin
            status: PayoutStatus.PENDING,
          });
          await this.payoutRequestRepository.save(request);
          created++;
          this.logger.log(
            `[Payout Request] ${payout.userRole} ${payout.userId}: ${payout.availableForPayout.toLocaleString()} FCFA en file d'attente`,
          );
        } catch (err) {
          if (held) {
            await this.releaseHeldFunds(
              payout.userId,
              payout.userRole,
              payout.availableForPayout,
              payout.branchId,
              payoutReference,
            ).catch((releaseError) =>
              this.logger.error(
                `[Payout Cron] Échec de libération ${payout.userId}: ${releaseError instanceof Error ? releaseError.message : releaseError}`,
              ),
            );
          }
          this.logger.error(
            `[Payout Cron] Échec d'enregistrement pour ${payout.userId}: ${err?.message ?? err}`,
          );
        }
      }

      this.logger.log(
        `[Payout Cron] ${created} nouvelle(s) demande(s) de payout enregistrée(s)`,
      );
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'Erreur inconnue';
      this.logger.error(
        `[Payout Cron Error] Erreur lors du calcul des payouts: ${errorMessage}`,
      );
    }
  }

  // ========================================================================
  // 💰 Générer un ordre de virement manuel (pour approbation Super Admin)
  // ========================================================================
  async generatePayoutRequest(
    userId: string,
    userRole: UserRole,
  ): Promise<{ success: boolean; amount: number; message: string }> {
    const wallet = await this.walletRepository.findOne({
      where: { userId, userRole },
    });

    if (!wallet) {
      throw new NotFoundException('Portefeuille introuvable');
    }

    const availableBalance = Number(wallet.availableBalance);
    const minPayoutAmount = this.configService.get<number>(
      'MIN_PAYOUT_AMOUNT',
      5000,
    );

    if (availableBalance < minPayoutAmount) {
      return {
        success: false,
        amount: availableBalance,
        message: `Solde insuffisant. Minimum requis: ${minPayoutAmount} FCFA`,
      };
    }

    const existingRequest = await this.payoutRequestRepository.findOne({
      where: {
        userId,
        userRole: userRole as unknown as PayoutUserRole,
        status: In([PayoutStatus.PENDING, PayoutStatus.APPROVED]),
      },
    });
    if (existingRequest) {
      return {
        success: true,
        amount: Number(existingRequest.amount),
        message:
          "Une demande de payout est déjà en attente d'approbation Super Admin.",
      };
    }

    const fees = Math.round(
      availableBalance * Number(this.configService.get('PAYOUT_FEE_PERCENTAGE', 0)),
    ) / 100;
    const netAmount = Math.max(0, availableBalance - fees);
    const payoutReference = `MANUAL-PAYOUT-${userId}-${Date.now()}`;
    await this.holdFunds(
      userId,
      userRole,
      netAmount,
      wallet.branchId ?? undefined,
      payoutReference,
    );
    const request = this.payoutRequestRepository.create({
      userId,
      userRole: userRole as unknown as PayoutUserRole,
      walletId: wallet.id,
      branchId: wallet.branchId,
      amount: availableBalance,
      fees,
      netAmount,
      transactionReference: payoutReference,
      phoneNumber: '', // renseigné au moment de l'exécution par le Super Admin
      status: PayoutStatus.PENDING,
    });
    try {
      await this.payoutRequestRepository.save(request);
    } catch (error) {
      await this.releaseHeldFunds(
        userId,
        userRole,
        netAmount,
        wallet.branchId ?? undefined,
        payoutReference,
      );
      throw error;
    }

    this.logger.log(
      `[Payout Request] Demande de payout enregistrée pour ${userRole} ${userId}: ${availableBalance.toLocaleString()} FCFA`,
    );

    return {
      success: true,
      amount: availableBalance,
      message:
        "Demande de payout enregistrée. En attente d'approbation Super Admin.",
    };
  }

  @Cron(CronExpression.EVERY_HOUR)
  async reconcileStalePayoutRequests(): Promise<void> {
    const threshold = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const stale = await this.payoutRequestRepository
      .createQueryBuilder('p')
      .where('p.status IN (:...statuses)', {
        statuses: [PayoutStatus.PENDING, PayoutStatus.APPROVED],
      })
      .andWhere('p."createdAt" < :threshold', { threshold })
      .getMany();

    for (const payout of stale) {
      try {
        await this.releaseHeldFunds(
          payout.userId,
          payout.userRole as unknown as UserRole,
          payout.netAmount,
          payout.branchId ?? undefined,
          payout.transactionReference ?? undefined,
        );
        await this.payoutRequestRepository.update(payout.id, {
          status: PayoutStatus.FAILED,
          failureReason: 'Demande expirée après 7 jours sans exécution',
          completedAt: new Date(),
        });
      } catch (error) {
        this.logger.error(
          `[Payout Reconciliation] Fonds non libérés pour ${payout.id}: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }

  // ========================================================================
  // 🔎 Vue super admin : tous les portefeuilles d'un utilisateur (tous rôles)
  // ========================================================================
  async getAllWalletsOfUser(
    userId: string,
  ): Promise<{ wallets: Wallet[]; totalBalance: number }> {
    const wallets = await this.walletRepository.find({ where: { userId } });
    const totalBalance = wallets.reduce((sum, w) => sum + Number(w.balance), 0);
    return { wallets, totalBalance };
  }

  // ========================================================================
  // 🏷️ Wallets d'une marque (toutes les agences)
  // ========================================================================
  async getBrandWallets(
    brandId: string,
    userId: string,
  ): Promise<{ wallets: Wallet[]; totalBalance: number }> {
    const businesses = await this.businessRepository.find({
      where: { brandId },
      select: { id: true },
    });
    const businessIds = businesses.map((b) => b.id);

    if (businessIds.length === 0) {
      return { wallets: [], totalBalance: 0 };
    }

    const wallets = await this.walletRepository.find({
      where: businessIds.map((bid) => ({
        userId,
        branchId: bid,
      })),
    });

    const totalBalance = wallets.reduce((sum, w) => sum + Number(w.balance), 0);

    return { wallets, totalBalance };
  }
}
