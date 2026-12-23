import { Body, Controller, Get, Header, HttpCode, NotFoundException, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AdminGuard } from '../admin/admin.guard.js';
import { OptionalUserGuard, type MaybeAuthedRequest } from '../auth/optional-user.guard.js';
import { clientAddress } from '../maps/rate-limit.js';
import { PartnersService } from './partners.service.js';
import { priceCardPage } from './price-card.js';

const robots = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|headless/i;

@Controller()
export class PartnersController {
  constructor(private readonly partners: PartnersService) {}

  /** The app: a tap on a partner button. */
  @Post('bookings/redirect')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  open(@Req() request: MaybeAuthedRequest, @Body() body: unknown) {
    return this.partners.open(body, request.user?.id ?? clientAddress(request), request.user?.id);
  }

  /** The website: an ordinary link that ends at the partner. Robots are not counted as people. */
  @Get('r/go/:partner')
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  async go(@Param('partner') partner: string, @Query() query: Record<string, unknown>, @Req() request: MaybeAuthedRequest, @Res() response: Response) {
    const { url } = await this.partners.open({ ...query, partner }, clientAddress(request), undefined, !robots.test(request.header('user-agent') ?? ''));
    response.redirect(302, url);
  }

  /** GetYourGuide's live price for one of our suggestions, shown inside the app. */
  @Get('partners/price-card/:tour')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=300')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  priceCard(@Param('tour') tour: string) {
    const page = priceCardPage(tour);
    if (!page) throw new NotFoundException('No price card for that');
    return page;
  }
}

@Controller('admin/partners')
@UseGuards(AdminGuard)
export class PartnersAdminController {
  constructor(private readonly partners: PartnersService) {}

  @Get()
  overview(@Query('days') days?: string) {
    return this.partners.overview(Number(days ?? 30));
  }

  @Get('commissions')
  commissions() {
    return this.partners.commissions();
  }

  @Post('commissions')
  @HttpCode(200)
  importCommissions(@Body() body: unknown) {
    return this.partners.importCommissions(body);
  }
}
