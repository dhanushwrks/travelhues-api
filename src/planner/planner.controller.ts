import { ProService } from './pro.service.js';
import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { OptionalUserGuard, type MaybeAuthedRequest } from '../auth/optional-user.guard.js';
import { UserGuard, type AuthedRequest } from '../auth/user.guard.js';
import { clientAddress } from '../maps/rate-limit.js';
import { AiAllowance } from './ai-allowance.js';
import { CreatorGuard } from './creator.guard.js';
import { PlannerService } from './planner.service.js';
import { StudioService } from './studio.service.js';
import { PackingService } from './packing.service.js';
import { TravelersService } from './travelers.service.js';
import { TripAssistantService } from './trip-assistant.service.js';
import { TripInviteMail } from './trip-invite-mail.js';
import { TripJournalService } from './trip-journal.service.js';
import { TripModeService } from './trip-mode.service.js';
import { TripReviews } from './trip-reviews.js';
import { TripVideosService } from './trip-videos.service.js';
import { seasonCards } from './seasons.js';
import { AdminGuard } from '../admin/admin.guard.js';

/** Who to count requests for: the person, or the address for guests. */
function caller(request: MaybeAuthedRequest) {
  return request.user?.id ?? clientAddress(request);
}

/** Traveler planner and public creator trip routes. */
@Controller()
export class PlannerController {
  constructor(
    private readonly planner: PlannerService,
    private readonly studio: StudioService,
    private readonly assistant: TripAssistantService,
    private readonly allowance: AiAllowance,
    private readonly videos: TripVideosService,
    private readonly reviews: TripReviews,
    private readonly mode: TripModeService,
    private readonly journal: TripJournalService,
    private readonly pro: ProService,
    private readonly inviteMail: TripInviteMail,
  ) {}

  /** Reasons to go now, for Home. */
  @Get('planner/seasons')
  @Header('Cache-Control', 'public, max-age=600')
  seasons() {
    return seasonCards();
  }

  /** Creators' short videos for Home. Each opens a trip. */
  @Get('planner/videos')
  @Header('Cache-Control', 'public, max-age=60')
  homeVideos(@Query('country') country = '') {
    return this.videos.home(String(country).slice(0, 60));
  }

  /** Creators who planned a trip there and take questions, calls or trip requests. */
  @Get('planner/experts')
  @Header('Cache-Control', 'public, max-age=60')
  experts(@Query('country') country = '') {
    return this.studio.experts(String(country).slice(0, 60));
  }

  @Post('planner/videos/:id/seen')
  @HttpCode(204)
  @UseGuards(OptionalUserGuard)
  async videoSeen(@Req() request: MaybeAuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    await this.videos.seen(caller(request), id, body);
  }

  /** Whether this traveller has Pro, and what it opens. */
  @Get('me/pro')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  myPro(@Req() request: AuthedRequest) {
    return this.pro.view(request.user.id);
  }

  /** They want to hear when Pro can be bought. */
  @Post('me/pro/wait')
  @HttpCode(200)
  @UseGuards(UserGuard)
  waitForPro(@Req() request: AuthedRequest) {
    return this.pro.wait(request.user.id);
  }

  /** How many AI requests are left today. */
  @Get('planner/ai-allowance')
  @UseGuards(OptionalUserGuard)
  @Header('Cache-Control', 'private, no-store')
  aiAllowance(@Req() request: MaybeAuthedRequest) {
    return this.allowance.view(caller(request));
  }

  /** Fills in the trip questions from one sentence. */
  @Post('planner/wish')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  wish(@Req() request: MaybeAuthedRequest, @Body() body: unknown) {
    return this.assistant.wish(body, caller(request));
  }

  // The assistant inside a trip: ask, apply what it proposes, take it back.
  @Post('plans/:id/ask')
  @HttpCode(200)
  @UseGuards(UserGuard)
  ask(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.assistant.ask(request.user, id, body);
  }

  @Post('plans/:id/changes')
  @HttpCode(200)
  @UseGuards(UserGuard)
  apply(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.assistant.apply(request.user, id, body);
  }

  @Post('plans/:id/undo')
  @HttpCode(200)
  @UseGuards(UserGuard)
  undo(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.assistant.undo(request.user, id, body);
  }

  /** Reads any confirmation: what was booked and which day it belongs on. Nothing is stored. */
  @Post('plans/:id/read-bookings')
  @HttpCode(200)
  @UseGuards(UserGuard)
  readBookings(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.assistant.readBookings(request.user, id, body);
  }

  @Post('plans/:id/bookings')
  @UseGuards(UserGuard)
  saveBookings(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.assistant.saveBookings(request.user, id, body);
  }

  /** How they get there (`there`) or back (`home`). */
  @Put('plans/:id/journey/:leg')
  @UseGuards(UserGuard)
  journey(@Req() request: AuthedRequest, @Param('id') id: string, @Param('leg') leg: string, @Body() body: unknown) {
    return this.planner.setJourney(request.user, id, leg, body);
  }

  @Put('plans/:id/days/:day/order')
  @UseGuards(UserGuard)
  order(@Req() request: AuthedRequest, @Param('id') id: string, @Param('day') day: string, @Body() body: unknown) {
    return this.planner.setOrder(request.user, id, Number(day), body);
  }

  @Put('plans/:id/days/:day/title')
  @UseGuards(UserGuard)
  nameDay(@Req() request: AuthedRequest, @Param('id') id: string, @Param('day') day: string, @Body() body: unknown) {
    return this.planner.nameDay(request.user, id, Number(day), body);
  }

  @Put('plans/:id/title')
  @UseGuards(UserGuard)
  rename(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.planner.rename(request.user, id, body);
  }

  /** `{on}`: the way home takes the night, so the trip has one more day to get home. */
  @Put('plans/:id/home-night')
  @UseGuards(UserGuard)
  homeNight(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.planner.setHomeNight(request.user, id, body);
  }

  // During the trip.
  @Put('plans/:id/start')
  @UseGuards(UserGuard)
  start(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.mode.start(request.user, id);
  }

  @Delete('plans/:id/start')
  @UseGuards(UserGuard)
  unstart(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.mode.unstart(request.user, id);
  }

  @Put('plans/:id/items/:itemId/visit')
  @UseGuards(UserGuard)
  visit(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.mode.visit(request.user, id, itemId, body);
  }

  @Put('plans/:id/days/:day/close')
  @UseGuards(UserGuard)
  closeDay(@Req() request: AuthedRequest, @Param('id') id: string, @Param('day') day: string, @Body() body: unknown) {
    return this.mode.closeDay(request.user, id, Number(day), body);
  }

  @Delete('plans/:id/days/:day/close')
  @UseGuards(UserGuard)
  reopenDay(@Req() request: AuthedRequest, @Param('id') id: string, @Param('day') day: string) {
    return this.mode.reopenDay(request.user, id, Number(day));
  }

  // The journal: photos by day, and the link that shows it to others.
  @Get('plans/:id/journal')
  @UseGuards(UserGuard)
  journalOf(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.journal.view(request.user, id);
  }

  /** `{memories?, days?}`: draft lines for the days without one. Kept only when the app saves them with `days/:day/close`. */
  @Post('plans/:id/journal/write')
  @HttpCode(200)
  @UseGuards(UserGuard)
  writeJournal(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.journal.write(request.user, id, body);
  }

  /** `{startDate}` or `{month?}`: the same days as a new trip of whoever asks. */
  @Post('plans/:id/copy')
  @UseGuards(UserGuard)
  copyPlan(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.planner.copy(request.user, id, body);
  }

  @Put('plans/:id/journal/share')
  @UseGuards(UserGuard)
  shareJournal(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.journal.share(request.user, id, body);
  }

  @Post('plans/:id/photos')
  @UseGuards(UserGuard)
  addPhoto(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.journal.add(request.user, id, body);
  }

  @Patch('plans/:id/photos/:photoId')
  @UseGuards(UserGuard)
  changePhoto(@Req() request: AuthedRequest, @Param('id') id: string, @Param('photoId') photoId: string, @Body() body: unknown) {
    return this.journal.change(request.user, id, photoId, body);
  }

  @Delete('plans/:id/photos/:photoId')
  @UseGuards(UserGuard)
  removePhoto(@Req() request: AuthedRequest, @Param('id') id: string, @Param('photoId') photoId: string) {
    return this.journal.remove(request.user, id, photoId);
  }

  @Get('trip-photos/:id')
  async openPhoto(@Param('id') id: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res({ passthrough: true }) response: Response) {
    const file = await this.journal.open(id, exp, sig);
    // It never changes under its id.
    response.set({ 'Content-Type': file.mimeType, 'Cache-Control': 'private, max-age=2592000', 'X-Content-Type-Options': 'nosniff' });
    return new StreamableFile(file.stream, { length: file.size });
  }

  @Get('journal/:code')
  journalPage(@Req() request: MaybeAuthedRequest, @Param('code') code: string, @Res() response: Response) {
    const page = this.journal.page(code, clientAddress(request));
    response
      .status(page.found ? 200 : 404)
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, noimageindex',
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      })
      .send(page.html);
  }

  @Get('journal/:code/photos/:id')
  async sharedPhoto(@Req() request: MaybeAuthedRequest, @Param('code') code: string, @Param('id') id: string, @Res({ passthrough: true }) response: Response) {
    const file = await this.journal.openShared(code, id, clientAddress(request));
    response.set({ 'Content-Type': file.mimeType, 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' });
    return new StreamableFile(file.stream, { length: file.size });
  }

  // Planning together.
  @Put('plans/:id/invite')
  @UseGuards(UserGuard)
  setInvite(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.planner.setInvite(request.user, id, body);
  }

  /** Emails the invite link. Each address gets its own answer. */
  @Post('plans/:id/invite/email')
  @HttpCode(200)
  @UseGuards(UserGuard)
  emailInvite(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.inviteMail.send(request.user, id, body);
  }

  @Patch('plans/:id/people/:userId')
  @UseGuards(UserGuard)
  setMember(@Req() request: AuthedRequest, @Param('id') id: string, @Param('userId') userId: string, @Body() body: unknown) {
    return this.planner.setMember(request.user, id, userId, body);
  }

  @Delete('plans/:id/people/:userId')
  @UseGuards(UserGuard)
  removeMember(@Req() request: AuthedRequest, @Param('id') id: string, @Param('userId') userId: string) {
    return this.planner.removeMember(request.user, id, userId);
  }

  @Get('plan-invites/:code')
  @UseGuards(OptionalUserGuard)
  @Header('Cache-Control', 'private, no-store')
  invite(@Req() request: MaybeAuthedRequest, @Param('code') code: string) {
    return this.planner.invite(code, caller(request), request.user?.id);
  }

  @Post('plan-invites/:code/join')
  @HttpCode(200)
  @UseGuards(UserGuard)
  joinPlan(@Req() request: AuthedRequest, @Param('code') code: string) {
    return this.planner.join(request.user, code);
  }

  /** What an invite link opens in a browser. */
  @Get('trip/:code')
  tripPage(@Req() request: MaybeAuthedRequest, @Param('code') code: string, @Res() response: Response) {
    const page = this.planner.publicPage(code, clientAddress(request));
    response
      .status(page.found ? 200 : 404)
      .set({
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      })
      .send(page.html);
  }

  @Get('planner/destinations')
  destinations() {
    return this.planner.destinationsView();
  }

  /** Things to do in a country, each with its Klook and GetYourGuide links. */
  @Get('planner/activities')
  activities(@Query('destination') destination = '') {
    return this.planner.thingsToDo(String(destination).slice(0, 60));
  }

  @Get('planner/catalog')
  @Header('Cache-Control', 'no-store')
  catalog(@Query('country') country?: string, @Query('source') source?: string, @Query('mood') mood?: string, @Query('q') q?: string) {
    return this.planner.catalog({ country, source, mood, q });
  }

  @Get('planner/templates/:id')
  @UseGuards(OptionalUserGuard)
  @Header('Cache-Control', 'private, no-store')
  template(@Param('id') id: string, @Req() request: MaybeAuthedRequest) {
    return this.planner.templateDetail(id, request.user?.id);
  }

  @Post('planner/templates/:id/unlock')
  @UseGuards(UserGuard)
  unlock(@Param('id') id: string, @Req() request: AuthedRequest) {
    return this.planner.unlock(request.user, id);
  }

  @Put('planner/templates/:id/saved')
  @UseGuards(UserGuard)
  saveTrip(@Param('id') id: string, @Req() request: AuthedRequest) {
    return this.planner.saveTrip(request.user, id);
  }

  @Delete('planner/templates/:id/saved')
  @UseGuards(UserGuard)
  unsaveTrip(@Param('id') id: string, @Req() request: AuthedRequest) {
    return this.planner.unsaveTrip(request.user, id);
  }

  /** What travelers thought of a creator's trip, and whether the caller may add to it. */
  @Get('planner/templates/:id/reviews')
  @UseGuards(OptionalUserGuard)
  @Header('Cache-Control', 'private, no-store')
  tripReviews(@Param('id') id: string, @Req() request: MaybeAuthedRequest) {
    return this.reviews.list(id, request.user?.id);
  }

  /** `{rating, text}`: writes the caller's review, or replaces it. */
  @Put('planner/templates/:id/review')
  @UseGuards(UserGuard)
  review(@Param('id') id: string, @Req() request: AuthedRequest, @Body() body: unknown) {
    return this.reviews.save(request.user, id, body);
  }

  @Delete('planner/templates/:id/review')
  @UseGuards(UserGuard)
  removeReview(@Param('id') id: string, @Req() request: AuthedRequest) {
    return this.reviews.remove(request.user, id);
  }

  /** Parts of a country to choose from. Guests answer the questions too, so these routes need no sign-in. */
  @Get('planner/areas')
  @UseGuards(OptionalUserGuard)
  areas(@Req() request: MaybeAuthedRequest, @Query('destination') destination = '') {
    return this.planner.areas(destination, caller(request));
  }

  /** The AI itinerary, or a change to it (`change` + `previous`). Falls back to the built-in draft. */
  @Post('planner/drafts')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  draft(@Req() request: MaybeAuthedRequest, @Body() body: unknown) {
    return this.planner.draft(body, caller(request));
  }

  /** Sample fares until Skyscanner is connected, with a link to its own search. */
  @Post('planner/flight-options')
  @HttpCode(200)
  flightOptions(@Body() body: unknown) {
    return this.planner.flightOptions(body);
  }

  /** Sample stays until Booking.com is connected, with links to its own search. */
  @Post('planner/stay-options')
  @HttpCode(200)
  stayOptions(@Body() body: unknown) {
    return this.planner.stayOptions(body);
  }

  /** Cards for similar stays or more to do around what is on screen, with where to book each. */
  @Post('planner/nearby')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  nearby(@Req() request: MaybeAuthedRequest, @Body() body: unknown) {
    return this.planner.nearby(body, caller(request));
  }

  /** Tours with today's prices for what is on screen. */
  @Post('planner/deals')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  deals(@Req() request: MaybeAuthedRequest, @Body() body: unknown) {
    return this.planner.deals(body, caller(request));
  }

  /** Hours, rating and reviews of one place, live from Google. */
  @Post('planner/place')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  @Header('Cache-Control', 'private, no-store')
  placeDetails(@Req() request: MaybeAuthedRequest, @Body() body: unknown) {
    return this.planner.placeDetails(body, caller(request));
  }

  /** One picture of a place, with who took it. Null when there is none. */
  @Post('planner/photo')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  @Header('Cache-Control', 'private, no-store')
  placePhoto(@Req() request: MaybeAuthedRequest, @Body() body: unknown) {
    return this.planner.placePhoto(body, caller(request));
  }

  /** What to expect there: our own guide. */
  @Post('planner/place-guide')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  placeGuide(@Req() request: MaybeAuthedRequest, @Body() body: unknown) {
    return this.planner.placeGuide(body, caller(request));
  }

  /** Writes the guide for something on the plan if it has none, and answers with the plan. */
  @Post('plans/:id/items/:itemId/guide')
  @HttpCode(200)
  @UseGuards(UserGuard)
  itemGuide(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string) {
    return this.planner.itemGuide(request.user, id, itemId);
  }

  @Get('planner/search')
  @UseGuards(OptionalUserGuard)
  search(@Req() request: MaybeAuthedRequest, @Query('destination') destination = '', @Query('place') place = '', @Query('q') q = '', @Query('kind') kind = '') {
    return this.planner.searchAround(destination, place, q, caller(request), kind === 'Stay');
  }

  /** Reads a pasted confirmation email or a ticket file into booking fields. */
  @Post('planner/read-booking')
  @HttpCode(200)
  @UseGuards(UserGuard)
  readBooking(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.planner.readBooking(request.user, body);
  }

  @Post('plans/:id/days/:day/ideas')
  @HttpCode(200)
  @UseGuards(UserGuard)
  ideas(@Req() request: AuthedRequest, @Param('id') id: string, @Param('day') day: string, @Body() body: unknown) {
    return this.planner.dayIdeas(request.user, id, Number(day), body);
  }

  @Get('plans/:id/days/:day/commutes')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  commutes(@Req() request: AuthedRequest, @Param('id') id: string, @Param('day') day: string) {
    return this.planner.commutes(request.user, id, Number(day));
  }

  @Put('plans/:id/route')
  @UseGuards(UserGuard)
  route(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.planner.setRoute(request.user, id, body);
  }

  /** Fixes the dates of a flexible trip. */
  @Put('plans/:id/dates')
  @UseGuards(UserGuard)
  dates(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.planner.setDates(request.user, id, body);
  }

  @Get('planner/places')
  places(@Query('place') place = '', @Query('q') q = '') {
    return this.planner.places(place, q);
  }

  /** Visa and entry rules for a destination; the passport defaults to the signed-in traveler's country. */
  @Get('planner/entry')
  @UseGuards(OptionalUserGuard)
  @Header('Cache-Control', 'private, no-store')
  entry(@Req() request: MaybeAuthedRequest, @Query('destination') destination = '', @Query('passport') passport?: string) {
    return this.planner.entry(destination.trim(), passport?.trim().slice(0, 2), request.user?.id);
  }

  /** Google places for a day of the plan, biased to that day's stop. */
  @Get('plans/:id/weather')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  planWeather(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.planner.weatherOf(request.user, id);
  }

  @Get('plans/:id/places')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  planPlaces(@Req() request: AuthedRequest, @Param('id') id: string, @Query('day') day = '1', @Query('q') q = '', @Query('want') want = '') {
    return this.planner.placeSearch(request.user, id, Number.parseInt(day, 10) || 1, q, want === 'eat' || want === 'do' ? want : '');
  }

  @Post('plans/:id/items/:itemId/files')
  @UseGuards(UserGuard)
  addFile(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.planner.addFile(request.user, id, { itemId }, body);
  }

  @Delete('plans/:id/items/:itemId/files/:fileId')
  @UseGuards(UserGuard)
  removeFile(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string, @Param('fileId') fileId: string) {
    return this.planner.removeFile(request.user, id, { itemId }, fileId);
  }

  @Post('plans/:id/items/:itemId/links')
  @UseGuards(UserGuard)
  addLink(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.planner.addLink(request.user, id, { itemId }, body);
  }

  @Delete('plans/:id/items/:itemId/links/:linkId')
  @UseGuards(UserGuard)
  removeLink(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string, @Param('linkId') linkId: string) {
    return this.planner.removeLink(request.user, id, { itemId }, linkId);
  }

  // The same for a line of the before-you-go list: a visa, a policy, an arrival card.
  @Post('plans/:id/checks/:key/files')
  @UseGuards(UserGuard)
  addCheckFile(@Req() request: AuthedRequest, @Param('id') id: string, @Param('key') checkKey: string, @Body() body: unknown) {
    return this.planner.addFile(request.user, id, { checkKey }, body);
  }

  @Delete('plans/:id/checks/:key/files/:fileId')
  @UseGuards(UserGuard)
  removeCheckFile(@Req() request: AuthedRequest, @Param('id') id: string, @Param('key') checkKey: string, @Param('fileId') fileId: string) {
    return this.planner.removeFile(request.user, id, { checkKey }, fileId);
  }

  @Post('plans/:id/checks/:key/links')
  @UseGuards(UserGuard)
  addCheckLink(@Req() request: AuthedRequest, @Param('id') id: string, @Param('key') checkKey: string, @Body() body: unknown) {
    return this.planner.addLink(request.user, id, { checkKey }, body);
  }

  @Delete('plans/:id/checks/:key/links/:linkId')
  @UseGuards(UserGuard)
  removeCheckLink(@Req() request: AuthedRequest, @Param('id') id: string, @Param('key') checkKey: string, @Param('linkId') linkId: string) {
    return this.planner.removeLink(request.user, id, { checkKey }, linkId);
  }

  /** Whose passports this trip checks. */
  @Put('plans/:id/travelers')
  @UseGuards(UserGuard)
  setTravelers(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.planner.setTravelers(request.user, id, body);
  }

  @Get('plans/:id/files/:fileId/link')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'no-store')
  fileLink(@Req() request: AuthedRequest, @Param('id') id: string, @Param('fileId') fileId: string) {
    return this.planner.fileLink(request.user, id, fileId);
  }

  /** Opened from the signed link above, so it needs no bearer token. */
  @Get('plan-files/:id')
  async openFile(@Param('id') id: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res({ passthrough: true }) response: Response) {
    const file = await this.planner.openFile(id, exp, sig);
    response.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(file.stream, { length: file.size });
  }

  /** Creators' trips this person paid for or had made for them. */
  @Get('me/bought-trips')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  boughtTrips(@Req() request: AuthedRequest) {
    return this.planner.bought(request.user);
  }

  /** Ready-made and creators' trips this person kept for later. */
  @Get('me/saved/trips')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  savedTrips(@Req() request: AuthedRequest) {
    return this.planner.savedTrips(request.user);
  }

  @Get('me/plans')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  myPlans(@Req() request: AuthedRequest) {
    return this.planner.list(request.user);
  }

  @Post('plans')
  @UseGuards(UserGuard)
  create(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.planner.create(request.user, body);
  }

  @Get('plans/:id')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  plan(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.planner.open(request.user, id);
  }

  @Delete('plans/:id')
  @UseGuards(UserGuard)
  remove(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.planner.remove(request.user, id);
  }

  @Patch('plans/:id/stops/:stopId')
  @UseGuards(UserGuard)
  nights(@Req() request: AuthedRequest, @Param('id') id: string, @Param('stopId') stopId: string, @Body() body: unknown) {
    return this.planner.setStop(request.user, id, stopId, body);
  }

  @Post('plans/:id/items')
  @UseGuards(UserGuard)
  addItem(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.planner.addItem(request.user, id, body);
  }

  @Patch('plans/:id/items/:itemId')
  @UseGuards(UserGuard)
  patchItem(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.planner.patchItem(request.user, id, itemId, body);
  }

  @Delete('plans/:id/items/:itemId')
  @UseGuards(UserGuard)
  removeItem(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string) {
    return this.planner.removeItem(request.user, id, itemId);
  }

  @Get('plans/:id/items/:itemId/quotes')
  @UseGuards(UserGuard)
  quotes(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string) {
    return this.planner.quotes(request.user, id, itemId);
  }

  @Get('plans/:id/days/:day/offers')
  @UseGuards(UserGuard)
  offers(@Req() request: AuthedRequest, @Param('id') id: string, @Param('day') day: string) {
    return this.planner.dayOffers(request.user, id, Number(day));
  }

  @Patch('plans/:id/checks/:checkId')
  @UseGuards(UserGuard)
  check(@Req() request: AuthedRequest, @Param('id') id: string, @Param('checkId') checkId: string, @Body() body: unknown) {
    return this.planner.setCheck(request.user, id, checkId, body);
  }

  // Public creator pages
  @Get('creators/:username/page')
  @Header('Cache-Control', 'no-store')
  creatorPage(@Param('username') username: string) {
    return this.studio.publicStorefront(username);
  }

  @Get('r/products/:id')
  async product(@Param('id') id: string, @Res() response: Response) {
    const target = await this.studio.productClick(id);
    response.setHeader('Cache-Control', 'no-store');
    response.redirect(302, target);
  }

  /** A creator's own booking link, from a trip of theirs or one made from it. */
  @Get('r/creator-links/:id')
  async creatorLink(@Param('id') id: string, @Query('to') to: unknown, @Query('sig') sig: unknown, @Res() response: Response) {
    const target = await this.studio.linkClick(id, to, sig);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Robots-Tag', 'noindex, nofollow');
    response.redirect(302, target);
  }

  @Get('group-trips/:slug')
  @Header('Cache-Control', 'no-store')
  group(@Param('slug') slug: string) {
    return this.studio.publicGroup(slug);
  }

  @Post('group-trips/:slug/join')
  @UseGuards(UserGuard)
  join(@Req() request: AuthedRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.studio.join(request.user, slug, body);
  }
}

/** What each person packs for a trip: their own list. */
@Controller('plans/:id/packing')
@UseGuards(UserGuard)
export class PackingController {
  constructor(private readonly packing: PackingService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  view(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.packing.view(request.user, id);
  }

  @Post()
  add(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.packing.add(request.user, id, body);
  }

  @Post('copy')
  copy(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.packing.copy(request.user, id, body);
  }

  @Post('unpack')
  unpack(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.packing.unpack(request.user, id);
  }

  @Patch(':itemId')
  edit(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.packing.edit(request.user, id, itemId, body);
  }

  @Delete(':itemId')
  remove(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string) {
    return this.packing.remove(request.user, id, itemId);
  }
}

/** The people someone travels with. */
@Controller('me/travelers')
@UseGuards(UserGuard)
export class TravelersController {
  constructor(private readonly travelers: TravelersService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Req() request: AuthedRequest) {
    return this.travelers.list(request.user);
  }

  @Post()
  add(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.travelers.add(request.user, body);
  }

  @Put(':id')
  edit(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.travelers.edit(request.user, id, body);
  }

  @Delete(':id')
  remove(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.travelers.remove(request.user, id);
  }
}

@Controller('me/studio')
@UseGuards(UserGuard, CreatorGuard)
export class StudioController {
  constructor(private readonly studio: StudioService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  summary(@Req() request: AuthedRequest) {
    return this.studio.summary(request.user);
  }

  @Get('setup')
  @Header('Cache-Control', 'private, no-store')
  setup(@Req() request: AuthedRequest) {
    return this.studio.setup(request.user);
  }

  @Get('earnings')
  earnings(@Req() request: AuthedRequest) {
    return this.studio.earnings(request.user);
  }

  @Get('builder/presets')
  presets() {
    return this.studio.builderPresets();
  }

  @Get('builder/presets/:name')
  preset(@Param('name') name: string) {
    return this.studio.builderPreset(name);
  }

  @Get('builder/catalog')
  builderCatalog(@Query('place') place = '') {
    return this.studio.builderCatalog(place);
  }

  @Get('trips')
  trips(@Req() request: AuthedRequest) {
    return this.studio.myTemplates(request.user);
  }

  @Post('trips')
  createTrip(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.studio.createTemplate(request.user, body);
  }

  /** The same body as `POST /plans`: opens the planner on a new draft of the creator's. */
  @Post('trips/build')
  buildTrip(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.studio.build(request.user, body);
  }

  /** `{planId, story?, photos?}`: a trip they made themselves becomes a draft to sell. */
  @Post('trips/from-plan')
  tripFromPlan(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.studio.fromPlan(request.user, body);
  }

  /** `{planId}`: where the days of this trip are changed. Trips from before get theirs now. */
  @Post('trips/:id/plan')
  @HttpCode(200)
  tripPlan(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.studio.workOn(request.user, id);
  }

  @Post('trips/:id/publish')
  @HttpCode(200)
  publishTrip(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.studio.publish(request.user, id, body);
  }

  @Post('photo')
  photo(@Req() request: AuthedRequest, @Body() body: { dataUrl?: unknown } | undefined) {
    return this.studio.addProductPhoto(request.user, body?.dataUrl);
  }

  /** `{id?, kind, title, text, photos}`: something to read with the trip. Answers with the trip. */
  @Put('trips/:id/notes')
  saveNote(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.studio.saveNote(request.user, id, body);
  }

  @Delete('trips/:id/notes/:noteId')
  removeNote(@Req() request: AuthedRequest, @Param('id') id: string, @Param('noteId') noteId: string) {
    return this.studio.removeNote(request.user, id, noteId);
  }

  @Get('trips/:id')
  trip(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.studio.myTemplate(request.user, id);
  }

  @Patch('trips/:id')
  patchTrip(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.studio.patchTemplate(request.user, id, body);
  }

  @Get('groups')
  groups(@Req() request: AuthedRequest) {
    return this.studio.myGroups(request.user);
  }

  @Post('groups')
  createGroup(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.studio.createGroup(request.user, body);
  }

  @Get('groups/:id')
  group(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.studio.myGroup(request.user, id);
  }

  @Patch('groups/:id')
  patchGroup(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.studio.patchGroup(request.user, id, body);
  }

  @Get('products')
  products(@Req() request: AuthedRequest) {
    return this.studio.myProducts(request.user);
  }

  @Post('products')
  addProduct(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.studio.addProduct(request.user, body);
  }

  /** One photo at a time, before the group is saved. */
  @Post('products/photo')
  productPhoto(@Req() request: AuthedRequest, @Body() body: { dataUrl?: unknown } | undefined) {
    return this.studio.addProductPhoto(request.user, body?.dataUrl);
  }

  /** `{was, name, items: [{id?, title, description, url, photos}]}`: the group as it should be. */
  @Put('products/group')
  saveProductGroup(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.studio.saveProductGroup(request.user, body);
  }

  @Patch('products/:id')
  patchProduct(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.studio.patchProduct(request.user, id, body);
  }

  @Delete('products/:id')
  removeProduct(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.studio.removeProduct(request.user, id);
  }

  @Get('offers')
  offers(@Req() request: AuthedRequest) {
    return this.studio.myOffers(request.user);
  }

  @Post('offers/:id/accept')
  accept(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.studio.decideOffer(request.user, id, true);
  }

  @Post('offers/:id/decline')
  decline(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.studio.decideOffer(request.user, id, false);
  }

  @Get('storefront')
  layout(@Req() request: AuthedRequest) {
    return this.studio.layoutOf(request.user.id);
  }

  @Put('storefront')
  saveLayout(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.studio.saveLayout(request.user, body);
  }
}

/** A creator's short videos. */
@Controller('me/studio/videos')
@UseGuards(UserGuard, CreatorGuard)
export class StudioVideosController {
  constructor(private readonly videos: TripVideosService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  mine(@Req() request: AuthedRequest) {
    return this.videos.mine(request.user);
  }

  @Post()
  add(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.videos.add(request.user, body);
  }

  /** The file itself as the request body, `Content-Type: video/mp4`. */
  @Post('file')
  upload(@Req() request: AuthedRequest) {
    return this.videos.upload(request.user, request);
  }

  @Patch(':id')
  edit(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.videos.edit(request.user, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Req() request: AuthedRequest, @Param('id') id: string) {
    await this.videos.remove(request.user, id);
  }
}

@Controller('admin/trip-videos')
@UseGuards(AdminGuard)
export class TripVideosAdminController {
  constructor(private readonly videos: TripVideosService) {}

  @Get()
  all() {
    return this.videos.all();
  }

  /** `{hidden}` takes one off Home, `{promoted}` puts it first. */
  @Patch(':id')
  moderate(@Param('id') id: string, @Body() body: unknown) {
    return this.videos.moderate(id, body);
  }
}

@Controller('admin/trip-reviews')
@UseGuards(AdminGuard)
export class TripReviewsAdminController {
  constructor(private readonly reviews: TripReviews) {}

  @Get()
  all() {
    return this.reviews.all();
  }

  /** `{hidden}` takes one off the trip and out of its average. */
  @Patch(':id')
  hide(@Param('id') id: string, @Body() body: unknown) {
    return this.reviews.hide(id, body);
  }
}
