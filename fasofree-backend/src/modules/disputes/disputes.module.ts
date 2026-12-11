/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationsModule } from '../notifications/notifications.module';
import { WalletModule } from '../wallets/wallet.module';
import { UsersModule } from '../users/users.module';
import { BusinessesModule } from '../businesses/businesses.module';
import { Order } from '../orders/entities/order.entity';
import { MerchantPayout } from '../payments/entities/merchant-payout.entity';
import { Transaction } from '../payments/entities/transaction.entity';
import { User } from '../users/entities/user.entity';
import { Business } from '../businesses/entities/business.entity';
import { DisputeListener } from './dispute.listener';
import { DisputesController } from './disputes.controller';
import { DisputesService } from './disputes.service';
import { DisputesGateway } from './disputes.gateway';
import { Dispute } from './entities/dispute.entity';
import { DisputeMessage } from './entities/dispute-message.entity';
import { DispatchModule } from '../dispatch/dispatch.module';
import { VerifiedGuard } from '../auth/guards/verified.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Dispute,
      DisputeMessage,
      Order,
      MerchantPayout,
      Transaction,
      User,
      Business,
    ]),
    NotificationsModule,
    WalletModule,
    UsersModule,
    BusinessesModule,
    forwardRef(() => DispatchModule),
  ],
  controllers: [DisputesController],
  providers: [DisputesService, DisputeListener, DisputesGateway, VerifiedGuard],
  exports: [DisputesService],
})
export class DisputesModule {}
