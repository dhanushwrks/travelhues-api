import { Controller, Get, Header, Req, UseGuards } from '@nestjs/common';
import { TccGuard } from '../auth/tcc.guard.js';
import { UserGuard, type AuthedRequest } from '../auth/user.guard.js';
import { GlimpsesService } from './glimpses.service.js';

@Controller('me/glimpses')
export class MyGlimpsesController {
  constructor(private readonly glimpses: GlimpsesService) {}

  @Get()
  @UseGuards(UserGuard, TccGuard)
  @Header('Cache-Control', 'private, no-store')
  list(@Req() request: AuthedRequest) {
    return this.glimpses.listMine(request.user);
  }
}
