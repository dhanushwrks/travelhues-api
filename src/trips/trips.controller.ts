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
import { TripPlanningService } from './trip-planning.service.js';
import { TripsService } from './trips.service.js';

/** Shared trips: travellers, reservations, attachments and expenses. */
@Controller()
export class TripsController {
  constructor(
    private readonly trips: TripsService,
    private readonly planning: TripPlanningService,
  ) {}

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
  async openFile(
    @Param('id') id: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const file = await this.trips.openAttachment(id, exp, sig);
    response.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(file.stream, { length: file.size });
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

  // ── Setup: dates, a copied itinerary, transport lookup ──

  @Put('trips/:slug/details')
  @UseGuards(UserGuard)
  saveDetails(@Req() request: AuthedRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.planning.saveDetails(request.user, slug, body);
  }

  @Post('trips/:slug/apply-itinerary')
  @HttpCode(201)
  @UseGuards(UserGuard)
  applyItinerary(@Req() request: AuthedRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.planning.applyItinerary(request.user, slug, body);
  }

  @Post('trips/lookup/transport')
  @UseGuards(UserGuard)
  lookupTransport(@Body() body: unknown) {
    return this.planning.lookupTransport(body);
  }

  // ── Invites ──

  @Post('trips/:slug/invites')
  @HttpCode(201)
  @UseGuards(UserGuard)
  createInvite(@Req() request: AuthedRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.planning.createInvite(request.user, slug, body);
  }

  @Get('trip-invites/:token/card')
  inviteCard(@Param('token') token: string) {
    return this.planning.publicCard(token);
  }

  @Get('trip-invites/:token')
  @UseGuards(UserGuard)
  previewInvite(@Req() request: AuthedRequest, @Param('token') token: string) {
    return this.planning.previewInvite(request.user, token);
  }

  @Post('trip-invites/:token/accept')
  @UseGuards(UserGuard)
  acceptInvite(@Req() request: AuthedRequest, @Param('token') token: string) {
    return this.planning.acceptInvite(request.user, token);
  }

  // ── Inbox ──

  @Get('trips/:slug/inbox')
  @UseGuards(UserGuard)
  inbox(@Req() request: AuthedRequest, @Param('slug') slug: string) {
    return this.planning.inbox(request.user, slug);
  }

  @Post('trips/:slug/inbox')
  @HttpCode(201)
  @UseGuards(UserGuard)
  addInbox(@Req() request: AuthedRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.planning.addInbox(request.user, slug, body);
  }

  @Post('trips/:slug/inbox/:id/place')
  @UseGuards(UserGuard)
  placeInbox(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.planning.placeInbox(request.user, slug, id, body);
  }

  @Post('trips/:slug/inbox/:id/find')
  @HttpCode(201)
  @UseGuards(UserGuard)
  findFromInbox(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Param('id') id: string,
  ) {
    return this.planning.findFromInbox(request.user, slug, id);
  }

  @Delete('trips/:slug/inbox/:id')
  @HttpCode(204)
  @UseGuards(UserGuard)
  async removeInbox(@Req() request: AuthedRequest, @Param('slug') slug: string, @Param('id') id: string) {
    await this.planning.removeInbox(request.user, slug, id);
  }

  // ── Vault ──

  @Get('trips/:slug/documents')
  @UseGuards(UserGuard)
  documents(@Req() request: AuthedRequest, @Param('slug') slug: string) {
    return this.trips.documents(request.user, slug);
  }

  @Post('trips/:slug/documents')
  @HttpCode(201)
  @UseGuards(UserGuard)
  addDocument(@Req() request: AuthedRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.trips.addDocument(request.user, slug, body);
  }

  @Delete('trips/:slug/documents/:id')
  @HttpCode(204)
  @UseGuards(UserGuard)
  async removeDocument(
    @Req() request: AuthedRequest,
    @Param('slug') slug: string,
    @Param('id') id: string,
  ) {
    await this.trips.removeDocument(request.user, slug, id);
  }

  // ── Chat and push registration ──

  @Get('trips/:slug/messages')
  @UseGuards(UserGuard)
  messages(@Req() request: AuthedRequest, @Param('slug') slug: string, @Query('after') after = '') {
    return this.planning.messages(request.user, slug, after);
  }

  @Post('trips/:slug/messages')
  @HttpCode(201)
  @UseGuards(UserGuard)
  postMessage(@Req() request: AuthedRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.planning.postMessage(request.user, slug, body);
  }

  @Post('me/devices')
  @UseGuards(UserGuard)
  registerDevice(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.planning.registerDevice(request.user, body);
  }
}
