import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { OptionalUserGuard, type MaybeAuthedRequest } from '../auth/optional-user.guard.js';
import { clientAddress, RateLimit } from '../maps/rate-limit.js';
import { GuideSearch } from './guide-search.js';
import { PlacesService } from './places.service.js';
import { StatesService } from './states.js';

const who = (request: MaybeAuthedRequest) => request.user?.id ?? clientAddress(request);

/** Pages about countries, the states of India and places, for everyone. */
@Controller('planner/guide')
export class PlacesController {
  constructor(
    private readonly places: PlacesService,
    private readonly india: StatesService,
    private readonly search: GuideSearch,
    private readonly limit: RateLimit,
  ) {}

  /** Pages and trips by what they are about: "quiet beaches". */
  @Get('search')
  @Header('Cache-Control', 'public, max-age=600')
  find(@Query('q') q: unknown, @Req() request: MaybeAuthedRequest) {
    this.limit.take(`guide-search:${clientAddress(request)}`, 30, Date.now(), 'Too many searches. Try again in a minute.');
    return this.search.find(typeof q === 'string' ? q : '');
  }

  @Get('places')
  @Header('Cache-Control', 'public, max-age=600')
  list() {
    return this.places.list();
  }

  @Get('places/:id')
  @Header('Cache-Control', 'public, max-age=600')
  place(@Param('id') id: string) {
    return this.places.place(id);
  }

  @Get('countries/:id')
  @Header('Cache-Control', 'public, max-age=600')
  country(@Param('id') id: string) {
    return this.places.country(id);
  }

  @Get('states')
  @Header('Cache-Control', 'public, max-age=600')
  states() {
    return this.india.list();
  }

  @Get('states/:id')
  @Header('Cache-Control', 'public, max-age=600')
  state(@Param('id') id: string) {
    return this.india.state(id);
  }

  @Get('india/places')
  @Header('Cache-Control', 'public, max-age=600')
  indiaPlaces() {
    return this.india.places();
  }

  @Post('states/:id/ask')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  askState(@Param('id') id: string, @Body() body: unknown, @Req() request: MaybeAuthedRequest) {
    return this.places.ask('state', id, body, who(request));
  }

  @Post('places/:id/ask')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  askPlace(@Param('id') id: string, @Body() body: unknown, @Req() request: MaybeAuthedRequest) {
    return this.places.ask('place', id, body, who(request));
  }

  @Post('countries/:id/ask')
  @HttpCode(200)
  @UseGuards(OptionalUserGuard)
  askCountry(@Param('id') id: string, @Body() body: unknown, @Req() request: MaybeAuthedRequest) {
    return this.places.ask('country', id, body, who(request));
  }
}
