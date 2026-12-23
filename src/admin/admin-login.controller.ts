import { Body, Controller, HttpCode, Post, Req, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { RateLimit, clientAddress } from '../maps/rate-limit.js';
import { canSignIn, newSession, passwordOk } from './admin-session.js';

const triesPerMinute = 5;

@Controller('admin/login')
export class AdminLoginController {
  private readonly limit = new RateLimit();

  @Post()
  @HttpCode(200)
  async login(@Req() request: Request, @Body() body: unknown) {
    this.limit.take(clientAddress(request), triesPerMinute, Date.now(), 'Too many tries. Wait a minute and try again.');
    if (!canSignIn()) throw new ServiceUnavailableException('Sign-in is not set up on the server yet');
    const { email, password } = (body ?? {}) as { email?: unknown; password?: unknown };
    const typed = typeof email === 'string' && typeof password === 'string' && email.length <= 200 && password.length <= 200;
    if (!typed || !(await passwordOk(email, password))) throw new UnauthorizedException('That email or password is not right');
    return newSession();
  }
}
