import { randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { RateLimit } from '../maps/rate-limit.js';
import { PlannerStore } from '../planner/planner.store.js';
import { carriesAccount, disclosure, earns, partnerKeys, partnerName, partners, partnerUrl, settingsFor } from './partner-links.js';
import { majorUnits, parseCommission, parseImport, parseOpen } from './partners.parse.js';
import { PartnersStore } from './partners.store.js';
import type { PartnerClick, PartnerCommission } from './partners.types.js';
import { ViatorDeals } from './viator.js';

/** A tap waits this long for its click to be saved, then opens anyway. */
const patience = 1500;

@Injectable()
export class PartnersService {
  private readonly logger = new Logger(PartnersService.name);

  constructor(
    private readonly store: PartnersStore,
    private readonly planner: PlannerStore,
    private readonly limit: RateLimit,
    private readonly viator: ViatorDeals,
  ) {}

  /** Saves the tap and returns the partner's address. The one way out to a partner. */
  async open(input: unknown, who: string, userId?: string, count = true) {
    this.limit.take(`partner:${who}`, 40, undefined, 'That is a lot of links in a minute. Try again shortly.');
    const wanted = parseOpen(input);
    // Letters and numbers only: Viator accepts nothing else but dashes.
    const ref = `th${randomBytes(10).toString('hex')}`;
    const tour = wanted.search.product ? await this.tourPage(wanted.search.product, ref) : '';
    const url = tour || partnerUrl(wanted.partner, wanted.search, ref);
    if (!url) throw new BadRequestException(`${partnerName(wanted.partner)} has no page for that`);
    const affiliate = tour ? carriesAccount(tour) : earns(wanted.partner);
    if (count) await this.save({ ...this.tripOf(wanted.planId, userId), ref, partner: wanted.partner, vertical: wanted.vertical, surface: wanted.surface, itemId: wanted.itemId, destination: wanted.search.destination ?? '', place: wanted.search.place ?? '', affiliate }, userId);
    return { url, clickId: ref, partner: partnerName(wanted.partner), affiliate, disclosure: affiliate ? disclosure : '' };
  }

  /** The tour's own page, or '' so the tap still opens a search for it. */
  private async tourPage(product: string, ref: string) {
    try {
      return await this.viator.linkFor(product, ref);
    } catch (error) {
      this.logger.warn(`No page for a Viator tour: ${(error as Error).message}`);
      return '';
    }
  }

  private async save(click: Omit<PartnerClick, 'id' | 'userId' | 'createdAt'>, userId?: string) {
    const saved = this.store
      .addClick({ id: randomUUID(), ...click, itemId: click.planId ? click.itemId : '', userId: userId ?? null, createdAt: new Date().toISOString() })
      .catch((error: unknown) => this.logger.error(`A partner click was not saved: ${error instanceof Error ? error.message : String(error)}`));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([saved, new Promise((resolve) => (timer = setTimeout(resolve, patience)))]);
    clearTimeout(timer);
  }

  /** The trip, when it is really theirs, and the creator it was planned from. */
  private tripOf(planId: string | null, userId?: string): Pick<PartnerClick, 'planId' | 'creatorId'> {
    const plan = planId && userId ? this.planner.find('plans', (row) => row.id === planId) : undefined;
    if (!plan || (plan.ownerId !== userId && !this.planner.find('members', (row) => row.planId === plan.id && row.userId === userId))) return { planId: null, creatorId: null };
    const template = plan.templateId ? this.planner.find('templates', (row) => row.id === plan.templateId) : undefined;
    return { planId: plan.id, creatorId: template?.creatorId ?? null };
  }

  // ── Admin desk ────────────────────────────────────────────────────────────

  async overview(days = 30) {
    const window = Math.min(365, Math.max(1, Math.round(days) || 30));
    const since = new Date(Date.now() - (window - 1) * 86_400_000).toISOString().slice(0, 10);
    const [clicks, commissions] = await Promise.all([this.store.clickCounts(since), this.store.commissions()]);
    return {
      since,
      days: window,
      partners: partnerKeys.map((id) => ({
        key: id,
        name: partnerName(id),
        verticals: partners[id].verticals,
        connected: earns(id),
        settings: settingsFor(id),
        clicks: sum(clicks.filter((row) => row.partner === id)),
        commissions: totals(commissions.filter((row) => row.partner === id)),
      })),
      surfaces: [...groupBy(clicks, (row) => row.surface)].map(([surface, rows]) => ({ surface, clicks: sum(rows) })).sort((a, b) => b.clicks - a.clicks),
      totals: { clicks: sum(clicks), commissions: totals(commissions) },
    };
  }

  async commissions() {
    return (await this.store.commissions())
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 200)
      .map(({ amountMinor, ...row }) => ({ ...row, partnerName: partnerName(row.partner), amount: majorUnits(amountMinor, row.currency) }));
  }

  /** A partner's report. Good rows go in even when others are wrong; importing it again changes nothing twice. */
  async importCommissions(body: unknown) {
    const { partner, rows } = parseImport(body);
    const errors: { row: number; message: string }[] = [];
    const good = new Map<string, ReturnType<typeof parseCommission>>();
    rows.forEach((row, index) => {
      try {
        const read = parseCommission(row);
        if (good.has(read.bookingRef)) throw new BadRequestException('This booking number is in the file twice. The first one was used.');
        good.set(read.bookingRef, read);
      } catch (error) {
        errors.push({ row: index + 1, message: error instanceof Error ? error.message : 'Could not read this row' });
      }
    });
    const known = new Map((await this.store.commissions()).filter((row) => row.partner === partner).map((row) => [row.bookingRef, row]));
    const clicks = new Map((await this.store.clicksByRef([...good.values()].map((row) => row.clickRef))).filter((row) => row.partner === partner).map((row) => [row.ref, row]));
    const now = new Date().toISOString();
    const next = [...good.values()].map((row): PartnerCommission => {
      const before = known.get(row.bookingRef);
      return {
        ...row,
        id: before?.id ?? randomUUID(),
        partner,
        clickRef: row.clickRef || before?.clickRef || '',
        creatorId: clicks.get(row.clickRef)?.creatorId ?? before?.creatorId ?? null,
        createdAt: before?.createdAt ?? now,
        updatedAt: now,
      };
    });
    await this.store.putCommissions(next);
    return { created: next.filter((row) => !known.has(row.bookingRef)).length, updated: next.filter((row) => known.has(row.bookingRef)).length, matched: next.filter((row) => clicks.has(row.clickRef)).length, errors };
  }
}

function groupBy<T>(rows: T[], keyOf: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group) group.push(row);
    else groups.set(keyOf(row), [row]);
  }
  return groups;
}

const sum = (rows: { clicks: number }[]) => rows.reduce((total, row) => total + row.clicks, 0);

/** Per currency: we do not convert, because the rate is only known when the partner pays. */
function totals(rows: PartnerCommission[]) {
  return [...groupBy(rows, (row) => row.currency)].map(([currency, list]) => {
    const of = (status: PartnerCommission['status']) =>
      majorUnits(
        list.filter((row) => row.status === status).reduce((total, row) => total + row.amountMinor, 0),
        currency,
      );
    return { currency, bookings: list.filter((row) => row.status !== 'cancelled').length, pending: of('pending'), confirmed: of('confirmed'), cancelled: of('cancelled') };
  });
}
