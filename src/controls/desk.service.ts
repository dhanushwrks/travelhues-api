import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { int, obj, text } from '../commerce/commerce.parse.js';
import { CommerceStore } from '../commerce/commerce.store.js';
import { CallbacksService } from '../partner-invites/callbacks.service.js';
import { noticeEmail } from '../partner-invites/invite-template.js';
import { Mailer } from '../partner-invites/mailer.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { Profile } from '../people/people.types.js';
import { isBuild } from '../planner/creator-builds.js';
import { AiAllowance } from '../planner/ai-allowance.js';
import { entryGuide } from '../planner/entry-rules.js';
import { destinations } from '../planner/planner.catalog.js';
import { PlannerStore } from '../planner/planner.store.js';
import { ProService } from '../planner/pro.service.js';
import { rupeesOf } from '../planner/planner.types.js';
import { baseCosts, tripBudget } from '../planner/trip-budget.js';
import { StoreService } from '../store/store.service.js';
import { ControlsService } from './controls.service.js';
import { contentKinds, type Application, type ContentKind } from './controls.types.js';
import { maskEmail, shownHandle, shownName } from './masking.js';

const dayMs = 86_400_000;
/** Rules older than this are due another look at the official site. */
const recheckDays = 60;
const listLength = 100;

@Injectable()
export class DeskService {
  constructor(
    private readonly store: StoreService,
    private readonly planner: PlannerStore,
    private readonly commerce: CommerceStore,
    private readonly controls: ControlsService,
    private readonly allowance: AiAllowance,
    private readonly callbacks: CallbacksService,
    private readonly notifications: NotificationsService,
    private readonly mailer: Mailer,
    private readonly pro: ProService,
  ) {}

  async overview() {
    const profiles = this.store.getProfiles().filter((row) => !row.deletedAt);
    const plans = this.planner.filter('plans', (row) => !isBuild(row));
    const since = (days: number) => new Date(Date.now() - days * dayMs).getTime();
    const made = (days: number) => plans.filter((row) => Date.parse(row.createdAt) >= since(days));
    const places = new Map<string, number>();
    for (const row of made(30)) places.set(row.destination, (places.get(row.destination) ?? 0) + 1);
    // Days as people in India see them.
    const dayOf = (at: number) => new Date(at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const perDay = new Map<string, number>();
    for (const row of plans) perDay.set(dayOf(Date.parse(row.createdAt)), (perDay.get(dayOf(Date.parse(row.createdAt))) ?? 0) + 1);
    const daily = Array.from({ length: 30 }, (_, i) => dayOf(Date.now() - (29 - i) * dayMs)).map((day) => ({ day, count: perDay.get(day) ?? 0 }));
    const rules = this.entryRules();
    const ai = await this.allowance.today();
    return {
      travellers: profiles.filter((row) => row.role === 'traveler').length,
      creators: profiles.filter((row) => row.role === 'tcc').length,
      suspended: Object.keys(this.controls.all.suspended).length,
      plans: { total: plans.length, week: made(7).length, month: made(30).length, shared: new Set(this.planner.all('members').map((row) => row.planId)).size, daily },
      waiting: this.store.getWaitlist().filter((row) => row.status === 'pending').length,
      emailOn: this.mailer.configured(),
      calls: await this.callbacks.waiting(),
      applications: this.applications().filter((row) => row.status === 'pending').length,
      topPlaces: [...places].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => ({ name, count })),
      creatorTrips: this.planner.filter('templates', (row) => !!row.creatorId && row.status === 'live').length,
      takenDown: contentKinds.reduce((sum, kind) => sum + Object.keys(this.controls.all.takenDown[kind]).length, 0),
      rulesDue: rules.filter((row) => row.due).map((row) => row.country),
      ai: { asks: ai.asks, people: ai.people, paused: this.allowance.limits().paused },
      owed: this.payouts().due.reduce((sum, row) => sum + row.amount, 0),
    };
  }

  // ── Accounts ──────────────────────────────────────────────────────────────

  people(q = '', show = '') {
    const find = q.trim().toLowerCase();
    const plans = this.count('plans', (row) => row.ownerId);
    const trips = this.count('templates', (row) => row.creatorId ?? '');
    const bands = new Map(this.commerce.all('creators').map((row) => [row.creatorId, row.followerBand]));
    const rows = this.store
      .getProfiles()
      .filter((row) => !row.deletedAt)
      .filter((row) => show !== 'suspended' || !!this.controls.suspension(row.id))
      .filter((row) => (show !== 'creators' || row.role === 'tcc') && (show !== 'travellers' || row.role === 'traveler'))
      // A whole address finds its account. Part of one finds nothing, or it could be guessed letter by letter.
      .filter((row) => !find || [row.username, row.displayName].some((value) => (value ?? '').toLowerCase().includes(find)) || (row.email ?? '').toLowerCase() === find)
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
    return {
      total: rows.length,
      people: rows.slice(0, listLength).map((row) => ({
        id: row.id,
        username: shownHandle(row),
        name: shownName(row),
        email: maskEmail(row.email ?? ''),
        creator: row.role === 'tcc',
        country: row.country,
        plans: plans.get(row.id) ?? 0,
        trips: trips.get(row.id) ?? 0,
        followerBand: row.role === 'tcc' ? (bands.get(row.id) ?? 'default') : null,
        pro: this.pro.pass(row.id) ? { endsAt: this.pro.pass(row.id)!.endsAt } : null,
        switchedOff: row.disabled && !this.controls.suspension(row.id),
        suspended: this.mark(this.controls.suspension(row.id)),
      })),
    };
  }

  /** Signs them out everywhere and hides what they published. Nothing is deleted. */
  async suspend(id: string, body: unknown) {
    const profile = this.profile(id);
    if (this.controls.suspension(id)) throw new BadRequestException('That account is already suspended');
    const reason = this.reason(body);
    await this.controls.change(`Suspended @${shownHandle(profile)}: ${reason}`, (draft) => {
      draft.suspended[id] = { reason, at: new Date().toISOString(), wasDisabled: profile.disabled };
    });
    await this.setDisabled(id, true);
    return { suspended: true };
  }

  async restore(id: string) {
    const profile = this.profile(id);
    const held = this.controls.suspension(id);
    if (!held) throw new BadRequestException('That account is not suspended');
    await this.setDisabled(id, held.wasDisabled);
    await this.controls.change(`Restored @${shownHandle(profile)}`, (draft) => {
      delete draft.suspended[id];
    });
    return { suspended: false };
  }

  /** Pro as a gift, for `days` or until it is taken back. */
  async givePro(id: string, body: unknown) {
    const profile = this.profile(id);
    const raw = obj(body).days;
    const days = raw === undefined || raw === null ? null : int(raw, 'days', 1, 3650);
    const view = await this.pro.give(id, days);
    await this.controls.change(`Gave Pro to @${shownHandle(profile)}${days ? ` for ${days} days` : ''}`, () => undefined);
    return view;
  }

  async endPro(id: string) {
    const profile = this.profile(id);
    const view = await this.pro.end(id);
    await this.controls.change(`Ended Pro for @${shownHandle(profile)}`, () => undefined);
    return view;
  }

  /** The full details of one account. Who looked, why and when stays in the history. */
  async unmask(id: string, body: unknown) {
    const row = this.profile(id);
    const reason = this.reason(body);
    // Written down first: nobody sees anything that is not in the history.
    await this.controls.change(`Saw the personal details of @${shownHandle(row)} (${id.slice(0, 8)}): ${reason}`, () => undefined);
    return { id, name: row.displayName, username: row.username, email: row.email ?? '', dateOfBirth: row.dateOfBirth ?? '', country: row.country ?? '', homeAirport: row.homeAirport ?? '', homeCity: row.homeCity ?? '' };
  }

  /** The same for someone who asked to be a creator. */
  async unmaskRequest(id: string, body: unknown) {
    const row = this.store.getWaitlist().find((item) => item.id === id);
    if (!row) throw new NotFoundException('That request was not found');
    const reason = this.reason(body);
    await this.controls.change(`Saw the personal details of the creator request @${row.handle}: ${reason}`, () => undefined);
    return { id, name: row.name, dateOfBirth: row.dateOfBirth };
  }

  private async setDisabled(id: string, disabled: boolean) {
    await this.store.updateCommunity((draft) => {
      const row = draft.profiles.find((item) => item.id === id);
      if (row) row.disabled = disabled;
    });
  }

  private profile(id: string): Profile {
    const found = this.store.getProfiles().find((row) => row.id === id && !row.deletedAt);
    if (!found) throw new NotFoundException('That account was not found');
    return found;
  }

  // ── New creators ──────────────────────────────────────────────────────────

  /** Waiting first, oldest at the top; then the latest answers. */
  applications() {
    const profiles = new Map(this.store.getProfiles().filter((row) => !row.deletedAt).map((row) => [row.id, row]));
    const bands = new Map(this.commerce.all('creators').map((row) => [row.creatorId, row.followerBand]));
    return Object.entries(this.controls.all.applications)
      .flatMap(([id, row]) => {
        const profile = profiles.get(id);
        if (!profile) return [];
        const { username, displayName: name, avatarUrl, country, bio, socials } = profile;
        return [{ id, ...row, username, name, avatarUrl, country, bio, socials, email: maskEmail(profile.email ?? ''), followerBand: bands.get(id) ?? 'default', trips: this.planner.filter('templates', (item) => item.creatorId === id && item.status === 'live').length }];
      })
      .sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || (a.status === 'pending' ? a.at.localeCompare(b.at) : (b.decidedAt ?? '').localeCompare(a.decidedAt ?? '')))
      .slice(0, listLength);
  }

  /** Shows their page and trips to travellers, and tells them. */
  approve(id: string) {
    return this.decide(id, 'approved', '');
  }

  /** They keep the account and read the reason. It can still be approved later. */
  decline(id: string, body: unknown) {
    return this.decide(id, 'declined', this.reason(body));
  }

  private async decide(id: string, status: Exclude<Application['status'], 'pending'>, reason: string) {
    const profile = this.profile(id);
    const yes = status === 'approved';
    await this.controls.change(yes ? `Approved the creator @${profile.username}` : `Declined the creator @${profile.username}: ${reason}`, (draft) => {
      const row = draft.applications[id];
      if (!row) throw new NotFoundException('That creator did not ask to be approved');
      if (row.status === status) throw new BadRequestException(yes ? 'Already approved' : 'Already declined');
      Object.assign(row, { status, reason, decidedAt: new Date().toISOString() });
    });
    const title = yes ? 'You are approved' : 'Your creator page is not approved yet';
    const text = yes ? 'Travellers can now find your page. Open the app, add your trips and services, and go live.' : `Here is why: ${reason}`;
    await this.notifications.tell(id, { kind: 'account', topic: 'approval', title, body: text, go: yes ? '/creator/setup' : '/creator' });
    return { applications: this.applications(), emailed: await this.write(profile, { title, text, yes }) };
  }

  /** False when it did not go out: the answer stands, and the app shows it. */
  private async write(profile: Profile, { title, text, yes }: { title: string; text: string; yes: boolean }) {
    if (!this.mailer.configured() || !profile.email) return false;
    try {
      const siteUrl = this.store.getSettings().app.publicUrl.replace(/\/$/, '');
      const first = profile.displayName.trim().split(/\s+/)[0];
      const mail = await noticeEmail(siteUrl, {
        subject: yes ? `${first}, you are approved on Travelhues` : 'About your Travelhues creator page',
        label: 'YOUR CREATOR PAGE',
        heading: yes ? `Welcome aboard, ${first}` : title,
        text: yes ? text : `${text}. Reply to this email if something has changed, and we will look again.`,
        button: yes ? { label: 'Get the app', url: `${siteUrl}/partners#app` } : undefined,
      });
      await this.mailer.send({ to: profile.email, ...mail, key: `decision:${profile.id}:${Date.now()}` });
      return true;
    } catch {
      return false;
    }
  }

  // ── Creator content ───────────────────────────────────────────────────────

  content() {
    const names = new Map(this.store.getProfiles().map((row) => [row.id, row.username]));
    const unlocks = this.count('unlocks', (row) => row.templateId);
    const by = (id: string | null) => names.get(id ?? '') ?? 'deleted account';
    const { featured } = this.controls.all;
    return {
      trips: this.planner
        .filter('templates', (row) => !!row.creatorId && row.status !== 'archived')
        .map((row) => ({
          id: row.id,
          title: row.title,
          by: by(row.creatorId),
          note: `${row.country}, ${row.pricePaise ? `₹${rupeesOf(row.pricePaise).toLocaleString('en-IN')}` : 'free'}, ${unlocks.get(row.id) ?? 0} unlocks`,
          status: row.status,
          featured: featured.includes(row.id),
          takenDown: this.mark(this.controls.takenDown('trips', row.id)),
          updatedAt: row.updatedAt,
        }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      groups: this.planner
        .filter('groups', (row) => row.status !== 'cancelled')
        .map((row) => ({
          id: row.id,
          title: row.title,
          by: by(row.creatorId),
          note: `${row.startsOn} to ${row.endsOn}, ₹${rupeesOf(row.pricePaise).toLocaleString('en-IN')} a person`,
          status: row.status,
          featured: false,
          takenDown: this.mark(this.controls.takenDown('groups', row.id)),
          updatedAt: row.updatedAt,
        }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      products: this.planner.all('products')
        .map((row) => ({
          id: row.id,
          title: row.title,
          by: by(row.creatorId),
          note: [row.groupName && `In "${row.groupName}"`, row.partner, `${row.clicks} clicks`, row.description].filter(Boolean).join(', '),
          url: row.url,
          status: row.listed ? 'live' : 'draft',
          featured: false,
          takenDown: this.mark(this.controls.takenDown('products', row.id)),
          updatedAt: row.createdAt,
        }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    };
  }

  async takeDown(kind: string, id: string, body: unknown) {
    const { type, title } = this.piece(kind, id);
    const reason = this.reason(body);
    await this.controls.change(`Took down "${title}": ${reason}`, (draft) => {
      draft.takenDown[type][id] = { reason, at: new Date().toISOString() };
      draft.featured = draft.featured.filter((item) => item !== id);
    });
    return this.content();
  }

  async putBack(kind: string, id: string) {
    const { type, title } = this.piece(kind, id);
    if (!this.controls.takenDown(type, id)) throw new BadRequestException('That is not taken down');
    await this.controls.change(`Put back "${title}"`, (draft) => {
      delete draft.takenDown[type][id];
    });
    return this.content();
  }

  /** Featured trips come first wherever creators' trips are listed. */
  async feature(id: string, body: unknown) {
    const on = obj(body).on;
    if (typeof on !== 'boolean') throw new BadRequestException('Say whether to feature it');
    const row = this.planner.find('templates', (item) => item.id === id && !!item.creatorId);
    if (!row) throw new NotFoundException('That trip was not found');
    if (on && (row.status !== 'live' || this.controls.takenDown('trips', id))) throw new BadRequestException('Only a live trip can be featured');
    await this.controls.change(`${on ? 'Featured' : 'Stopped featuring'} "${row.title}"`, (draft) => {
      draft.featured = [...(on ? [id] : []), ...draft.featured.filter((item) => item !== id)];
    });
    return this.content();
  }

  private piece(kind: string, id: string) {
    const type = contentKinds.find((item) => item === kind) as ContentKind | undefined;
    if (!type) throw new NotFoundException('That kind of content was not found');
    const table = type === 'trips' ? 'templates' : type;
    const row = (this.planner.all(table) as { id: string; title: string; creatorId: string | null }[]).find((item) => item.id === id && !!item.creatorId);
    if (!row) throw new NotFoundException('That was not found');
    return { type, title: row.title };
  }

  // ── Trip costs and entry rules ────────────────────────────────────────────

  costs() {
    return destinations.flatMap((row) => {
      const now = tripBudget(row.name);
      const ours = baseCosts(row.name);
      if (!now || !ours) return [];
      return [{ country: row.name, days: now.days, perDay: now.levels.map((item) => item.perDay), totals: now.levels.map((item) => item.total), ours, changed: !!this.controls.all.costs[row.name] }];
    });
  }

  /** `{perDay: [budget, comfort, luxury]}`, or `{perDay: null}` for our own figures again. */
  async saveCosts(country: string, body: unknown) {
    if (!baseCosts(country)) throw new NotFoundException('We hold no costs for that country');
    const { perDay } = obj(body);
    if (perDay === null) {
      await this.controls.change(`${country}: trip costs back to the first figures`, (draft) => {
        delete draft.costs[country];
      });
      return this.costs();
    }
    if (!Array.isArray(perDay) || perDay.length !== 3) throw new BadRequestException('Send three amounts: Budget, Comfort and Luxury');
    const next = perDay.map((value, i) => int(value, ['Budget', 'Comfort', 'Luxury'][i], 500, 500_000)) as [number, number, number];
    if (next[0] >= next[1] || next[1] >= next[2]) throw new BadRequestException('Each level has to cost more than the one before');
    await this.controls.change(`${country}: trip costs a day set to ₹${next.map((value) => value.toLocaleString('en-IN')).join(', ₹')}`, (draft) => {
      draft.costs[country] = next;
    });
    return this.costs();
  }

  /** Rules are written in code on purpose; this shows which need another look. */
  entryRules() {
    const today = new Date().toISOString().slice(0, 10);
    return destinations
      .filter((row) => !row.within)
      .flatMap((row) => {
        const guide = entryGuide(row.name, 'IN', today);
        if (!guide || guide.country === 'IN') return [];
        const age = Math.floor((Date.parse(today) - Date.parse(guide.checkedOn)) / dayMs);
        return [{ country: row.name, headline: guide.headline, summary: guide.summary, written: guide.specific, checkedOn: guide.specific ? guide.checkedOn : null, due: !guide.specific || age > recheckDays, sources: guide.sources }];
      });
  }

  // ── AI ────────────────────────────────────────────────────────────────────

  async ai() {
    const names = new Map(this.store.getProfiles().map((row) => [row.id, shownHandle(row)]));
    const { top, ...today } = await this.allowance.today();
    return { limits: this.allowance.limits(), changed: !!this.controls.all.ai, today: { ...today, top: top.map((row) => ({ username: names.get(row.id) ?? 'deleted account', asks: row.asks })) } };
  }

  async saveAi(body: unknown) {
    const record = obj(body, 'Limits');
    if (typeof record.paused !== 'boolean') throw new BadRequestException('Say whether AI is paused');
    const next = {
      memberAsks: int(record.memberAsks, 'Requests for members', 1, 1000),
      guestAsks: int(record.guestAsks, 'Requests for guests', 1, 1000),
      memberGuides: int(record.memberGuides, 'Place guides for members', 1, 1000),
      guestGuides: int(record.guestGuides, 'Place guides for guests', 1, 1000),
      paused: record.paused,
    };
    const was = this.allowance.limits().paused;
    const line = was !== next.paused ? (next.paused ? 'Paused AI' : 'Turned AI back on') : `AI limits a day: ${next.memberAsks} for members, ${next.guestAsks} for guests`;
    await this.controls.change(line, (draft) => {
      draft.ai = next;
    });
    return this.ai();
  }

  // ── Money and history ─────────────────────────────────────────────────────

  /** What finished orders owe creators, by the same rule as `OrdersService.runPayouts`, and what was recorded. */
  payouts() {
    const names = new Map(this.store.getProfiles().map((row) => [row.id, row.username]));
    const due = new Map<string, { orders: number; paise: number }>();
    for (const row of this.commerce.filter('orders', (item) => item.status === 'completed' && !item.payoutId && item.amountPaise > item.feePaise)) {
      const sum = due.get(row.creatorId) ?? { orders: 0, paise: 0 };
      due.set(row.creatorId, { orders: sum.orders + 1, paise: sum.paise + row.amountPaise - row.feePaise });
    }
    return {
      due: [...due].map(([id, sum]) => ({ username: names.get(id) ?? 'deleted account', orders: sum.orders, amount: rupeesOf(sum.paise) })),
      recorded: this.commerce
        .all('payouts')
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 50)
        .map((row) => ({ id: row.id, username: names.get(row.creatorId) ?? 'deleted account', orders: row.orderIds.length, amount: rupeesOf(row.amountPaise), status: row.status, createdAt: row.createdAt })),
    };
  }

  history() {
    return this.controls.all.history;
  }

  // ── Small things ──────────────────────────────────────────────────────────

  private reason(body: unknown) {
    return text(obj(body).reason, 'Reason', 200, { required: true });
  }

  private mark(row: { reason: string; at: string } | undefined) {
    return row ? { reason: row.reason, at: row.at } : null;
  }

  private count<K extends 'plans' | 'templates' | 'unlocks'>(kind: K, keyOf: (row: ReturnType<typeof this.planner.all<K>>[number]) => string) {
    const sums = new Map<string, number>();
    for (const row of this.planner.all(kind)) sums.set(keyOf(row), (sums.get(keyOf(row)) ?? 0) + 1);
    return sums;
  }
}
