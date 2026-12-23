import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { PlannerModule } from '../planner/planner.module.js';
import { NotificationsController } from './notifications.controller.js';
import { TripReminders } from './trip-reminders.js';

/** The bell. `NotificationsService` itself is in PlannerCoreModule, where everything that tells people something can reach it. */
@Module({
  imports: [AuthModule, PlannerCoreModule, PlannerModule],
  controllers: [NotificationsController],
  providers: [TripReminders],
})
export class NotificationsModule {}
