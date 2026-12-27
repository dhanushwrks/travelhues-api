import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { CommerceCoreModule } from '../commerce/commerce-core.module.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { StoreModule } from '../store/store.module.js';
import { TripAccessModule } from '../trips/trip-access.module.js';
import { ContentController } from './content.controller.js';
import { ContentService } from './content.service.js';

@Module({
  imports: [StoreModule, AuthModule, AdminModule, TripAccessModule, PlannerCoreModule, CommerceCoreModule],
  controllers: [ContentController],
  providers: [ContentService],
  exports: [ContentService],
})
export class ContentModule {}
