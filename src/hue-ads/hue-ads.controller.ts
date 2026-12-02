import { Controller, Get, Header } from '@nestjs/common';
import { HueAdsService } from './hue-ads.service.js';

@Controller('ads')
export class HueAdsController {
  constructor(private readonly ads: HueAdsService) {}

  /** Public: published ads for the Hues feed, highest priority first. */
  @Get('hues')
  @Header('Cache-Control', 'public, max-age=60')
  list() {
    return this.ads.listPublic();
  }
}
