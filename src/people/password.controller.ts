import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { RateLimit, clientAddress } from '../maps/rate-limit.js';
import { PasswordResets } from './password-resets.js';

const slowDown = 'Too many tries. Wait a minute and try again';

/** Forgot password, for travellers and creators. */
@Controller('auth/password')
export class PasswordController {
  constructor(
    private readonly resets: PasswordResets,
    private readonly limit: RateLimit,
  ) {}

  /** `{email}`: emails a code when that address has an account. The answer is the same either way. */
  @Post('forgot')
  @HttpCode(200)
  forgot(@Req() request: Request, @Body() body: unknown) {
    this.limit.take(`password:${clientAddress(request)}`, 5, Date.now(), slowDown);
    return this.resets.ask(body);
  }

  /** `{email, code, password}`: sets the password and signs in, as `POST /auth/login` does. */
  @Post('reset')
  @HttpCode(200)
  reset(@Req() request: Request, @Body() body: unknown) {
    this.limit.take(`password-code:${clientAddress(request)}`, 10, Date.now(), slowDown);
    return this.resets.reset(body);
  }
}
