/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { PaymentsService } from './payments.service';
import { PayoutsService } from './payouts.service';
import { WebhooksService } from './webhooks.service';
import { PaymentsController } from './payments.controller';
import { SasPayService } from './providers/saspay.service';
import { GeniusPayService } from './providers/geniuspay.service';

import { MerchantPayout } from './entities/merchant-payout.entity';
import { Transaction } from './entities/transaction.entity';
import { TopupRequest } from './entities/topup-request.entity';
import { FinancialLedger } from './entities/financial-ledger.entity';
import { Order } from '../orders/entities/order.entity';
import { Business } from '../businesses/entities/business.entity';
import { OrdersModule } from '../orders/orders.module';
import { WalletModule } from '../wallets/wallet.module';
import { RedisModule } from '../../core/redis/redis.module';

@Module({
  imports: [
    RedisModule,
    forwardRef(() => OrdersModule),
    // Crédit des recharges : WalletService.creditWallet (idempotent par référence).
    WalletModule,
    TypeOrmModule.forFeature([
      MerchantPayout,
      Transaction,
      TopupRequest,
      FinancialLedger,
      Order,
      Business,
    ]),
  ],
  controllers: [PaymentsController],
  providers: [
    PaymentsService,
    PayoutsService,
    WebhooksService,
    SasPayService,
    GeniusPayService,
  ],
  exports: [
    PaymentsService,
    PayoutsService,
    WebhooksService,
    SasPayService,
    GeniusPayService,
    TypeOrmModule,
  ],
})
export class PaymentsModule {}
