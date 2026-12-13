import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { OptionalUserGuard, type MaybeAuthedRequest } from '../auth/optional-user.guard.js';
import { UserGuard, type AuthedRequest } from '../auth/user.guard.js';
import { parsePlaceId, parseRoute, parseSearch } from './maps.parse.js';
import { MapsService } from './maps.service.js';
import { clientAddress, RateLimit } from './rate-limit.js';

@Controller('maps')
export class MapsController {
  constructor(
    private readonly maps: MapsService,
    private readonly limit: RateLimit,
  ) {}

  @Get('places')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  search(
    @Req() request: AuthedRequest,
    @Query('input') input?: string,
    @Query('countries') countries?: string,
  ) {
    const query = parseSearch(input, countries);
    this.limit.take(`places:${request.user.id}`, 90);
    return this.maps.search(query.text, query.codes);
  }

  @Get('places/:id')
  @UseGuards(UserGuard)
  @Header('Cache-Control', 'private, no-store')
  place(@Req() request: AuthedRequest, @Param('id') id: string) {
    const placeId = parsePlaceId(id);
    this.limit.take(`places:${request.user.id}`, 90);
    return this.maps.place(placeId);
  }

  /** Open to guests because public plan pages draw the route. */
  @Post('route')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  route(@Req() request: MaybeAuthedRequest, @Body() body: unknown) {
    const { points, travelMode } = parseRoute(body);
    if (request.user) this.limit.take(`route:${request.user.id}`, 60);
    else this.limit.take(`route:${clientAddress(request)}`, 20);
    return this.maps.route(points, travelMode);
  }
}
