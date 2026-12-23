import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ControlsModule } from '../controls/controls.module.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { PlannerModule } from '../planner/planner.module.js';
import { StoreModule } from '../store/store.module.js';
import { BookingMailAdminController, BookingMailController, FoundBookingsController } from './booking-mail.controller.js';
import { BookingMailService } from './booking-mail.service.js';

@Module({
  imports: [StoreModule, AuthModule, ControlsModule, PlannerCoreModule, PlannerModule],
  controllers: [BookingMailController, FoundBookingsController, BookingMailAdminController],
  providers: [BookingMailService],
})
export class BookingMailModule {}
