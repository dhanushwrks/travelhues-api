import { Injectable, OnModuleDestroy, type MessageEvent } from '@nestjs/common';
import { Observable, type Subscriber } from 'rxjs';

/** Proxies and phones drop a line that stays quiet, and the app takes a longer silence for a lost one. */
const PING_MS = 25_000;
/** After this the app connects again, which checks its sign-in again. */
const MAX_MS = 20 * 60_000;
/** Phones that lost their network leave lines open behind them, so the oldest goes. */
const maxEach = 6;

/**
 * Who has the app open, and what to tell them right now. Only in memory: this
 * is one process, and an app that was away loads everything again on `hello`.
 */
@Injectable()
export class LiveService implements OnModuleDestroy {
  private readonly lines = new Map<string, Set<Subscriber<MessageEvent>>>();

  /** One line for everything that happens to this person. */
  open(userId: string): Observable<MessageEvent> {
    return new Observable((line) => {
      const mine = this.lines.get(userId) ?? new Set();
      this.lines.set(userId, mine);
      mine.add(line);
      const ping = setInterval(() => line.next({ type: 'ping', data: {} }), PING_MS);
      const end = setTimeout(() => line.complete(), MAX_MS);
      ping.unref();
      end.unref();
      line.add(() => {
        clearInterval(ping);
        clearTimeout(end);
        mine.delete(line);
        if (!mine.size && this.lines.get(userId) === mine) this.lines.delete(userId);
      });
      line.next({ type: 'hello', data: {} });
      for (const old of [...mine].slice(0, -maxEach)) old.complete();
    });
  }

  /** [data] is only made when someone is there to get it. */
  send(userId: string, type: string, data: () => object) {
    const mine = this.lines.get(userId);
    if (!mine) return;
    const event = { type, data: data() };
    for (const line of mine) line.next(event);
  }

  onModuleDestroy() {
    for (const mine of this.lines.values()) for (const line of mine) line.complete();
  }
}
