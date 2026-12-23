import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { RateLimit } from '../maps/rate-limit.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { DealsModule } from './deals.module.js';
import { PartnersAdminController, PartnersController } from './partners.controller.js';
import { PartnersService } from './partners.service.js';
import { PartnersStore } from './partners.store.js';

@Module({
  imports: [AuthModule, AdminModule, PlannerCoreModule, DealsModule],
  controllers: [PartnersController, PartnersAdminController],
  providers: [PartnersService, PartnersStore, RateLimit],
  exports: [PartnersStore],
})
export class PartnersModule {}
