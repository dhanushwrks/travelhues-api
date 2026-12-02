import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { UserGuard, type AuthedRequest } from '../auth/user.guard.js';
import { PurchasesService } from './purchases.service.js';

@Controller()
@UseGuards(UserGuard)
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Post('purchases')
  purchase(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.purchases.purchase(request.user, body);
  }

  @Get('me/purchases')
  list(@Req() request: AuthedRequest) {
    return this.purchases.list(request.user);
  }
}
