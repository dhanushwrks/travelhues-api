import { Body, Controller, Get, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard.js';
import { publicJsonCacheHeader } from '../http/public-cache.js';
import { WebsiteService } from './website.service.js';

@Controller()
export class WebsiteController {
  constructor(private readonly website: WebsiteService) {}

  /** The creators' trips an admin picked for app.travelhues.in. */
  @Get('website/trips')
  @Header('Cache-Control', publicJsonCacheHeader)
  trips() {
    return this.website.trips();
  }

  @Get('admin/website-trips')
  @UseGuards(AdminGuard)
  @Header('Cache-Control', 'private, no-store')
  choices() {
    return this.website.choices();
  }

  @Post('admin/website-trips')
  @UseGuards(AdminGuard)
  @HttpCode(200)
  choose(@Body() body: unknown) {
    return this.website.choose(body);
  }
}
