import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard.js';
import { DeskService } from './desk.service.js';

/** What the admin desk sees and sets for accounts, creator content, costs and AI. */
@Controller('admin/desk')
@UseGuards(AdminGuard)
export class DeskController {
  constructor(private readonly desk: DeskService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  overview() {
    return this.desk.overview();
  }

  @Get('people')
  @Header('Cache-Control', 'private, no-store')
  people(@Query('q') q?: string, @Query('show') show?: string) {
    return this.desk.people(q, show);
  }

  @Post('people/:id/suspend')
  @HttpCode(200)
  suspend(@Param('id') id: string, @Body() body: unknown) {
    return this.desk.suspend(id, body);
  }

  @Post('people/:id/restore')
  @HttpCode(200)
  restore(@Param('id') id: string) {
    return this.desk.restore(id);
  }

  @Put('people/:id/pro')
  givePro(@Param('id') id: string, @Body() body: unknown) {
    return this.desk.givePro(id, body);
  }

  @Delete('people/:id/pro')
  endPro(@Param('id') id: string) {
    return this.desk.endPro(id);
  }

  @Post('people/:id/unmask')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  unmask(@Param('id') id: string, @Body() body: unknown) {
    return this.desk.unmask(id, body);
  }

  @Post('waitlist/:id/unmask')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  unmaskRequest(@Param('id') id: string, @Body() body: unknown) {
    return this.desk.unmaskRequest(id, body);
  }

  @Get('applications')
  @Header('Cache-Control', 'private, no-store')
  applications() {
    return this.desk.applications();
  }

  @Post('applications/:id/approve')
  @HttpCode(200)
  approve(@Param('id') id: string) {
    return this.desk.approve(id);
  }

  @Post('applications/:id/decline')
  @HttpCode(200)
  decline(@Param('id') id: string, @Body() body: unknown) {
    return this.desk.decline(id, body);
  }

  @Get('content')
  content() {
    return this.desk.content();
  }

  @Post('content/:kind/:id/take-down')
  @HttpCode(200)
  takeDown(@Param('kind') kind: string, @Param('id') id: string, @Body() body: unknown) {
    return this.desk.takeDown(kind, id, body);
  }

  @Post('content/:kind/:id/put-back')
  @HttpCode(200)
  putBack(@Param('kind') kind: string, @Param('id') id: string) {
    return this.desk.putBack(kind, id);
  }

  @Post('content/trips/:id/feature')
  @HttpCode(200)
  feature(@Param('id') id: string, @Body() body: unknown) {
    return this.desk.feature(id, body);
  }

  @Get('costs')
  costs() {
    return this.desk.costs();
  }

  @Put('costs/:country')
  saveCosts(@Param('country') country: string, @Body() body: unknown) {
    return this.desk.saveCosts(country, body);
  }

  @Get('entry-rules')
  entryRules() {
    return this.desk.entryRules();
  }

  @Get('ai')
  ai() {
    return this.desk.ai();
  }

  @Put('ai')
  saveAi(@Body() body: unknown) {
    return this.desk.saveAi(body);
  }

  @Get('payouts')
  payouts() {
    return this.desk.payouts();
  }

  @Get('history')
  history() {
    return this.desk.history();
  }
}
