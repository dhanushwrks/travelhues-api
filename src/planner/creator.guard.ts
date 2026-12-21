import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthedRequest } from '../auth/user.guard.js';

/** Runs after UserGuard: only creator (tcc) accounts reach the studio. */
@Injectable()
export class CreatorGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    if (request.user?.role !== 'tcc') throw new ForbiddenException('The studio is for creator accounts');
    return true;
  }
}
