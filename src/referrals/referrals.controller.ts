import { Body, Controller, Get, Header, Param, Post, Req, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../admin/admin.guard.js';
import { UserGuard, type AuthedRequest } from '../auth/user.guard.js';
import { ReferralsService } from './referrals.service.js';

@Controller('me/referrals')
@UseGuards(UserGuard)
export class ReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  mine(@Req() request: AuthedRequest) {
    return this.referrals.mine(request.user);
  }

  @Post()
  add(@Req() request: AuthedRequest, @Body() body: unknown) {
    return this.referrals.add(request.user, body);
  }
}

@Controller('admin/referrals')
@UseGuards(AdminGuard)
export class ReferralsAdminController {
  constructor(private readonly referrals: ReferralsService) {}

  @Get()
  all() {
    return this.referrals.all();
  }

  @Post(':id/status')
  status(@Param('id') id: string, @Body() body: unknown) {
    return this.referrals.setStatus(id, body);
  }
}
