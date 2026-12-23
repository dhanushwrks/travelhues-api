import { Module } from '@nestjs/common';
import { StoreModule } from '../store/store.module.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PlannerStore } from './planner.store.js';
import { TripReviews } from './trip-reviews.js';
import { TripVideoFiles } from './trip-video-files.js';

/** The store and what works on it alone, so orders, accounts and content can use them without a cycle. */
@Module({
  imports: [StoreModule],
  providers: [PlannerStore, NotificationsService, TripReviews, TripVideoFiles],
  exports: [PlannerStore, NotificationsService, TripReviews, TripVideoFiles],
})
export class PlannerCoreModule {}
