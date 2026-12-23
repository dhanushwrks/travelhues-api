import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CommerceCoreModule } from '../commerce/commerce-core.module.js';
import { PartnersModule } from '../partners/partners.module.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { ReelsModule } from '../reels/reels.module.js';
import { ReferralsModule } from '../referrals/referrals.module.js';
import { StoreModule } from '../store/store.module.js';
import { TripAccessModule } from '../trips/trip-access.module.js';
import { AccountController } from './account.controller.js';
import { AccountRemovalService } from './account-removal.service.js';

@Module({
  imports: [StoreModule, AuthModule, CommerceCoreModule, PlannerCoreModule, ReelsModule, TripAccessModule, PartnersModule, ReferralsModule],
  controllers: [AccountController],
  providers: [AccountRemovalService],
})
export class AccountModule {}
