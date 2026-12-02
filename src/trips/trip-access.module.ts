import { Module } from '@nestjs/common';
import { StoreModule } from '../store/store.module.js';
import { TripAccessService } from './trip-access.service.js';
import { TripsStore } from './trips.store.js';

@Module({
  imports: [StoreModule],
  providers: [TripsStore, TripAccessService],
  exports: [TripsStore, TripAccessService],
})
export class TripAccessModule {}
