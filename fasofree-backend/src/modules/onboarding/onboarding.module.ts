/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { BusinessesModule } from '../businesses/businesses.module';
import { WalletModule } from '../wallets/wallet.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { KycModule } from '../kyc/kyc.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { AgenciesModule } from '../agencies/agencies.module';
import { OnboardingService } from './onboarding.service';
import { OnboardingController } from './onboarding.controller';
import { DriverApplicationNote } from './driver-application-note.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, DriverApplicationNote]),
    BusinessesModule,
    WalletModule,
    NotificationsModule,
    KycModule,
    PromotionsModule,
    AgenciesModule,
  ],
  controllers: [OnboardingController],
  providers: [OnboardingService],
  exports: [OnboardingService],
})
export class OnboardingModule {}
