import { Controller, Delete, HttpCode, Req, UseGuards } from '@nestjs/common';
import { UserGuard, type AuthedRequest } from '../auth/user.guard.js';
import { AccountRemovalService } from './account-removal.service.js';

@Controller()
export class AccountController {
  constructor(private readonly removal: AccountRemovalService) {}

  @Delete('me')
  @HttpCode(204)
  @UseGuards(UserGuard)
  async remove(@Req() request: AuthedRequest) {
    await this.removal.remove(request.user);
  }
}
