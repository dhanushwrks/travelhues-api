import { Module } from '@nestjs/common';
import { StoreModule } from '../store/store.module.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PlannerStore } from './planner.store.js';
import { PromoPhotos } from './promo-photos.js';
import { ProService } from './pro.service.js';
import { TripReviews } from './trip-reviews.js';
import { TripVideoFiles } from './trip-video-files.js';

/** The store and what works on it alone, so orders, accounts and content can use them without a cycle. */
@Module({
  imports: [StoreModule],
  providers: [PlannerStore, ProService, NotificationsService, TripReviews, TripVideoFiles, PromoPhotos],
  exports: [PlannerStore, ProService, NotificationsService, TripReviews, TripVideoFiles, PromoPhotos],
})
export class PlannerCoreModule {}
