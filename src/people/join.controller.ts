import { Body, Controller, Get, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { RateLimit, clientAddress } from '../maps/rate-limit.js';
import { PeopleService } from './people.service.js';

/** A creator with an invite link, before they have an account. */
@Controller('invites')
export class JoinController {
  constructor(
    private readonly people: PeopleService,
    private readonly limit: RateLimit,
  ) {}

  @Get(':token')
  @Header('Cache-Control', 'private, no-store')
  invite(@Param('token') token: string) {
    return this.people.previewInvite(token);
  }

  @Post(':token/email')
  @HttpCode(200)
  email(@Req() request: Request, @Param('token') token: string, @Body() body: unknown) {
    this.slow(request, 'email', 10);
    return this.people.checkEmail(token, body);
  }

  @Post(':token/email/check')
  @HttpCode(200)
  code(@Req() request: Request, @Param('token') token: string, @Body() body: unknown) {
    this.slow(request, 'code', 10);
    return this.people.checkEmailCode(token, body);
  }

  @Get(':token/handles/:handle')
  handle(@Req() request: Request, @Param('token') token: string, @Param('handle') handle: string) {
    this.slow(request, 'handle', 60);
    return this.people.handleFree(token, handle);
  }

  @Post(':token/youtube')
  @HttpCode(200)
  youtube(@Req() request: Request, @Param('token') token: string, @Body() body: unknown) {
    this.slow(request, 'youtube', 6);
    return this.people.readYoutube(token, body);
  }

  @Post(':token/instagram')
  @HttpCode(200)
  instagram(@Req() request: Request, @Param('token') token: string) {
    this.slow(request, 'instagram', 10);
    return this.people.instagramLogin(token);
  }

  @Post('instagram/finish')
  @HttpCode(200)
  finish(@Req() request: Request, @Body() body: unknown) {
    // The website's server asks this one, for everybody.
    this.slow(request, 'finish', 60);
    return this.people.finishInstagram(body);
  }

  @Post(':token/redeem')
  @HttpCode(201)
  redeem(@Req() request: Request, @Param('token') token: string, @Body() body: unknown) {
    this.slow(request, 'redeem', 10);
    return this.people.redeemInvite(token, body);
  }

  private slow(request: Request, what: string, times: number) {
    this.limit.take(`join:${what}:${clientAddress(request)}`, times, Date.now(), 'Too many tries. Wait a minute and try again');
  }
}
