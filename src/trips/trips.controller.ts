import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { UserGuard, type AuthedRequest } from '../auth/user.guard.js';
import { TripsService } from './trips.service.js';

/** Shared trips: travellers, reservations, attachments and expenses. */
@Controller()
export class TripsController {
  constructor(private readonly trips: TripsService) {}

  @Get('trips/:slug')
  @UseGuards(UserGuard)
  trip(@Req() request: AuthedRequest, @Param('slug') slug: string) {
    return this.trips.trip(request.user, slug);
  }

  // ── Travellers ──

  @Post('trips/:slug/members')
  @HttpCode(201)
  @UseGuards(UserGuard)
  addMember(@Req() request: AuthedRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.trips.addMember(request.user, slug, body);
  }

  @Patch('trips/:slug/members/:userId')
  @UseGuards(UserGuard)
  updateMember(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Param('userId') userId: string,
    @Body() body: unknown,
  ) {
    return this.trips.updateMember(request.user, slug, userId, body);
  }

  @Delete('trips/:slug/members/:userId')
  @UseGuards(UserGuard)
  removeMember(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Param('userId') userId: string,
  ) {
    return this.trips.removeMember(request.user, slug, userId);
  }

  // ── Reservations ──

  @Get('trips/:slug/reservations')
  @UseGuards(UserGuard)
  reservations(@Req() request: AuthedRequest, @Param('slug') slug: string) {
    return this.trips.reservations(request.user, slug);
  }

  @Post('trips/:slug/reservations')
  @HttpCode(201)
  @UseGuards(UserGuard)
  createReservation(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Body() body: unknown,
  ) {
    return this.trips.createReservation(request.user, slug, body);
  }

  @Put('trips/:slug/reservations/:id')
  @UseGuards(UserGuard)
  updateReservation(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.trips.updateReservation(request.user, slug, id, body);
  }

  @Delete('trips/:slug/reservations/:id')
  @HttpCode(204)
  @UseGuards(UserGuard)
  async removeReservation(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Param('id') id: string,
  ) {
    await this.trips.removeReservation(request.user, slug, id);
  }

  // ── Attachments ──

  @Post('trips/:slug/reservations/:id/attachments')
  @HttpCode(201)
  @UseGuards(UserGuard)
  addAttachment(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.trips.addAttachment(request.user, slug, id, body);
  }

  @Delete('trips/:slug/reservations/:id/attachments/:attachmentId')
  @HttpCode(204)
  @UseGuards(UserGuard)
  async removeAttachment(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    await this.trips.removeAttachment(request.user, slug, id, attachmentId);
  }

  @Get('trips/:slug/attachments/:attachmentId/link')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'no-store')
  attachmentLink(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.trips.attachmentLink(request.user, slug, attachmentId);
  }

  /** Opened from the signed link above, so it needs no bearer token. */
  @Get('trip-files/:id')
  openFile(
    @Param('id') id: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const file = this.trips.openAttachment(id, exp, sig);
    response.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(file.stream);
  }

  // ── Expenses ──

  @Get('trips/:slug/expenses')
  @UseGuards(UserGuard)
  expenses(@Req() request: AuthedRequest, @Param('slug') slug: string) {
    return this.trips.expenses(request.user, slug);
  }

  @Post('trips/:slug/expenses')
  @HttpCode(201)
  @UseGuards(UserGuard)
  createExpense(@Req() request: AuthedRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.trips.createExpense(request.user, slug, body);
  }

  @Put('trips/:slug/expenses/:id')
  @UseGuards(UserGuard)
  updateExpense(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.trips.updateExpense(request.user, slug, id, body);
  }

  @Delete('trips/:slug/expenses/:id')
  @UseGuards(UserGuard)
  removeExpense(@Req() request: AuthedRequest, @Param('slug') slug: string, @Param('id') id: string) {
    return this.trips.removeExpense(request.user, slug, id);
  }

  @Post('trips/:slug/settlements')
  @HttpCode(201)
  @UseGuards(UserGuard)
  createSettlement(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Body() body: unknown,
  ) {
    return this.trips.createSettlement(request.user, slug, body);
  }

  @Delete('trips/:slug/settlements/:id')
  @UseGuards(UserGuard)
  removeSettlement(@Req() request: AuthedRequest, @Param('slug') slug: string, @Param('id') id: string) {
    return this.trips.removeSettlement(request.user, slug, id);
  }
}
