import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CommerceCoreModule } from '../commerce/commerce-core.module.js';
import { StoreModule } from '../store/store.module.js';
import { GoogleMapsClient } from '../maps/google-maps.client.js';
import { RateLimit } from '../maps/rate-limit.js';
import { PlacesSearch } from '../reels/places-search.js';
import { CreatorGuard } from './creator.guard.js';
import { PlannerController, StudioController } from './planner.controller.js';
import { PlannerService } from './planner.service.js';
import { PlannerCoreModule } from './planner-core.module.js';
import { StudioService } from './studio.service.js';

@Module({
  imports: [StoreModule, AuthModule, CommerceCoreModule, PlannerCoreModule],
  controllers: [PlannerController, StudioController],
  providers: [PlannerService, StudioService, CreatorGuard, GoogleMapsClient, PlacesSearch, RateLimit],
})
export class PlannerModule {}
