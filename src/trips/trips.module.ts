import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { StoreModule } from '../store/store.module.js';
import { TripAccessModule } from './trip-access.module.js';
import { TransportLookup } from './transport-lookup.js';
import { TripPlanningService } from './trip-planning.service.js';
import { TripsController } from './trips.controller.js';
import { TripsService } from './trips.service.js';

@Module({
  imports: [StoreModule, AuthModule, TripAccessModule],
  controllers: [TripsController],
  providers: [TripsService, TripPlanningService, TransportLookup],
})
export class TripsModule {}
