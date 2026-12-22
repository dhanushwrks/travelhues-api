import { Module } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard.js';
import { AdminModule } from '../admin/admin.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { StoreModule } from '../store/store.module.js';
import { TripAccessModule } from '../trips/trip-access.module.js';
import { CommerceCoreModule } from './commerce-core.module.js';
import { CommerceAdminController, CommerceController, CreatorStudioController } from './commerce.controller.js';
import { ExtractionsService } from './extractions.service.js';
import { KitsService } from './kits.service.js';
import { OrdersService } from './orders.service.js';

@Module({
  imports: [StoreModule, AuthModule, TripAccessModule, CommerceCoreModule, PlannerCoreModule, AdminModule],
  controllers: [CommerceController, CreatorStudioController, CommerceAdminController],
  providers: [OrdersService, KitsService, ExtractionsService, AdminGuard],
})
export class CommerceModule {}
