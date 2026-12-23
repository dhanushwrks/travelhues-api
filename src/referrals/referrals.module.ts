import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { StoreModule } from '../store/store.module.js';
import { ReferralsAdminController, ReferralsController } from './referrals.controller.js';
import { ReferralsService } from './referrals.service.js';
import { ReferralsStore } from './referrals.store.js';

@Module({
  imports: [StoreModule, AuthModule, AdminModule],
  controllers: [ReferralsController, ReferralsAdminController],
  providers: [ReferralsService, ReferralsStore],
  exports: [ReferralsStore],
})
export class ReferralsModule {}
