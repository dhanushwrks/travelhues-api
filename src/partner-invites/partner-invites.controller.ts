import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AdminGuard } from '../admin/admin.guard.js';
import { RateLimit, clientAddress } from '../maps/rate-limit.js';
import { CallbacksService } from './callbacks.service.js';
import { InviteMailService } from './invite-mail.service.js';

@Controller('callback-requests')
export class CallbacksController {
  constructor(
    private readonly callbacks: CallbacksService,
    private readonly limit: RateLimit,
  ) {}

  @Post()
  @HttpCode(201)
  add(@Req() request: Request, @Body() body: unknown) {
    this.limit.take(`callback:${clientAddress(request)}`, 5, Date.now(), 'Too many tries. Wait a minute and send it again.');
    return this.callbacks.add(body);
  }
}

@Controller('admin')
@UseGuards(AdminGuard)
export class PartnerInvitesAdminController {
  constructor(
    private readonly callbacks: CallbacksService,
    private readonly mails: InviteMailService,
  ) {}

  @Post('invites/:token/send')
  @HttpCode(200)
  send(@Param('token') token: string, @Body() body: unknown) {
    return this.mails.sendAgain(token, body);
  }

  @Get('invite-mail/preview')
  preview(@Query('name') name?: string) {
    return this.mails.preview(name);
  }

  @Get('callback-requests')
  @Header('Cache-Control', 'private, no-store')
  all() {
    return this.callbacks.all();
  }

  @Post('callback-requests/:id/status')
  @HttpCode(200)
  status(@Param('id') id: string, @Body() body: unknown) {
    return this.callbacks.setStatus(id, body);
  }

  @Post('callback-requests/:id/unmask')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  unmask(@Param('id') id: string, @Body() body: unknown) {
    return this.callbacks.unmask(id, body);
  }
}
