import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PlannerStore } from '../planner/planner.store.js';
import { StoreService } from '../store/store.service.js';
import type { Notification, NotificationKind } from './notifications.types.js';

const dayMs = 86_400_000;
const keepDays = 60;
/** The oldest go first. */
const maxEach = 100;

export type News = {
  kind: NotificationKind;
  topic: string;
  /** No codes, prices or message text: the same words go on a lock screen later. */
  title: string;
  body?: string;
  go: string;
  actorId?: string;
  /** Said once for this key, however often it is told. */
  once?: string;
  /** Joins an unread one from the same person about the same thing, and says it for `count` of them. */
  joined?: (count: number) => { title?: string; body?: string };
};

/** The inbox behind the bell. Everything that tells someone something goes through `tell`. */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly planner: PlannerStore,
    private readonly store: StoreService,
  ) {}

  /** What to call someone in a line: their first name. */
  nameOf(userId: string) {
    return this.store.getProfiles().find((row) => row.id === userId)?.displayName.trim().split(/\s+/)[0] || 'Someone';
  }

  /** Never fails: what happened has happened, whether or not we could tell. Nobody is told what they did themselves. */
  tell(to: string | string[], news: News): Promise<void> {
    const people = [...new Set([to].flat())].filter((id) => id && id !== news.actorId);
    return this.run(async () => {
      const gone = new Set(this.store.getProfiles().filter((row) => row.deletedAt).map((row) => row.id));
      const rows = people.filter((id) => !gone.has(id)).flatMap((id) => this.rowFor(id, news) ?? []);
      if (!rows.length) return;
      await this.planner.put('notifications', rows);
      for (const { userId } of rows) {
        const extra = new Set(this.of(userId).slice(maxEach).map((row) => row.id));
        if (extra.size) await this.planner.remove('notifications', (row) => extra.has(row.id));
      }
    });
  }

  private rowFor(userId: string, news: News): Notification | null {
    const { kind, topic, go, joined } = news;
    const actorId = news.actorId ?? null;
    if (news.once && this.planner.find('notifications', (row) => row.userId === userId && row.onceKey === news.once)) return null;
    const old = joined && this.planner.find('notifications', (row) => row.userId === userId && row.kind === kind && row.topic === topic && row.actorId === actorId && !row.readAt);
    const count = (old?.count ?? 0) + 1;
    const now = new Date().toISOString();
    const said = { title: news.title, body: news.body ?? '', ...(old ? joined(count) : {}) };
    return {
      id: old?.id ?? randomUUID(), userId, kind, topic, onceKey: news.once ?? '', actorId, go, count,
      title: short(said.title, 160), body: short(said.body, 300), readAt: null, createdAt: old?.createdAt ?? now, updatedAt: now,
    };
  }

  /** Newest first. */
  private of(userId: string) {
    return this.planner.filter('notifications', (row) => row.userId === userId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  list(userId: string) {
    const rows = this.of(userId);
    const people = new Map(this.store.getProfiles().map((row) => [row.id, row]));
    return {
      unread: rows.filter((row) => !row.readAt).length,
      items: rows.map((row) => {
        const by = row.actorId ? people.get(row.actorId) : undefined;
        return { id: row.id, kind: row.kind, topic: row.topic, title: row.title, body: row.body, go: row.go, by: by ? { name: by.displayName, avatarUrl: by.avatarUrl } : null, read: !!row.readAt, at: row.updatedAt };
      }),
    };
  }

  /** `{ all: true }`, `{ id }`, or `{ topic }` when they opened what it is about. */
  async read(userId: string, body: unknown) {
    const { all, id, topic } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    if (all !== true && (typeof id !== 'string' || !id) && (typeof topic !== 'string' || !topic)) throw new BadRequestException('Say what was read');
    await this.mark((row) => row.userId === userId && (all === true || row.id === id || (!!topic && row.topic === topic)));
    return this.list(userId);
  }

  /** It is dealt with: nobody has to look at it any more. */
  settle(userId: string, topic: string): Promise<void> {
    return this.run(() => this.mark((row) => row.userId === userId && row.topic === topic));
  }

  /** What it was about is not there any more. */
  drop(match: (row: Notification) => boolean): Promise<void> {
    return this.run(() => this.planner.remove('notifications', match));
  }

  clean(now = Date.now()) {
    return this.drop((row) => now - Date.parse(row.updatedAt) > keepDays * dayMs);
  }

  private async mark(match: (row: Notification) => boolean) {
    const rows = this.planner.filter('notifications', (row) => !row.readAt && match(row));
    if (rows.length) await this.planner.put('notifications', rows.map((row) => ({ ...row, readAt: new Date().toISOString() })));
  }

  /** One at a time, so two changes at once still join into one line. */
  private run(work: () => Promise<unknown>): Promise<void> {
    this.queue = this.queue.then(work).then(
      () => undefined,
      (error: Error) => this.logger.warn(`Not told: ${error.message}`),
    );
    return this.queue;
  }
}

function short(text: string, max: number) {
  const plain = text.replace(/\s+/g, ' ').trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}
