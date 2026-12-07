import { Module } from '@nestjs/common';
import { DispatchModule } from '../dispatch/dispatch.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrdersModule } from '../orders/orders.module';
import {
  DashboardController,
  DashboardInvitationController,
} from './dashboard.controller';
import { DashboardService } from './dashboard.service';

@Module({
  imports: [DispatchModule, OrdersModule, NotificationsModule],
  controllers: [DashboardController, DashboardInvitationController],
  providers: [DashboardService],
  exports: [DashboardService],
})
export class DashboardModule {}
