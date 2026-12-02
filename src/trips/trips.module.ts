import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { StoreModule } from '../store/store.module.js';
import { TripAccessModule } from './trip-access.module.js';
import { TripsController } from './trips.controller.js';
import { TripsService } from './trips.service.js';

@Module({
  imports: [StoreModule, AuthModule, TripAccessModule],
  controllers: [TripsController],
  providers: [TripsService],
})
export class TripsModule {}
