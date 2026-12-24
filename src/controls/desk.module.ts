import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { CommerceCoreModule } from '../commerce/commerce-core.module.js';
import { PartnerInvitesModule } from '../partner-invites/partner-invites.module.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { PlannerModule } from '../planner/planner.module.js';
import { StoreModule } from '../store/store.module.js';
import { ControlsModule } from './controls.module.js';
import { DeskController } from './desk.controller.js';
import { DeskService } from './desk.service.js';

@Module({
  imports: [AdminModule, StoreModule, CommerceCoreModule, PlannerCoreModule, PlannerModule, ControlsModule, PartnerInvitesModule],
  controllers: [DeskController],
  providers: [DeskService],
})
export class DeskModule {}
