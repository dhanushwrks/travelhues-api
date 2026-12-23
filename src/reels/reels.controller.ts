import {
  BadRequestException,
  BadGatewayException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { UserGuard, type AuthedRequest } from '../auth/user.guard.js';
import { ReelsService } from './reels.service.js';

/** Reels and places people save for later: any signed-in user. */
@Controller()
export class ReelsController {
  private photoCache = new Map<string, { at: number; uri: string }>();

  constructor(private readonly reels: ReelsService) {}

  @Post('me/reels')
  @UseGuards(UserGuard)
  add(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.reels.add(request.user, body);
  }

  @Get('me/reels')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  list(@Req() request: AuthedRequest) {
    return this.reels.list(request.user);
  }

  @Get('me/reels/:id')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  one(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.reels.one(request.user, id);
  }

  @Post('me/reels/:id/save')
  @HttpCode(200)
  @UseGuards(UserGuard)
  save(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.reels.save(request.user, id, body);
  }

  @Delete('me/reels/:id')
  @HttpCode(204)
  @UseGuards(UserGuard)
  async remove(@Req() request: AuthedRequest, @Param('id') id: string) {
    await this.reels.removeReel(request.user, id);
  }

  @Get('me/saved/countries')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  countries(@Req() request: AuthedRequest) {
    return this.reels.countries(request.user);
  }

  @Get('me/saved/reels')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  savedReels(@Req() request: AuthedRequest, @Query('country') country?: string) {
    return this.reels.savedReels(request.user, country);
  }

  @Get('me/saved/places')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  savedPlaces(@Req() request: AuthedRequest, @Query('country') country?: string) {
    return this.reels.savedPlaces(request.user, country);
  }

  /** Any place for later: a stay, food, an activity or a sight. */
  @Post('me/saved/places')
  @HttpCode(200)
  @UseGuards(UserGuard)
  savePlace(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.reels.savePlace(request.user, body);
  }

  @Patch('me/saved/places/:id')
  @UseGuards(UserGuard)
  updatePlace(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.reels.updatePlace(request.user, id, body);
  }

  @Delete('me/saved/places/:id')
  @HttpCode(204)
  @UseGuards(UserGuard)
  async removePlace(@Req() request: AuthedRequest, @Param('id') id: string) {
    await this.reels.removePlace(request.user, id);
  }

  /** Sends the app to a Google place photo without exposing the server key. */
  @Get('places/photo')
  async photo(@Query('name') name: string | undefined, @Query('w') width: string | undefined, @Res() response: Response) {
    if (!name || !/^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(name)) throw new BadRequestException('Unknown photo');
    const w = Math.max(100, Math.min(1600, Number(width) || 800));
    const cacheKey = `${name}|${w}`;
    let hit = this.photoCache.get(cacheKey);
    if (!hit || Date.now() - hit.at > 12 * 60 * 60 * 1000) {
      const key = process.env.GOOGLE_MAPS_SERVER_KEY?.trim();
      if (!key) throw new ServiceUnavailableException('Maps are not set up yet');
      const result = await fetch(`https://places.googleapis.com/v1/${name}/media?maxWidthPx=${w}&skipHttpRedirect=true`, {
        headers: { 'x-goog-api-key': key },
        signal: AbortSignal.timeout(10_000),
      }).catch(() => null);
      const body = result?.ok ? ((await result.json()) as { photoUri?: string }) : null;
      if (!body?.photoUri) throw new BadGatewayException('That photo is not available');
      hit = { at: Date.now(), uri: body.photoUri };
      if (this.photoCache.size > 5000) this.photoCache.clear();
      this.photoCache.set(cacheKey, hit);
    }
    response.setHeader('Cache-Control', 'public, max-age=3600');
    response.redirect(302, hit.uri);
  }
}
