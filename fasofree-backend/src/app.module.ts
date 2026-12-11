/**
 * Copyright (c) 2026 BIDIGA Imrane - Koliwa. All rights reserved.
 * Proprietary and confidential. Unauthorized copying, modification or use is strictly prohibited.
 */

import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';

import { getDatabaseConfig } from './config/database.config';
import { RedisModule } from './core/redis/redis.module';
import { REDIS_CLIENT } from './core/redis/redis.module';
import { RedisThrottlerStorage } from './core/throttler/redis-throttler.storage';
import { ProxyThrottlerGuard } from './common/guards/proxy-throttler.guard';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { BusinessesModule } from './modules/businesses/businesses.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { ProductsModule } from './modules/products/products.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { DispatchModule } from './modules/dispatch/dispatch.module';
import { AgenciesModule } from './modules/agencies/agencies.module';
import { PenaltiesModule } from './modules/penalties/penalties.module';
import { HealthModule } from './modules/health/health.module'; // 👈 Import
import { FinancialModule } from './modules/financial/financial.module';
import { WalletModule } from './modules/wallets/wallet.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { ChatModule } from './modules/chat/chat.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { TrackingModule } from './modules/tracking/tracking.module';
import { UploadModule } from './modules/upload/upload.module';
import { AppController } from './app.controller';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { DisputesModule } from './modules/disputes/disputes.module';
import { KycModule } from './modules/kyc/kyc.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { PromotionsModule } from './modules/promotions/promotions.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { BrandsModule } from './modules/brands/brands.module';
import { ReceiptsModule } from './modules/receipts/receipts.module';
import { SeedModule } from './modules/seed/seed.module';
import { OtpModule } from './modules/otp/otp.module';
import { InternalChatModule } from './modules/internal-chat/internal-chat.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StoriesModule } from './modules/stories/stories.module';
import { LoyaltyModule } from './modules/loyalty/loyalty.module';
import { AddressesModule } from './modules/addresses/addresses.module';
import { AssistantModule } from './modules/assistant/assistant.module';
import { LegalModule } from './modules/legal/legal.module';
import { CommandModule } from 'nestjs-command'; // 👈 1. Importer ceci
import { ScheduleModule } from '@nestjs/schedule';
import { AuditModule } from './modules/audit/audit.module';
import { AuditInterceptor } from './modules/audit/audit.interceptor';
import { FraudModule } from './modules/fraud/fraud.module';
import { AffiliateModule } from './modules/affiliate/affiliate.module';
import { PushCampaignModule } from './modules/push-campaigns/push-campaign.module';
import { ToursModule } from './modules/tours/tours.module';
import { TasksModule } from './modules/tasks/tasks.module';

@Module({
  imports: [
    // ⚙️ Configuration Globale
    ConfigModule.forRoot({
      isGlobal: true,
      // Load .env.local first for local developer overrides (kept out of VCS), then fallback to .env
      envFilePath: ['.env.local', '.env'],
    }),

    // 🗄️ Base de données relationnelle (PostgreSQL / Neon)
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: getDatabaseConfig,
    }),

    // ⚡ Cache & Pub/Sub (Redis / Upstash)
    RedisModule,
    EventEmitterModule.forRoot(),
    ScheduleModule.forRoot(),

    // 🛡️ Protection Anti-Spam / Rate Limiting (par IP)
    // Stockage Redis si disponible (multi-instances), sinon mémoire.
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule, RedisModule],
      inject: [ConfigService, REDIS_CLIENT],
      useFactory: (config: ConfigService, redis: any) => ({
        throttlers: [
          {
            ttl: Number(config.get<string>('THROTTLE_TTL_MS') || 60000),
            limit: Number(config.get<string>('THROTTLE_LIMIT') || 100),
          },
        ],
        storage: new RedisThrottlerStorage(redis),
      }),
    }),

    // 📦 Modules Métier (Domaines Fonctionnels)
    UsersModule,
    AuthModule,
    BusinessesModule,
    ProductsModule,
    OrdersModule,
    PaymentsModule,
    DispatchModule,
    AgenciesModule, // 🏢 Niveau 2 du dispatch : agences partenaires
    PenaltiesModule, // ⚖️ Pénalités qualité (avertissement / priorité / suspension)
    AnalyticsModule,
    HealthModule, // 👈 Ajout du module Health
    FinancialModule, // 👈 Ajout du module Financial
    WalletModule, // 👈 Ajout du module Wallet
    ReviewsModule, // 👈 Ajout du module Reviews (Notation & Pourboires)
    ChatModule,
    NotificationsModule,
    TrackingModule,
    UploadModule,
    DisputesModule,
    KycModule,
    OnboardingModule,
    PromotionsModule,
    SubscriptionsModule,
    BrandsModule,
    ReceiptsModule,
    // 🧪 Module de seed (comptes de test / endpoints de démo) chargé
    // UNIQUEMENT en développement/test (allow-list) : jamais de seed en
    // production ni dans un environnement inconnu/staging.
    ...(process.env.NODE_ENV === 'development' ||
    process.env.NODE_ENV === 'test'
      ? [SeedModule]
      : []),
    OtpModule,
    InternalChatModule,
    DashboardModule,
    SettingsModule,
    StoriesModule,
    LoyaltyModule,
    AddressesModule,
    AssistantModule,
    LegalModule, // ⚖️ Pack légal : documents + acceptations + signature contrat
    CommandModule, // 👈 2. Ajouter les modules Command
    AuditModule, // 🧾 Journal des actions d'administration
    FraudModule, // 🚫 Blocage anti-fraude (rafales de commandes)
    AffiliateModule, // 🔗 Liens de suivi marchand (funnel clics → clients → commandes)
    PushCampaignModule, // 📣 Campagnes push ciblées par rôle
    ToursModule,
    TasksModule, // 📅 Tâches datées + rappels + calendrier d'équipe
  ],
  controllers: [AppController],
  providers: [
    // 🛡️ Activation globale du Throttler Guard sur toutes les routes de l'API
    {
      provide: APP_GUARD,
      useClass: ProxyThrottlerGuard,
    },
    // 🧾 Intercepteur d'audit GLOBAL mais inerte sur les routes sans @Audited() :
    //    il ne journalise que les routes explicitement annotées et ne lève jamais.
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
})
export class AppModule {}
