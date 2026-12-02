import { Body, Controller, Get, Header, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { OptionalUserGuard, type MaybeAuthedRequest } from '../auth/optional-user.guard.js';
import { parseNearbyQuery } from './listings.parse.js';
import { ListingsService } from './listings.service.js';

@Controller()
export class ListingsController {
  constructor(private readonly listings: ListingsService) {}

  /** Published stays and activities close to a point, closest and most similar first. */
  @Get('listings/nearby')
  @Header('Cache-Control', 'public, max-age=60')
  nearby(@Query() query: Record<string, string | undefined>) {
    return this.listings.nearby(parseNearbyQuery(query));
  }

  @Post('listings/events')
  @UseGuards(OptionalUserGuard)
  events(@Req() request: MaybeAuthedRequest, @Body() body: unknown) {
    return this.listings.recordEvents(request.user, body);
  }

  @Get('r/listings/:id/book')
  @UseGuards(OptionalUserGuard)
  book(
    @Param('id') id: string,
    @Query('spot') spot: string | undefined,
    @Query('s') surface: string | undefined,
    @Req() request: MaybeAuthedRequest,
    @Res() response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    response.redirect(302, this.listings.bookRedirect(id, request.user, spot, surface));
  }
}
