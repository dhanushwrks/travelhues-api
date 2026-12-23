import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { PlannerModule } from '../planner/planner.module.js';
import { GeminiClient } from '../reels/gemini.client.js';
import { StoreModule } from '../store/store.module.js';
import { MonthGuidesAdminController, MonthGuidesController } from './month-guides.controller.js';
import { MonthGuidesService } from './month-guides.service.js';
import { GuideSources } from './sources.js';

@Module({
  imports: [StoreModule, AuthModule, PlannerCoreModule, PlannerModule],
  controllers: [MonthGuidesController, MonthGuidesAdminController],
  providers: [MonthGuidesService, GuideSources, GeminiClient],
})
export class MonthGuidesModule {}
