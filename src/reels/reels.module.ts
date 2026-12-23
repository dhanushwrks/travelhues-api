import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GoogleMapsClient } from '../maps/google-maps.client.js';
import { PlannerCoreModule } from '../planner/planner-core.module.js';
import { GeminiClient } from './gemini.client.js';
import { PlacesSearch } from './places-search.js';
import { ReelsController } from './reels.controller.js';
import { ReelsService } from './reels.service.js';
import { ReelsStore } from './reels.store.js';
import { SupadataClient } from './supadata.client.js';

@Module({
  imports: [AuthModule, PlannerCoreModule],
  controllers: [ReelsController],
  providers: [ReelsStore, ReelsService, SupadataClient, GeminiClient, PlacesSearch, GoogleMapsClient],
  exports: [ReelsService, ReelsStore],
})
export class ReelsModule {}
