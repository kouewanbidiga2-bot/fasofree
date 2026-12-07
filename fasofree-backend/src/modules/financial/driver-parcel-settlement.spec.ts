import { DriverFinancialService } from './driver-financial.service';
import { Order, OrderStatus, OrderType } from '../orders/entities/order.entity';
import { WalletTransaction } from '../wallets/entities/wallet-transaction.entity';

function fixture(existingCredit = false) {
  const order = {
    id: 'parcel-id',
    driverId: 'driver',
    status: OrderStatus.COMPLETED,
    orderType: OrderType.P2P_DELIVERY,
    driverSettlementPendingAt: new Date(),
    deliveryFee: 1500,
  };
  const wallet = { id: 'wallet', balance: 200, availableBalance: 150 };
  const ledger: unknown[] = [];
  const builder = {
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    setLock: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    getOne: jest.fn(async () => ({ ...order })),
    getRawOne: jest.fn().mockResolvedValue({ total: '460' }),
    getRawMany: jest.fn(async () =>
      order.driverSettlementPendingAt ? [{ id: order.id }] : [],
    ),
  };
  const manager = {
    createQueryBuilder: () => builder,
    findOneOrFail: jest.fn(),
    findOne: jest.fn(async () => ({ ...wallet })),
    findOneBy: jest
      .fn()
      .mockResolvedValue(existingCredit ? { id: 'legacy' } : null),
    save: jest.fn(async (data) => Object.assign(wallet, data)),
    insert: jest.fn(async (_, entry) => {
      ledger.push(entry);
    }),
    update: jest.fn(async (_, __, values) => {
      Object.assign(order, values);
    }),
  };
  const repository = {
    createQueryBuilder: () => builder,
    manager: {
      transaction: async (work) => {
        const before = { ...wallet };
        const length = ledger.length;
        try {
          await work(manager);
        } catch (error) {
          Object.assign(wallet, before);
          ledger.length = length;
          throw error;
        }
      },
    },
  };
  const receipts = { createDriverOrderReceipt: jest.fn() };
  const service = new DriverFinancialService(
    {} as never,
    receipts as never,
    repository as never,
  );
  return { service, receipts, manager, order, wallet, ledger };
}

describe('Reprise du gain colis', () => {
  it('rattrape une course confirmée et applique une commission de 10 %, puis ignore le rejeu', async () => {
    const { service, order, wallet, manager, receipts } = fixture();
    await service.resumeParcelSettlements();
    await service.handleOrderDelivered(order as Order);
    expect(wallet).toMatchObject({ balance: 1550, availableBalance: 1500 });
    expect(manager.insert.mock.calls).toEqual([
      [
        WalletTransaction,
        expect.objectContaining({ amount: 1500, reason: 'DELIVERY_FEE' }),
      ],
      [
        WalletTransaction,
        expect.objectContaining({ amount: 150, reason: 'COMMISSION' }),
      ],
    ]);
    expect(order.driverSettlementPendingAt).toBeNull();
    expect(receipts.createDriverOrderReceipt).toHaveBeenCalledTimes(1);
  });

  it('reprend après un échec du reçu sans ajouter de second gain', async () => {
    const { service, order, wallet, receipts, ledger } = fixture();
    receipts.createDriverOrderReceipt.mockRejectedValueOnce(
      new Error('incident simulé'),
    );
    await service.resumeParcelSettlements();
    expect(wallet.balance).toBe(200);
    expect(order.driverSettlementPendingAt).not.toBeNull();
    expect(ledger).toHaveLength(0);
    await service.resumeParcelSettlements();
    expect(wallet.balance).toBe(1550);
    expect(ledger).toHaveLength(2);
    expect(order.driverSettlementPendingAt).toBeNull();
  });

  it('ne recrédite pas un colis traité par une ancienne version', async () => {
    const { service, order, wallet, manager } = fixture(true);
    await service.resumeParcelSettlements();
    expect(manager.insert).not.toHaveBeenCalled();
    expect(wallet.balance).toBe(200);
    expect(order.driverSettlementPendingAt).toBeNull();
  });
});
