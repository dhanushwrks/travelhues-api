import { Body, Controller, Get, Header, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { UserGuard, type AuthedRequest } from '../auth/user.guard.js';
import { NotificationsService } from './notifications.service.js';

@Controller('me/notifications')
@UseGuards(UserGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Req() request: AuthedRequest) {
    return this.notifications.list(request.user.id);
  }

  @Post('read')
  @HttpCode(200)
  read(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.notifications.read(request.user.id, body);
  }
}
