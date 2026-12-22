import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { Request } from 'express';

const WINDOW_MS = 60_000;

/** Per-minute counter held in memory. The API runs as one process. */
@Injectable()
export class RateLimit {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  take(key: string, limit: number, now = Date.now(), message = 'Too many map requests. Try again in a minute.') {
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      if (this.hits.size > 5_000) this.prune(now);
      this.hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
      return;
    }
    if (entry.count >= limit) {
      throw new HttpException(
        message,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    entry.count += 1;
  }

  private prune(now: number) {
    for (const [key, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(key);
    }
  }
}

/**
 * The caller's address. Caddy proxies from the same box, so the forwarded
 * header is only believed when the connection comes from loopback.
 */
export function clientAddress(request: Request) {
  const direct = request.socket.remoteAddress ?? '';
  const local = direct === '127.0.0.1' || direct === '::1' || direct === '::ffff:127.0.0.1';
  const forwarded = request.header('x-forwarded-for')?.split(',').at(-1)?.trim();
  return local && forwarded ? forwarded : direct;
}
