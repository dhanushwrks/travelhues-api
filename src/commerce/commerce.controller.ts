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
  Sse,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AdminGuard } from '../admin/admin.guard.js';
import { OptionalUserGuard, type MaybeAuthedRequest } from '../auth/optional-user.guard.js';
import { TccGuard } from '../auth/tcc.guard.js';
import { UserGuard, type AuthedRequest } from '../auth/user.guard.js';
import { oneOf } from './commerce.parse.js';
import { serviceKinds } from './commerce.types.js';
import { CreatorsService } from './creators.service.js';
import { ExtractionsService } from './extractions.service.js';
import { KitsService } from './kits.service.js';
import { OrdersService } from './orders.service.js';
import { SharesService } from './shares.service.js';

/** Traveler-facing and public commerce routes. */
@Controller()
export class CommerceController {
  constructor(
    private readonly creators: CreatorsService,
    private readonly orders: OrdersService,
    private readonly kits: KitsService,
  ) {}

  @Get('commerce/settings')
  settings() {
    return this.creators.settingsView();
  }

  @Get('creators/:username/storefront')
  @UseGuards(OptionalUserGuard)
  @Header('Cache-Control', 'private, no-store')
  storefront(@Param('username') username: string, @Req() request: MaybeAuthedRequest) {
    return this.creators.storefrontFor(username, request.user?.id);
  }

  @Get('creators/:username/slots')
  @Header('Cache-Control', 'no-store')
  slots(@Param('username') username: string, @Query('days') days?: string) {
    const creator = this.creators.creatorByUsername(username);
    return this.creators.slots(creator.id, { days: days ? Math.max(1, Math.min(90, Number(days) || 21)) : undefined });
  }

  // Orders (buyer)
  @Post('orders')
  @UseGuards(UserGuard)
  createOrder(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.orders.create(request.user, body);
  }

  @Post('payments/mock/:orderId/confirm')
  @HttpCode(200)
  @UseGuards(UserGuard)
  confirmMock(@Req() request: AuthedRequest, @Param('orderId') orderId: string, @Body() body: unknown) {
    return this.orders.confirmMock(request.user, orderId, body);
  }

  @Get('me/orders')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  myOrders(@Req() request: AuthedRequest) {
    return this.orders.mine(request.user);
  }

  /**
   * Stays open. Events: `hello` (load everything again), `message {order, message}`,
   * `order {order}`, `typing {orderId}` and `ping`.
   */
  @Sse('me/orders/live')
  @UseGuards(UserGuard)
  live(@Req() request: AuthedRequest) {
    return this.orders.watch(request.user);
  }

  @Post('orders/:id/typing')
  @HttpCode(204)
  @UseGuards(UserGuard)
  typing(@Req() request: AuthedRequest, @Param('id') id: string) {
    this.orders.typing(request.user, id);
  }

  @Post('orders/:id/seen')
  @HttpCode(204)
  @UseGuards(UserGuard)
  seen(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.orders.seen(request.user, id);
  }

  @Get('orders/:id')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  order(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.orders.one(request.user, id);
  }

  @Post('orders/:id/cancel')
  @HttpCode(200)
  @UseGuards(UserGuard)
  cancel(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.orders.cancelPending(request.user, id);
  }

  @Post('orders/:id/complete')
  @HttpCode(200)
  @UseGuards(UserGuard)
  complete(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.orders.complete(request.user, id);
  }

  @Get('orders/:id/messages')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  messages(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.orders.messages(request.user, id);
  }

  @Post('orders/:id/messages')
  @UseGuards(UserGuard)
  postMessage(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.postMessage(request.user, id, body);
  }

  /** The file is the body. Its type is `Content-Type`, its name `X-File-Name`, percent-encoded. */
  @Post('orders/:id/files')
  @UseGuards(UserGuard)
  sendFile(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.orders.sendFile(request.user, id, request);
  }

  @Delete('orders/:id/files/:fileId')
  @HttpCode(204)
  @UseGuards(UserGuard)
  removeFile(@Req() request: AuthedRequest, @Param('id') id: string, @Param('fileId') fileId: string) {
    return this.orders.removeFile(request.user, id, fileId);
  }

  @Get('orders/:id/files/:fileId/link')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  fileLink(@Req() request: AuthedRequest, @Param('id') id: string, @Param('fileId') fileId: string) {
    return this.orders.fileLink(request.user, id, fileId);
  }

  /** Opened from the signed link above, so it needs no bearer token. */
  @Get('order-files/:id')
  async openFile(@Param('id') id: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res({ passthrough: true }) response: Response) {
    const file = await this.orders.openFile(id, exp, sig);
    response.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(file.stream, { length: file.size });
  }

  // Kits (traveler)
  @Get('kits/:id')
  @UseGuards(OptionalUserGuard)
  @Header('Cache-Control', 'private, no-store')
  kit(@Param('id') id: string, @Req() request: MaybeAuthedRequest) {
    return this.kits.publicKit(id, request.user?.id);
  }

  @Get('r/kits/items/:id')
  @UseGuards(OptionalUserGuard)
  async kitRedirect(@Param('id') id: string, @Req() request: MaybeAuthedRequest, @Res() response: Response) {
    const target = await this.kits.clickThrough(id, request.user?.id);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
    response.redirect(302, target);
  }

  // Packing list on a trip
  @Get('trips/:slug/packing')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  packing(@Req() request: AuthedRequest, @Param('slug') slug: string) {
    return this.kits.packing(request.user, slug);
  }

  @Post('trips/:slug/packing')
  @UseGuards(UserGuard)
  addPacking(@Req() request: AuthedRequest, @Param('slug') slug: string, @Body() body: unknown) {
    return this.kits.addPacking(request.user, slug, body);
  }

  @Post('trips/:slug/packing/from-kit/:kitId')
  @UseGuards(UserGuard)
  addKit(@Req() request: AuthedRequest, @Param('slug') slug: string, @Param('kitId') kitId: string) {
    return this.kits.addKitToPacking(request.user, slug, kitId);
  }

  @Patch('trips/:slug/packing/:id')
  @UseGuards(UserGuard)
  updatePacking(@Req() request: AuthedRequest, @Param('slug') slug: string, @Param('id') id: string, @Body() body: unknown) {
    return this.kits.updatePacking(request.user, slug, id, body);
  }

  @Delete('trips/:slug/packing/:id')
  @HttpCode(204)
  @UseGuards(UserGuard)
  async removePacking(@Req() request: AuthedRequest, @Param('slug') slug: string, @Param('id') id: string) {
    await this.kits.removePacking(request.user, slug, id);
  }
}

/** Creator studio routes. Signed-in creators only. */
@Controller('me')
@UseGuards(UserGuard, TccGuard)
export class CreatorStudioController {
  constructor(
    private readonly creators: CreatorsService,
    private readonly orders: OrdersService,
    private readonly kits: KitsService,
    private readonly extractions: ExtractionsService,
  ) {}

  @Get('creator/settings')
  @Header('Cache-Control', 'private, no-store')
  settings(@Req() request: AuthedRequest) {
    return this.creators.myCreatorSettings(request.user);
  }

  @Patch('creator/settings')
  patchSettings(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.creators.patchCreatorSettings(request.user, body);
  }

  @Get('creator/dashboard')
  @Header('Cache-Control', 'private, no-store')
  dashboard(@Req() request: AuthedRequest) {
    const user = request.user;
    const earnings = this.orders.earnings(user);
    const services = this.creators.myServices(user);
    const availability = this.creators.myAvailability(user);
    const kits = this.kits.mine(user);
    const settings = this.creators.creatorSettings(user.id);
    return {
      status: settings.status,
      last7Days: {
        ...earnings.last7Days,
        kitClicks: kits.reduce((sum, kit) => sum + kit.stats.clicks, 0),
      },
      availableInr: earnings.availableInr,
      needsYou: this.orders.needsYou(user.id),
      drafts: this.extractions.drafts(user.id),
      setup: [
        { key: 'services', done: services.some((item) => item.enabled) },
        { key: 'availability', done: !services.find((item) => item.kind === 'call')?.enabled || availability.weeklyCallEstimate > 0 },
        { key: 'storefront', done: settings.storefront.length > 0 },
        { key: 'first_itinerary', done: this.creators.storefrontFor(user.username, user.id).stories.length > 0 },
        { key: 'kit', done: kits.some((kit) => kit.status === 'published') },
      ],
    };
  }

  @Get('services')
  @Header('Cache-Control', 'private, no-store')
  services(@Req() request: AuthedRequest) {
    return this.creators.myServices(request.user);
  }

  @Put('services/:kind')
  putService(@Req() request: AuthedRequest, @Param('kind') kind: string, @Body() body: unknown) {
    return this.creators.putService(request.user, kind, body);
  }

  @Get('pricing/suggestions')
  suggestions(@Req() request: AuthedRequest, @Query('kind') kind?: string) {
    const kinds = kind ? [oneOf(kind, serviceKinds, 'Service')] : serviceKinds;
    return kinds.map((item) => ({ kind: item, ...this.creators.suggestion(request.user.id, item) }));
  }

  @Get('availability')
  @Header('Cache-Control', 'private, no-store')
  availability(@Req() request: AuthedRequest) {
    return this.creators.myAvailability(request.user);
  }

  @Put('availability')
  putAvailability(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.creators.putAvailability(request.user, body);
  }

  @Post('availability/blocks')
  addBlock(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.creators.addBlock(request.user, body);
  }

  @Delete('availability/blocks/:id')
  @HttpCode(204)
  async removeBlock(@Req() request: AuthedRequest, @Param('id') id: string) {
    await this.creators.removeBlock(request.user, id);
  }

  @Get('slots')
  @Header('Cache-Control', 'no-store')
  mySlots(@Req() request: AuthedRequest) {
    return this.creators.slots(request.user.id);
  }

  @Put('storefront')
  putStorefront(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.creators.putStorefront(request.user, body);
  }

  @Get('creator/orders')
  @Header('Cache-Control', 'private, no-store')
  creatorOrders(@Req() request: AuthedRequest, @Query('kind') kind?: string, @Query('status') status?: string) {
    return this.orders.creatorOrders(request.user, { kind, status });
  }

  @Post('creator/orders/:id/accept')
  @HttpCode(200)
  accept(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.orders.accept(request.user, id);
  }

  @Post('creator/orders/:id/decline')
  @HttpCode(200)
  decline(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.decline(request.user, id, body);
  }

  @Post('creator/orders/:id/ask-files')
  @HttpCode(200)
  askForFiles(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.askForFiles(request.user, id, body);
  }

  @Post('creator/orders/:id/deliver')
  @HttpCode(200)
  deliver(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.deliver(request.user, id, body);
  }

  @Put('creator/orders/:id/meeting-link')
  meetingLink(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.orders.setMeetingLink(request.user, id, body);
  }

  @Get('creator/earnings')
  @Header('Cache-Control', 'private, no-store')
  earnings(@Req() request: AuthedRequest) {
    return this.orders.earnings(request.user);
  }

  // Kits
  @Get('kits')
  @Header('Cache-Control', 'private, no-store')
  myKits(@Req() request: AuthedRequest) {
    return this.kits.mine(request.user);
  }

  @Post('kits')
  createKit(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.kits.create(request.user, body);
  }

  @Get('kits/:id')
  @Header('Cache-Control', 'private, no-store')
  myKit(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.kits.one(request.user, id);
  }

  @Patch('kits/:id')
  updateKit(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.kits.update(request.user, id, body);
  }

  @Delete('kits/:id')
  @HttpCode(204)
  async archiveKit(@Req() request: AuthedRequest, @Param('id') id: string) {
    await this.kits.archive(request.user, id);
  }

  @Post('kits/:id/publish')
  @HttpCode(200)
  publishKit(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.kits.publish(request.user, id, body);
  }

  @Post('kits/:id/items')
  addItem(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.kits.addItem(request.user, id, body);
  }

  @Patch('kits/:id/items/:itemId')
  updateItem(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string, @Body() body: unknown) {
    return this.kits.updateItem(request.user, id, itemId, body);
  }

  @Delete('kits/:id/items/:itemId')
  @HttpCode(204)
  async removeItem(@Req() request: AuthedRequest, @Param('id') id: string, @Param('itemId') itemId: string) {
    await this.kits.removeItem(request.user, id, itemId);
  }

  // Reel extraction
  @Get('extractions')
  @Header('Cache-Control', 'private, no-store')
  myExtractions(@Req() request: AuthedRequest) {
    return this.extractions.mine(request.user);
  }

  @Post('extractions')
  createExtraction(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.extractions.create(request.user, body);
  }

  @Get('extractions/:id')
  @Header('Cache-Control', 'private, no-store')
  extraction(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.extractions.one(request.user, id);
  }

  @Patch('extractions/:id/draft')
  saveDraft(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.extractions.saveDraft(request.user, id, body);
  }

  @Post('extractions/:id/published')
  @HttpCode(200)
  published(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.extractions.markPublished(request.user, id, body);
  }

  @Post('extractions/:id/story')
  buildStory(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.extractions.buildStory(request.user, id, body);
  }

  @Delete('extractions/:id')
  @HttpCode(204)
  async discard(@Req() request: AuthedRequest, @Param('id') id: string) {
    await this.extractions.discard(request.user, id);
  }
}

/** Admin token routes: fees, creators' shares, price bands, invite prefill, payouts, extractor worker. */
@Controller()
@UseGuards(AdminGuard)
export class CommerceAdminController {
  constructor(
    private readonly creators: CreatorsService,
    private readonly orders: OrdersService,
    private readonly extractions: ExtractionsService,
    private readonly shares: SharesService,
  ) {}

  @Get('admin/commerce/settings')
  @Header('Cache-Control', 'private, no-store')
  settings() {
    return this.shares.settings();
  }

  @Put('admin/commerce/settings')
  putSettings(@Body() body: unknown) {
    return this.shares.updateSettings(body);
  }

  @Get('admin/creators/:id/share')
  @Header('Cache-Control', 'private, no-store')
  share(@Param('id') id: string) {
    return this.shares.share(id);
  }

  @Put('admin/creators/:id/share')
  setShare(@Param('id') id: string, @Body() body: unknown) {
    return this.shares.setShare(id, body);
  }

  @Delete('admin/creators/:id/share')
  endShare(@Param('id') id: string) {
    return this.shares.endShare(id);
  }

  @Get('admin/founding-creators')
  @Header('Cache-Control', 'private, no-store')
  foundingCreators() {
    return this.shares.foundingCreators();
  }

  @Get('admin/price-bands')
  bands() {
    return this.creators.bandsView();
  }

  @Put('admin/price-bands')
  putBands(@Body() body: unknown) {
    return this.creators.replaceBands(body);
  }

  @Put('admin/creators/:id/follower-band')
  followerBand(@Param('id') id: string, @Body() body: unknown) {
    return this.creators.setFollowerBand(id, body);
  }

  @Put('admin/invites/:token/prefill')
  prefill(@Param('token') token: string, @Body() body: unknown) {
    return this.creators.setPrefill(token, body);
  }

  @Post('admin/payouts/run')
  @HttpCode(200)
  payouts() {
    return this.orders.runPayouts();
  }

  @Post('internal/extractions/claim')
  @HttpCode(200)
  async claim() {
    return { job: await this.extractions.claim() };
  }

  @Post('internal/extractions/:id/report')
  @HttpCode(200)
  report(@Param('id') id: string, @Body() body: unknown) {
    return this.extractions.report(id, body);
  }
}
