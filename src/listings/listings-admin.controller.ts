import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard.js';
import { ListingsService } from './listings.service.js';

@Controller('admin/listings')
@UseGuards(AdminGuard)
export class ListingsAdminController {
  constructor(private readonly listings: ListingsService) {}

  @Get()
  list(@Query('kind') kind?: string, @Query('status') status?: string) {
    return this.listings.adminList({ kind, status });
  }

  @Get('analytics')
  analytics() {
    return this.listings.analytics();
  }

  @Post()
  create(@Body() body: unknown) {
    return this.listings.adminCreate(body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown) {
    return this.listings.adminUpdate(id, body);
  }

  @Post(':id/archive')
  archive(@Param('id') id: string) {
    return this.listings.adminArchive(id);
  }
}
