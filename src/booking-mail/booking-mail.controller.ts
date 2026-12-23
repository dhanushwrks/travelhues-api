import { Body, Controller, Delete, Get, HttpCode, Param, PayloadTooLargeException, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AdminGuard } from '../admin/admin.guard.js';
import { UserGuard, type AuthedRequest } from '../auth/user.guard.js';
import { BookingMailService, maxMailBytes } from './booking-mail.service.js';

/** Where the mail program in `cloudflare/booking-mail` hands over each email, as it arrived. */
@Controller('inbound/booking-emails')
export class BookingMailController {
  constructor(private readonly mail: BookingMailService) {}

  @Post()
  @HttpCode(200)
  async receive(@Req() request: Request) {
    const delivery = { time: request.header('x-mail-time') ?? '', checks: request.header('x-mail-checks') ?? '', signature: request.header('x-mail-signature') ?? '' };
    // Before the body is taken in, so strangers cannot fill the memory.
    this.mail.assertOpen(delivery);
    await this.mail.receive(await readBody(request), delivery);
    return { ok: true };
  }
}

@Controller('me/found-bookings')
@UseGuards(UserGuard)
export class FoundBookingsController {
  constructor(private readonly mail: BookingMailService) {}

  @Get()
  list(@Req() request: AuthedRequest) {
    return this.mail.list(request.user);
  }

  /** Forgets an address they had proven. */
  @Delete('senders/:address')
  forget(@Req() request: AuthedRequest, @Param('address') address: string) {
    return this.mail.forget(request.user, address);
  }

  /** `planId`: the same email, with its days worked out for another trip. */
  @Get(':id')
  one(@Req() request: AuthedRequest, @Param('id') id: string, @Query('planId') planId?: string) {
    return this.mail.one(request.user, id, planId);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  confirm(@Req() request: AuthedRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.mail.confirm(request.user, id, body);
  }

  @Delete(':id')
  dismiss(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.mail.dismiss(request.user, id);
  }

  /** After an undo: puts it back among the ones to confirm. */
  @Post(':id/reopen')
  @HttpCode(200)
  reopen(@Req() request: AuthedRequest, @Param('id') id: string) {
    return this.mail.reopen(request.user, id);
  }
}

@Controller('admin/booking-emails')
@UseGuards(AdminGuard)
export class BookingMailAdminController {
  constructor(private readonly mail: BookingMailService) {}

  /** Counts only, never who or what. */
  @Get()
  health() {
    return this.mail.health();
  }
}

async function readBody(request: Request) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxMailBytes) throw new PayloadTooLargeException('That email is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
