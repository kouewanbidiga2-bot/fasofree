import { ConflictException } from '@nestjs/common';
import { PayoutRequest, PayoutStatus } from '../financial/entities/payout-request.entity';
import { PayoutProviderEnum } from './dto/request-withdrawal.dto';
import { UserRole } from './entities/wallet.entity';
import { TransactionStatus } from './entities/wallet-transaction.entity';
import { PayoutsService } from './payouts.service';
import { WalletService } from './wallet.service';

describe('Réservations de retrait', () => {
  it('autorise le versement sur la destination enregistrée et isole un versement automatique', async () => {
    const findOneBy = jest.fn().mockResolvedValue({
      id: 'payout', status: PayoutStatus.PENDING, phoneNumber: '+22670000000',
      provider: PayoutProviderEnum.ORANGE_MONEY,
    });
    const service = new PayoutsService({} as never, {} as never, {} as never,
      { findOneBy } as never, {} as never, {} as never);
    const approve = jest.spyOn(service, 'approveManualPayout').mockResolvedValue(null);
    await service.approveRequestedPayout('payout');
    expect(approve).toHaveBeenCalledWith('payout', '+22670000000', PayoutProviderEnum.ORANGE_MONEY);
    findOneBy.mockResolvedValue({ status: PayoutStatus.PENDING, failureReason: 'Versement automatique à rapprocher.' });
    await expect(service.approveRequestedPayout('payout')).rejects.toThrow(ConflictException);
    await expect(service.ensureManualPayout('payout')).rejects.toThrow(ConflictException);
    expect(approve).toHaveBeenCalledTimes(1);
  });
  it.each([UserRole.DRIVER, UserRole.COURIER])('ne prélève pas de frais de retrait au livreur %s', async role => {
    const service = new PayoutsService({} as never, {} as never, {
      get: async () => ({ isPayoutFeeActive: true, payoutFeePercentage: 10 }),
    } as never, {} as never, {} as never, {} as never);
    await expect(service.calculatePayoutFee(5000, role)).resolves.toMatchObject({
      fee: 0, feePercentage: 0, netAmount: 5000,
    });
  });
  it('réserve le brut et annule la seconde réservation si une demande est déjà ouverte', async () => {
    const wallet = { id: 'wallet', availableBalance: 4000, heldBalance: 0 };
    let active: PayoutRequest | undefined;
    let queue = Promise.resolve();
    const manager = {
      existsBy: jest.fn(async () => Boolean(active)),
      create: jest.fn((_, row) => row),
      save: jest.fn(async row => (active = { id: 'payout', ...row })),
    };
    const holdFunds = jest.fn(async (_, __, amount) => {
      wallet.availableBalance -= amount;
      wallet.heldBalance += amount;
      return wallet;
    });
    const repository = { manager: { transaction: work => {
      const result = queue.then(async () => {
        const before = { ...wallet };
        try { return await work(manager); } catch (error) {
          Object.assign(wallet, before);
          throw error;
        }
      });
      queue = result.then(() => undefined, () => undefined);
      return result;
    } } };
    const service = new PayoutsService({} as never, { holdFunds } as never,
      { get: async () => ({}) } as never, repository as never,
      { create: jest.fn() } as never, { get: () => 'true' } as never);
    jest.spyOn(service, 'calculatePayoutFee').mockResolvedValue({
      fee: 100, netAmount: 1400, minWithdrawalAmountXof: 1000,
      feePercentage: 7, freeThreshold: 0, isExempt: false,
    });
    const submit = () => service.requestWithdrawal('courier', UserRole.DRIVER, {
      amountFcfa: 1500, provider: PayoutProviderEnum.ORANGE_MONEY, phoneNumber: '+22670000000',
    });
    const results = await Promise.allSettled([submit(), submit()]);
    expect(results[0].status).toBe('fulfilled');
    expect(results[1]).toEqual({ status: 'rejected', reason: expect.any(ConflictException) });
    expect(active).toMatchObject({ reservedAmount: 1500, netAmount: 1400, status: PayoutStatus.PENDING });
    expect(wallet).toMatchObject({ heldBalance: 1500, availableBalance: 2500 });
  });

  it.each([true, false])('règle exactement la réservation liée au retrait (payé=%s)', async paid => {
    const wallet = { id: 'wallet', balance: 4000, availableBalance: 500, heldBalance: 3500 };
    const hold = { amount: 1500, status: TransactionStatus.PENDING, balanceAfter: 4000 };
    const manager = { findOne: jest.fn().mockResolvedValue(wallet),
      findOneBy: jest.fn().mockResolvedValue(hold), save: jest.fn() };
    const payout = { walletId: 'wallet', userId: 'courier', transactionReference: 'ref',
      reservedAmount: 1500, netAmount: 1400 } as PayoutRequest;
    await WalletService.prototype.settleWithdrawalReservation(manager as never, payout, paid);
    expect(manager.findOneBy.mock.calls[0][1]).toMatchObject({ reference: 'ref', status: TransactionStatus.PENDING });
    expect(wallet).toMatchObject({ heldBalance: 2000, balance: paid ? 2500 : 4000, availableBalance: paid ? 500 : 2000 });
    expect(hold.status).toBe(paid ? TransactionStatus.COMPLETED : TransactionStatus.FAILED);
  });
});
