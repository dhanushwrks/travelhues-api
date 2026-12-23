import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard.js';
import { MonthGuidesService } from './month-guides.service.js';

/** Best places of the coming month, for everyone. */
@Controller('planner/month-guides')
export class MonthGuidesController {
  constructor(private readonly guides: MonthGuidesService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=600')
  list() {
    return this.guides.list();
  }

  @Get(':id')
  @Header('Cache-Control', 'public, max-age=600')
  one(@Param('id') id: string) {
    return this.guides.one(id);
  }
}

@Controller('admin/month-guides')
@UseGuards(AdminGuard)
export class MonthGuidesAdminController {
  constructor(private readonly guides: MonthGuidesService) {}

  @Get()
  desk() {
    return this.guides.desk();
  }

  /** Runs it now instead of waiting for the week to end. */
  @Post('run')
  @HttpCode(202)
  run() {
    return this.guides.start();
  }

  /** `{status}`: `live` or `hidden`. */
  @Patch(':id')
  show(@Param('id') id: string, @Body() body: unknown) {
    return this.guides.show(id, body);
  }
}
