import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationsModule } from '../notifications/notifications.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { User } from '../users/entities/user.entity';
import {
  ToursController,
  ScheduledDeliveryController,
} from './tours.controller';
import { Tour, TourRecipient } from './tour.entity';
import { ToursService } from './tours.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Tour, TourRecipient, User]),
    NotificationsModule,
    DashboardModule,
  ],
  controllers: [ToursController, ScheduledDeliveryController],
  providers: [ToursService],
})
export class ToursModule {}
