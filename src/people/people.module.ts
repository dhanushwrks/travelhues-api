import { Module } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard.js';
import { RateLimit } from '../maps/rate-limit.js';
import { AuthModule } from '../auth/auth.module.js';
import { ControlsModule } from '../controls/controls.module.js';
import { CommerceCoreModule } from '../commerce/commerce-core.module.js';
import { PartnerInvitesModule } from '../partner-invites/partner-invites.module.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { StoreModule } from '../store/store.module.js';
import { TripAccessModule } from '../trips/trip-access.module.js';
import { JoinController } from './join.controller.js';
import { PeopleAdminController, PeopleController } from './people.controller.js';
import { PasswordController } from './password.controller.js';
import { PasswordResets } from './password-resets.js';
import { PeopleService } from './people.service.js';
import { ReplacedUploads } from './replaced-uploads.js';

@Module({
  imports: [StoreModule, AuthModule, CommerceCoreModule, PlannerCoreModule, PartnerInvitesModule, ControlsModule, TripAccessModule],
  controllers: [JoinController, PasswordController, PeopleController, PeopleAdminController],
  providers: [PeopleService, PasswordResets, ReplacedUploads, AdminGuard, RateLimit],
})
export class PeopleModule {}
