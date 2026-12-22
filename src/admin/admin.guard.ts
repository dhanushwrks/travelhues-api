import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { same, sessionOk } from './admin-session.js';

/** Someone signed in with the admin password, or a script with `ADMIN_TOKEN`. */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const key = process.env.ADMIN_TOKEN ?? '';
    const header = context.switchToHttp().getRequest<Request>().header('authorization') ?? '';
    const provided = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (provided && ((key && same(provided, key)) || sessionOk(provided))) return true;
    throw new UnauthorizedException('Sign in to the admin site again');
  }
}
