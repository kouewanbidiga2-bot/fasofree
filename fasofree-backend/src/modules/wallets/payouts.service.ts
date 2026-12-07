/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Injectable, BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { SasPayPayoutProvider } from './providers/saspay-payout.provider';
import { RequestWithdrawalDto, PayoutProviderEnum } from './dto/request-withdrawal.dto';
import { randomUUID } from 'node:crypto';
import { WalletService } from './wallet.service';
import { UserRole } from './entities/wallet.entity';
import { TransactionReason } from './entities/wallet-transaction.entity';
import { SettingsService } from '../settings/settings.service';
import { PayoutRequest, PayoutStatus, UserRole as PayoutUserRole } from '../financial/entities/payout-request.entity';
import { NotificationStoreService } from '../notifications/notification-store.service';
import { NotificationType } from '../notifications/entities/notification.entity';
import { ConfigService } from '@nestjs/config';
import { User } from '../users/entities/user.entity';

const AUTOMATIC_TRANSFER = 'Versement automatique à rapprocher.';

@Injectable()
export class PayoutsService {
  private readonly logger = new Logger(PayoutsService.name);

  constructor(
    private readonly sasPayPayoutProvider: SasPayPayoutProvider,
    private readonly walletService: WalletService,
    private readonly settingsService: SettingsService,
    @InjectRepository(PayoutRequest)
    private readonly payoutRequestRepository: Repository<PayoutRequest>,
    private readonly notificationStore: NotificationStoreService,
    private readonly configService: ConfigService,
  ) {}

  async listPendingManualPayouts() {
    const rows = await this.payoutRequestRepository.find({
      where: [{ status: PayoutStatus.PENDING }, { status: PayoutStatus.APPROVED }],
      order: { createdAt: 'ASC' },
    });
    const users = rows.length ? await this.payoutRequestRepository.manager.find(User, {
      where: { id: In([...new Set(rows.map(row => row.userId))]) },
      select: { id: true, fullName: true },
    }) : [];
    const names = new Map(users.map(user => [user.id, user.fullName]));
    return rows.map(row => ({
      ...row, beneficiaryName: names.get(row.userId) ?? null,
      automaticTransfer: row.failureReason === AUTOMATIC_TRANSFER || Boolean(row.providerReference && !row.manualTransferReference),
    }));
  }

  async approveRequestedPayout(id: string) {
    const payout = await this.payoutRequestRepository.findOneBy({ id });
    if (!payout || payout.status !== PayoutStatus.PENDING || payout.providerReference || payout.manualTransferReference ||
        payout.failureReason === AUTOMATIC_TRANSFER) {
      throw new ConflictException('Ce retrait ne peut plus être autorisé manuellement.');
    }
    return this.approveManualPayout(id, payout.phoneNumber, payout.provider ?? undefined);
  }

  async approveManualPayout(
    payoutRequestId: string,
    phoneNumber: string,
    provider?: string,
  ): Promise<PayoutRequest | null> {
    if (!phoneNumber?.trim()) {
      throw new BadRequestException('Le numéro Mobile Money est obligatoire');
    }
    const normalizedPhone = phoneNumber?.replace(/[\s-]/g, '');
    if (!/^(?:\+226|226)?[567]\d{7}$/.test(normalizedPhone || '')) {
      throw new BadRequestException('Numéro Mobile Money burkinabè invalide');
    }
    if (provider && !Object.values(PayoutProviderEnum).includes(provider as PayoutProviderEnum)) {
      throw new BadRequestException('Opérateur Mobile Money invalide');
    }
    const result = await this.payoutRequestRepository
      .createQueryBuilder()
      .update(PayoutRequest)
      .set({
        status: PayoutStatus.APPROVED,
        phoneNumber: normalizedPhone,
        provider: provider?.trim().toUpperCase() || null,
      })
      .where('id = :id', { id: payoutRequestId })
      .andWhere('status = :status', { status: PayoutStatus.PENDING })
      .andWhere('"providerReference" IS NULL AND "manualTransferReference" IS NULL')
      .andWhere('("failureReason" IS NULL OR "failureReason" <> :automatic)', { automatic: AUTOMATIC_TRANSFER })
      .execute();
    const payout = await this.payoutRequestRepository.findOne({ where: { id: payoutRequestId } });
    if (result.affected && payout) {
      await this.notifyPayoutStep(payout.userId, 'Retrait approuvé',
        `Votre retrait de ${payout.netAmount} FCFA a été approuvé et sera payé manuellement.`, payout.id);
    }
    return payout;
  }

  async calculatePayoutFee(amountFcfa: number, role?: string): Promise<{
    fee: number;
    netAmount: number;
    feePercentage: number;
    freeThreshold: number;
    isExempt: boolean;
    minWithdrawalAmountXof: number;
  }> {
    const settings = await this.settingsService.get();
    const minWithdrawal = settings.minWithdrawalAmountXof ?? 1000;
    if (role?.toUpperCase() === UserRole.DRIVER || role?.toUpperCase() === UserRole.COURIER) {
      return {
        fee: 0, netAmount: amountFcfa, feePercentage: 0, freeThreshold: 0,
        isExempt: true, minWithdrawalAmountXof: minWithdrawal,
      };
    }
    const isActive = settings.isPayoutFeeActive;
    const percentage = Number(settings.payoutFeePercentage) || 0;
    const threshold = settings.payoutFreeThreshold || 0;

    if (!isActive || percentage <= 0 || amountFcfa <= threshold) {
      return {
        fee: 0,
        netAmount: amountFcfa,
        feePercentage: percentage,
        freeThreshold: threshold,
        isExempt: true,
        minWithdrawalAmountXof: minWithdrawal,
      };
    }

    const fee = Math.round((amountFcfa * percentage) / 100);
    return {
      fee,
      netAmount: amountFcfa - fee,
      feePercentage: percentage,
      freeThreshold: threshold,
      isExempt: false,
      minWithdrawalAmountXof: minWithdrawal,
    };
  }

  // ─── FIND PAYOUT BY MULTIPLE FIELDS ──────────────────────────────────────

  /**
   * Recherche un PayoutRequest par id, transactionReference ou providerReference.
   * Le webhook SasPay peut renvoyer n'importe lequel de ces identifiants.
   */
  async findPayoutByIdentifier(identifier: string): Promise<PayoutRequest | null> {
    // 1. Essayer par ID interne
    const byId = await this.payoutRequestRepository.findOne({ where: { id: identifier } });
    if (byId) return byId;

    // 2. Essayer par transactionReference (notre ref PAYOUT_...)
    const byTxRef = await this.payoutRequestRepository.findOne({
      where: { transactionReference: identifier },
    });
    if (byTxRef) return byTxRef;

    // 3. Essayer par providerReference (ref SasPay)
    const byProviderRef = await this.payoutRequestRepository.findOne({
      where: { providerReference: identifier },
    });
    return byProviderRef;
  }

  // ─── REQUEST WITHDRAWAL ──────────────────────────────────────────────────

  async requestWithdrawal(
    userId: string,
    role: UserRole,
    dto: RequestWithdrawalDto,
    branchId?: string,
  ) {
    const settings = await this.settingsService.get();
    const minWithdrawal = settings.minWithdrawalAmountXof ?? 1000;
    if (dto.amountFcfa < minWithdrawal) {
      throw new BadRequestException(
        `Le montant minimum de retrait est de ${minWithdrawal.toLocaleString('fr-FR')} FCFA.`,
      );
    }

    const payoutReference = `PAYOUT_${randomUUID()}`;
    const feeInfo = await this.calculatePayoutFee(dto.amountFcfa, role);
    const manualOnly = this.configService.get<string>('PAYOUTS_MANUAL_ONLY', 'true') === 'true';
    if (!Number.isSafeInteger(dto.amountFcfa) || feeInfo.netAmount <= 0) {
      throw new BadRequestException('Montant de retrait invalide.');
    }

    this.logger.log(
      `[Payout Request] User: ${userId} | Montant: ${dto.amountFcfa} FCFA | Frais: ${feeInfo.fee} FCFA | Net: ${feeInfo.netAmount} FCFA | Ref: ${payoutReference}${branchId ? ` | Agence: ${branchId}` : ''}`,
    );

    const { wallet, payoutRequest } = await this.payoutRequestRepository.manager.transaction(async (manager) => {
      const wallet = await this.walletService.holdFunds(userId, role, dto.amountFcfa, branchId, payoutReference, manager);
      const active = await manager.existsBy(PayoutRequest, {
        userId,
        userRole: role as unknown as PayoutUserRole,
        branchId: branchId ?? IsNull(),
        status: In([PayoutStatus.PENDING, PayoutStatus.APPROVED]),
      });
      if (active) throw new ConflictException('Un retrait est déjà en cours pour ce portefeuille.');
      const payoutRequest = await manager.save(manager.create(PayoutRequest, {
        userId,
        userRole: role as unknown as PayoutUserRole,
        walletId: wallet.id,
        branchId: branchId ?? null,
        amount: dto.amountFcfa,
        fees: feeInfo.fee,
        netAmount: feeInfo.netAmount,
        reservedAmount: dto.amountFcfa,
        phoneNumber: dto.phoneNumber,
        provider: dto.provider,
        status: PayoutStatus.PENDING,
        failureReason: manualOnly ? null : AUTOMATIC_TRANSFER,
        transactionReference: payoutReference,
      }));
      return { wallet, payoutRequest };
    });

    // 3. Notification : retrait demandé
    await this.notifyPayoutStep(userId, 'Retrait demandé',
      `Votre demande de retrait de ${dto.amountFcfa} FCFA via ${dto.provider} est en cours de traitement.`,
      payoutRequest.id,
    );

    if (manualOnly) {
      await this.notifyPayoutStep(userId, 'Retrait en attente de paiement',
        `Votre retrait de ${dto.amountFcfa} FCFA est en attente de validation par le SuperAdmin.`,
        payoutRequest.id);
      return {
        status: PayoutStatus.PENDING,
        manual: true,
        message: 'Demande enregistrée. Le SuperAdmin effectuera le transfert manuellement.',
        payoutRequestId: payoutRequest.id,
        reference: payoutReference,
        amountRequestedFcfa: dto.amountFcfa,
        feeFcfa: feeInfo.fee,
        netAmountFcfa: feeInfo.netAmount,
        newAvailableBalanceFcfa: wallet.availableBalance,
        newHeldBalanceFcfa: wallet.heldBalance,
      };
    }

    // 4. Appeler SasPay (seul provider de payout actif)
    try {
      const transferResult = await this.sasPayPayoutProvider.sendTransfer(
        payoutReference,
        feeInfo.netAmount,
        dto.phoneNumber,
        dto.provider,
      );

      if (transferResult.success) {
        await this.payoutRequestRepository.update(payoutRequest.id, {
          providerReference: transferResult.providerReference ?? null,
        });

        // Notification : retrait en traitement
        await this.notifyPayoutStep(userId, 'Retrait en traitement',
          `Votre retrait de ${dto.amountFcfa} FCFA est en cours de virement Mobile Money.`,
          payoutRequest.id,
        );

        return {
          status: 'PROCESSING',
          message: 'Votre retrait est en cours de traitement. Vous recevrez une notification une fois le virement effectué.',
          payoutRequestId: payoutRequest.id,
          reference: payoutReference,
          amountRequestedFcfa: dto.amountFcfa,
          feeFcfa: feeInfo.fee,
          netAmountFcfa: feeInfo.netAmount,
          newAvailableBalanceFcfa: wallet.availableBalance,
          newHeldBalanceFcfa: wallet.heldBalance,
          phoneNumber: dto.phoneNumber,
          provider: dto.provider,
          branchId: branchId ?? null,
          feeBreakdown: {
            feePercentage: feeInfo.feePercentage,
            freeThreshold: feeInfo.freeThreshold,
            isExempt: feeInfo.isExempt,
          },
        };
      } else {
        return {
          status: 'PROCESSING',
          payoutRequestId: payoutRequest.id,
          reference: payoutReference,
          message: 'Le versement doit être vérifié. Le montant reste réservé en attendant.',
        };
      }
    } catch {
      this.logger.warn(`[Payout] Versement à rapprocher : ${payoutRequest.id}`);
      return {
        status: 'PROCESSING',
        payoutRequestId: payoutRequest.id,
        reference: payoutReference,
        message: 'Le versement doit être vérifié. Le montant reste réservé en attendant.',
      };
    }
  }

  // ─── HANDLE FAILURE ──────────────────────────────────────────────────────

  async handlePayoutFailure(
    payoutRequestId: string,
    userId: string,
    role: UserRole,
    netAmount: number,
    branchId: string | undefined,
    reason: string,
  ): Promise<void> {
    this.logger.warn(
      `[Payout Failure] Ref ${payoutRequestId}: ${reason}. Libération de ${netAmount} XOF.`,
    );

    const payoutRequest = await this.payoutRequestRepository.findOne({ where: { id: payoutRequestId } });
    let released = true;
    try {
      await this.walletService.releaseHeldFunds(
        userId,
        role,
        netAmount,
        branchId,
        payoutRequest?.transactionReference ?? undefined,
      );
    } catch (releaseError) {
      released = false;
      this.logger.error(
        `[PAYOUT CRITIQUE] Échec de libération pour ${userId}: ${releaseError instanceof Error ? releaseError.message : 'Erreur inconnue'}. Montant bloqué: ${netAmount} XOF`,
      );
    }

    if (!released) {
      throw new BadRequestException('Impossible de libérer les fonds du retrait');
    }

    await this.payoutRequestRepository.update(payoutRequestId, {
      status: PayoutStatus.FAILED,
      failureReason: reason,
      completedAt: new Date(),
    });

    // Notification : retrait échoué + fonds libérés
    await this.notifyPayoutStep(userId, 'Retrait échoué',
      `Votre retrait de ${netAmount} FCFA a échoué: ${reason}. Les fonds ont été recrédités sur votre solde.`,
      payoutRequestId,
    );
  }

  // ─── CONFIRM PAYOUT (webhook cashout.completed) ──────────────────────────

  /**
   * Confirme un retrait réussi.
   * FIX #3 : UPDATE conditionnel pour éviter le double débit en cas de webhook concurrent.
   */
  async confirmPayout(payoutRequestId: string, providerReference?: string, manual = false): Promise<PayoutRequest | null> {
    if (manual && !providerReference?.trim()) {
      throw new BadRequestException('La référence du versement opérateur est obligatoire.');
    }
    const manualReference = manual ? providerReference!.trim().toUpperCase() : null;
    if (manual) await this.ensureManualPayout(payoutRequestId);
    const reserved = await this.settleReservedPayout(
      payoutRequestId, PayoutStatus.EXECUTED, undefined, providerReference, manualReference,
    );
    if (reserved) return reserved;
    // FIX #3 : UPDATE atomique conditionnel — seule la première exécution passe
    const result = await this.payoutRequestRepository
      .createQueryBuilder()
      .update(PayoutRequest)
      .set({
        status: PayoutStatus.EXECUTED,
        completedAt: () => 'CURRENT_TIMESTAMP',
        ...(providerReference ? { providerReference } : {}),
        ...(manualReference ? { manualTransferReference: manualReference } : {}),
      })
      .where('id = :id', { id: payoutRequestId })
      .andWhere('status = :status', { status: PayoutStatus.APPROVED })
      .andWhere('("manualTransferReference" IS NULL OR "manualTransferReference" = :manualReference)', { manualReference })
      .execute()
      .catch((error) => {
        if (error?.driverError?.constraint === 'uq_payout_manual_transfer_reference') {
          throw new ConflictException('Cette référence de versement est déjà rattachée à un retrait.');
        }
        throw error;
      });

    if (!result.affected || result.affected === 0) {
      this.logger.warn(
        `[Payout Confirm] Ignoré (déjà traité ou introuvable): ${payoutRequestId}`,
      );
      const existing = await this.payoutRequestRepository.findOne({ where: { id: payoutRequestId } });
      if (manual && existing?.manualTransferReference && existing.manualTransferReference !== manualReference) {
        throw new ConflictException('Une autre référence est déjà enregistrée pour ce retrait.');
      }
      return existing;
    }

    // Recharger le PayoutRequest mis à jour
    const payoutRequest = await this.payoutRequestRepository.findOne({
      where: { id: payoutRequestId },
    });
    if (!payoutRequest) return null;

    // Confirmer le débit (held → balance)
    try {
      await this.walletService.confirmHold(
      payoutRequest.userId,
      payoutRequest.userRole as unknown as UserRole,
      payoutRequest.netAmount,
      TransactionReason.WITHDRAWAL,
      payoutRequest.transactionReference ?? undefined,
      `Retrait confirmé vers ${payoutRequest.provider}`,
      payoutRequest.branchId ?? undefined,
      );
    } catch (error) {
      await this.payoutRequestRepository.update(payoutRequest.id, {
        status: PayoutStatus.APPROVED,
        completedAt: null,
        failureReason: `Confirmation wallet échouée: ${error instanceof Error ? error.message : 'erreur inconnue'}`,
      });
      throw error;
    }

    this.logger.log(
      `[Payout Confirm] ${payoutRequest.netAmount} XOF confirmés pour ${payoutRequest.userId}. Ref: ${payoutRequest.transactionReference}`,
    );

    // Notification : retrait réussi
    await this.notifyPayoutStep(
      payoutRequest.userId,
      'Retrait réussi',
      `Votre retrait de ${payoutRequest.netAmount} FCFA a été crédité sur votre compte ${payoutRequest.provider}.`,
      payoutRequest.id,
    );

    return payoutRequest;
  }

  /**
   * Confirmation d'un virement automatique (webhook Jeko TRANSACTION_COMPLETED).
   * Le virement a été envoyé directement : la demande est encore PENDING, or
   * `confirmPayout` n'accepte que APPROVED. On la fait passer en APPROVED
   * (uniquement si elle est PENDING), puis on confirme le débit.
   */
  async confirmProviderPayout(payoutRequestId: string, providerReference?: string): Promise<PayoutRequest | null> {
    await this.payoutRequestRepository.update(
      { id: payoutRequestId, status: PayoutStatus.PENDING },
      { status: PayoutStatus.APPROVED },
    );
    return this.confirmPayout(payoutRequestId, providerReference);
  }

  // ─── FAIL PAYOUT (webhook cashout.failed) ────────────────────────────────

  async ensureManualPayout(id: string): Promise<void> {
    const payout = await this.payoutRequestRepository.findOneBy({ id });
    if (payout && (payout.failureReason === AUTOMATIC_TRANSFER || (payout.providerReference && !payout.manualTransferReference))) {
      throw new ConflictException('Un versement automatique est à rapprocher avec le prestataire.');
    }
  }

  private async settleReservedPayout(
    id: string, finalStatus: PayoutStatus, reason?: string,
    providerReference?: string, manualReference: string | null = null,
  ): Promise<PayoutRequest | null> {
    const paid = finalStatus === PayoutStatus.EXECUTED;
    const repository = this.payoutRequestRepository;
    let result: { payout: PayoutRequest; changed: boolean } | null;
    try {
      if (manualReference) {
        // Conserver la preuve opérateur même si le rapprochement du portefeuille échoue.
        await repository.createQueryBuilder().update(PayoutRequest)
          .set({ providerReference, manualTransferReference: manualReference })
          .where('id = :id AND status = :status AND "reservedAmount" IS NOT NULL', { id, status: PayoutStatus.APPROVED })
          .andWhere('("manualTransferReference" IS NULL OR "manualTransferReference" = :manualReference)', { manualReference })
          .execute();
      }
      result = await repository.manager.transaction(async (manager) => {
        const payout = await manager.findOne(PayoutRequest, {
          where: { id }, lock: { mode: 'pessimistic_write' },
        });
        if (!payout || payout.reservedAmount == null) return null;
        if (manualReference && payout.manualTransferReference && payout.manualTransferReference !== manualReference) {
          throw new ConflictException('Une autre référence est déjà enregistrée pour ce retrait.');
        }
        const allowed = paid
          ? payout.status === PayoutStatus.APPROVED
          : payout.status === PayoutStatus.PENDING || payout.status === PayoutStatus.APPROVED;
        if (!allowed) return { payout, changed: false };
        if (payout.manualTransferReference && payout.manualTransferReference !== manualReference) {
          throw new ConflictException('Ce versement doit être rapproché avec sa référence opérateur.');
        }
        await this.walletService.settleWithdrawalReservation(manager, payout, paid);
        payout.status = finalStatus;
        payout.completedAt = new Date();
        payout.failureReason = reason ?? null;
        if (providerReference) payout.providerReference = providerReference;
        return { payout: await manager.save(payout), changed: true };
      });
    } catch (error) {
      if (error?.driverError?.constraint === 'uq_payout_manual_transfer_reference') {
        throw new ConflictException('Cette référence de versement est déjà rattachée à un retrait.');
      }
      throw error;
    }
    if (result?.changed) {
      const { payout } = result;
      await this.notifyPayoutStep(payout.userId, paid ? 'Retrait réussi' : 'Retrait annulé',
        paid ? `Le versement de ${payout.netAmount} FCFA est confirmé.` : 'Le montant réservé a été libéré.',
        payout.id);
    }
    return result?.payout ?? null;
  }

  async failPayout(
    payoutRequestId: string,
    reason: string,
    finalStatus: PayoutStatus = PayoutStatus.FAILED,
  ): Promise<PayoutRequest | null> {
    const reserved = await this.settleReservedPayout(payoutRequestId, finalStatus, reason);
    if (reserved) return reserved;
    // UPDATE conditionnel
    const result = await this.payoutRequestRepository
      .createQueryBuilder()
      .update(PayoutRequest)
      .set({ status: finalStatus, failureReason: reason, completedAt: () => 'CURRENT_TIMESTAMP' })
      .where('id = :id', { id: payoutRequestId })
      .andWhere('status IN (:...statuses)', { statuses: [PayoutStatus.PENDING, PayoutStatus.APPROVED] })
      .andWhere('"manualTransferReference" IS NULL')
      .execute();

    if (!result.affected || result.affected === 0) {
      this.logger.warn(
        `[Payout Fail] Ignoré (déjà traité ou introuvable): ${payoutRequestId}`,
      );
      return this.payoutRequestRepository.findOne({ where: { id: payoutRequestId } });
    }

    const payoutRequest = await this.payoutRequestRepository.findOne({
      where: { id: payoutRequestId },
    });
    if (!payoutRequest) return null;

    // Libérer les fonds tenus
    try {
      await this.walletService.releaseHeldFunds(
        payoutRequest.userId,
        payoutRequest.userRole as unknown as UserRole,
        payoutRequest.netAmount,
        payoutRequest.branchId ?? undefined,
        payoutRequest.transactionReference ?? undefined,
      );
    } catch (releaseError) {
      this.logger.error(
        `[PAYOUT CRITIQUE] Échec libération pour ${payoutRequest.userId}: ${releaseError instanceof Error ? releaseError.message : 'Erreur inconnue'}`,
      );
      await this.payoutRequestRepository.update(payoutRequestId, {
        status: PayoutStatus.APPROVED,
        failureReason: `Libération des fonds échouée: ${releaseError instanceof Error ? releaseError.message : 'erreur inconnue'}`,
      });
      throw new BadRequestException('Impossible de libérer les fonds du retrait');
    }

    // Notification : retrait échoué + fonds libérés
    await this.notifyPayoutStep(
      payoutRequest.userId,
      'Retrait échoué',
      `Votre retrait de ${payoutRequest.netAmount} FCFA a échoué: ${reason}. Les fonds ont été recrédités sur votre solde.`,
      payoutRequest.id,
    );

    return payoutRequest;
  }

  // ─── NOTIFICATIONS ───────────────────────────────────────────────────────

  private async notifyPayoutStep(
    userId: string,
    title: string,
    body: string,
    payoutRequestId: string,
  ): Promise<void> {
    try {
      await this.notificationStore.create({
        userId,
        type: NotificationType.SYSTEM,
        title,
        body,
        actionUrl: `/wallet/payout/${payoutRequestId}`,
      });
    } catch (err) {
      this.logger.warn(`[Payout Notify] Échec notification pour ${userId}: ${err}`);
    }
  }
}
