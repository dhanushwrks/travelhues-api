import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CommerceCoreModule } from '../commerce/commerce-core.module.js';
import { ControlsModule } from '../controls/controls.module.js';
import { DealsModule } from '../partners/deals.module.js';
import { StoreModule } from '../store/store.module.js';
import { GoogleMapsClient } from '../maps/google-maps.client.js';
import { RateLimit } from '../maps/rate-limit.js';
import { GeminiClient } from '../reels/gemini.client.js';
import { PlacesSearch } from '../reels/places-search.js';
import { AiAllowance } from './ai-allowance.js';
import { CreatorDays } from './creator-days.js';
import { CreatorGuard } from './creator.guard.js';
import { DayVectors } from './day-vectors.js';
import { PlannerController, PackingController, StudioController, StudioVideosController, TravelersController, TripReviewsAdminController, TripVideosAdminController } from './planner.controller.js';
import { PlannerService } from './planner.service.js';
import { PackingService } from './packing.service.js';
import { PartnerInvitesModule } from '../partner-invites/partner-invites.module.js';
import { TripInviteMail } from './trip-invite-mail.js';
import { PlacePhotos } from './place-photos.js';
import { PlannerCoreModule } from './planner-core.module.js';
import { StudioService } from './studio.service.js';
import { TravelersService } from './travelers.service.js';
import { TripAi } from './trip-ai.js';
import { TripWeather } from './trip-weather.js';
import { TripJournalService } from './trip-journal.service.js';
import { TripModeService } from './trip-mode.service.js';
import { TripAssistantService } from './trip-assistant.service.js';
import { InstagramCheck, TripVideosService, YoutubeCheck } from './trip-videos.service.js';

@Module({
  imports: [StoreModule, AuthModule, CommerceCoreModule, PlannerCoreModule, DealsModule, ControlsModule, PartnerInvitesModule],
  controllers: [PlannerController, StudioController, TravelersController, PackingController, StudioVideosController, TripVideosAdminController, TripReviewsAdminController],
  providers: [PlannerService, CreatorDays, DayVectors, TravelersService, PackingService, StudioService, CreatorGuard, GoogleMapsClient, PlacesSearch, RateLimit, GeminiClient, TripAi, TripAssistantService, TripModeService, TripJournalService, AiAllowance, PlacePhotos, TripVideosService, YoutubeCheck, InstagramCheck, TripWeather, TripInviteMail],
  exports: [AiAllowance, PlannerService, TripAssistantService, TripAi],
})
export class PlannerModule {}
