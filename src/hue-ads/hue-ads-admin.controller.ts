import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard.js';
import { HueAdsService } from './hue-ads.service.js';

@Controller('admin/hue-ads')
@UseGuards(AdminGuard)
export class HueAdsAdminController {
  constructor(private readonly ads: HueAdsService) {}

  @Get()
  list(@Query('status') status?: string) {
    return this.ads.adminList(status);
  }

  @Post()
  create(@Body() body: unknown) {
    return this.ads.adminCreate(body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.ads.adminUpdate(id, body);
  }

  @Post(':id/archive')
  archive(@Param('id') id: string) {
    return this.ads.adminArchive(id);
  }
}
