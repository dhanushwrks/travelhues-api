import { ForbiddenException, Injectable } from '@nestjs/common';
import { PlannerStore } from './planner.store.js';

/** What only Pro travellers get. Add a line here, then ask `allows` or `need` where the feature runs. */
export const proFeatures = {
  creatorDays: "Plans that learn from creators' trips",
  moreNiya: 'Twice as many questions to Niya every day',
  noAds: 'No ads between videos',
} as const;
export type ProFeature = keyof typeof proFeatures;

/** Rupees a month. Shown before it is sold: `onSale` turns true with the first store that takes payment. */
export const proPrice = 299;

/** `source`: `waiting` is not Pro: they asked to hear when it opens. `gift` from the admin desk; a store adds its own when Pro is sold. `endsAt` null: until it is taken back. */
export type ProPass = { userId: string; source: string; startsAt: string; endsAt: string | null; createdAt: string; updatedAt: string };

/** The one place that knows who has Pro. Guests never do. */
@Injectable()
export class ProService {
  constructor(private readonly planner: PlannerStore) {}

  pass(who: string | undefined): ProPass | undefined {
    const now = Date.now();
    return this.planner.find('passes', (row) => row.userId === who && Date.parse(row.startsAt) <= now && (!row.endsAt || Date.parse(row.endsAt) > now));
  }

  allows(who: string | undefined, _feature: ProFeature) {
    return !!this.pass(who);
  }

  /** For a route that is Pro only. The app shows its Pro page on `code`. */
  need(who: string | undefined, feature: ProFeature) {
    if (!this.allows(who, feature)) throw new ForbiddenException({ statusCode: 403, code: 'pro_needed', feature, message: `${proFeatures[feature]} is part of Travelhues Pro` });
  }

  view(who: string) {
    const pass = this.pass(who);
    const waiting = !pass && !!this.planner.find('passes', (row) => row.userId === who && row.source === 'waiting');
    return { active: !!pass, endsAt: pass?.endsAt ?? null, priceInr: proPrice, onSale: false, waiting, features: Object.entries(proFeatures).map(([key, title]) => ({ key, title, allowed: this.allows(who, key as ProFeature) })) };
  }

  /** Tell them when Pro opens. The row ends as it starts, so it never opens anything. */
  async wait(userId: string) {
    if (!this.pass(userId)) {
      const now = new Date().toISOString();
      await this.planner.put('passes', { userId, source: 'waiting', startsAt: now, endsAt: now, createdAt: now, updatedAt: now });
    }
    return this.view(userId);
  }

  /** `days` null: until it is taken back. */
  async give(userId: string, days: number | null) {
    const now = new Date().toISOString();
    const old = this.planner.find('passes', (row) => row.userId === userId);
    await this.planner.put('passes', { userId, source: 'gift', startsAt: now, endsAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : null, createdAt: old?.createdAt ?? now, updatedAt: now });
    return this.view(userId);
  }

  async end(userId: string) {
    await this.planner.remove('passes', (row) => row.userId === userId);
    return this.view(userId);
  }
}
