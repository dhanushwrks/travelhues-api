import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { StoreModule } from '../store/store.module.js';
import { HueAdsAdminController } from './hue-ads-admin.controller.js';
import { HueAdsController } from './hue-ads.controller.js';
import { HueAdsService } from './hue-ads.service.js';

@Module({
  imports: [StoreModule, AdminModule],
  controllers: [HueAdsController, HueAdsAdminController],
  providers: [HueAdsService],
})
export class HueAdsModule {}
