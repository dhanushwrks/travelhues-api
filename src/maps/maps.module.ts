import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GoogleMapsClient } from './google-maps.client.js';
import { MapsController } from './maps.controller.js';
import { MapsService } from './maps.service.js';
import { RateLimit } from './rate-limit.js';

@Module({
  imports: [AuthModule],
  controllers: [MapsController],
  providers: [GoogleMapsClient, MapsService, RateLimit],
})
export class MapsModule {}
