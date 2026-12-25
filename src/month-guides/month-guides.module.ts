import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RateLimit } from '../maps/rate-limit.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { PlannerModule } from '../planner/planner.module.js';
import { GeminiClient } from '../reels/gemini.client.js';
import { GuideSearch } from '../places/guide-search.js';
import { PlaceContent } from '../places/place-content.js';
import { StatesService } from '../places/states.js';
import { PlacesController } from '../places/places.controller.js';
import { PlacesService } from '../places/places.service.js';
import { StoreModule } from '../store/store.module.js';
import { MonthGuidesAdminController, MonthGuidesController } from './month-guides.controller.js';
import { MonthGuidesService } from './month-guides.service.js';
import { GuideSources } from './sources.js';

@Module({
  imports: [StoreModule, AuthModule, PlannerCoreModule, PlannerModule],
  controllers: [PlacesController, MonthGuidesController, MonthGuidesAdminController],
  providers: [PlaceContent, StatesService, PlacesService, GuideSearch, MonthGuidesService, GuideSources, GeminiClient, RateLimit],
})
export class MonthGuidesModule {}
