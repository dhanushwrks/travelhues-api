import { Module } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { CommerceCoreModule } from '../commerce/commerce-core.module.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { StoreModule } from '../store/store.module.js';
import { PeopleAdminController, PeopleController } from './people.controller.js';
import { PeopleService } from './people.service.js';

@Module({
  imports: [StoreModule, AuthModule, CommerceCoreModule, PlannerCoreModule],
  controllers: [PeopleController, PeopleAdminController],
  providers: [PeopleService, AdminGuard],
})
export class PeopleModule {}
