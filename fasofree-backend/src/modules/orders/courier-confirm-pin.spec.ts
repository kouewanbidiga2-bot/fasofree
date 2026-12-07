import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { OrderStatus, OrderType } from './entities/order.entity';

function harness() {
  const order = {
    id: 'parcel', driverId: 'assigned', orderType: OrderType.P2P_DELIVERY,
    status: OrderStatus.DELIVERED_PENDING_CONFIRMATION, deliveryPinCode: '123456',
  };
  const builder = {
    setLock: jest.fn().mockReturnThis(), addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(), getOne: jest.fn().mockResolvedValue(order),
  };
  const runner = {
    manager: { createQueryBuilder: () => builder, save: jest.fn().mockResolvedValue(order) },
    connect: jest.fn(), startTransaction: jest.fn(), isTransactionActive: true,
    rollbackTransaction: jest.fn(), release: jest.fn(), commitTransaction: jest.fn(),
  };
  const context = {
    dataSource: { createQueryRunner: () => runner },
    stampDeliveredAt: jest.fn(), dispatchGateway: { broadcastOrderStatusChanged: jest.fn() },
    emitOrderSettlementEvents: jest.fn(), notifyChatClosedIfTerminal: jest.fn(),
    sendStatusNotifications: jest.fn(), issueLateDeliveryPenalties: jest.fn(),
    logger: { log: jest.fn() }, payoutsService: { processAutomaticPayout: jest.fn().mockResolvedValue(undefined) },
    analyticsService: { invalidateMerchantCache: jest.fn() },
  };
  const confirm = (courier: string, pin = '123456') =>
    OrdersService.prototype.clientValidateWithPin.call(context, 'parcel', null, pin, courier);
  return { confirm, context, runner, order };
}

describe('Code de remise saisi par le livreur', () => {
  it('refuse un autre livreur même si le code est correct', async () => {
    const { confirm, runner } = harness();
    await expect(confirm('other')).rejects.toThrow(ForbiddenException);
    expect(runner.manager.save).not.toHaveBeenCalled();
  });

  it('refuse un code erroné sans clôturer la course', async () => {
    const { confirm, runner } = harness();
    await expect(confirm('assigned', '654321')).rejects.toThrow(BadRequestException);
    expect(runner.manager.save).not.toHaveBeenCalled();
  });

  it('clôture une seule fois et déclenche une seule fois le traitement du gain', async () => {
    const { confirm, context, order } = harness();
    await confirm('assigned');
    expect(order.status).toBe(OrderStatus.COMPLETED);
    await expect(confirm('assigned')).rejects.toThrow(BadRequestException);
    expect(context.emitOrderSettlementEvents).toHaveBeenCalledTimes(1);
    expect(context.payoutsService.processAutomaticPayout).not.toHaveBeenCalled();
  });

  it('attend la confirmation avant de demander le crédit du gain colis', () => {
    const emit = jest.fn();
    const { order } = harness();
    const settlement = OrdersService.prototype['emitOrderSettlementEvents'];
    settlement.call({ events: { emit } }, order, OrderStatus.IN_DELIVERY);
    expect(emit).not.toHaveBeenCalled();
    order.status = OrderStatus.COMPLETED;
    settlement.call({ events: { emit } }, order, OrderStatus.DELIVERED_PENDING_CONFIRMATION);
    expect(emit).toHaveBeenNthCalledWith(1, 'order.delivered', order);
  });
});
