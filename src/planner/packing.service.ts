import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { codeOf } from './entry-rules.js';
import { maxPackingItems, packingFor, packingGroups, packingKey, parsePackingItems, parsePackingPatch } from './packing.js';
import { PlannerService } from './planner.service.js';
import { PlannerStore } from './planner.store.js';
import type { PackingItem } from './planner.types.js';

type Actor = Parameters<PlannerService['viewable']>[0];

/** What each person packs for a trip. Everyone on a trip has a list of their own, and only they see it. */
@Injectable()
export class PackingService {
  constructor(
    private readonly planner: PlannerStore,
    private readonly plans: PlannerService,
  ) {}

  private mine(user: Actor, planId: string) {
    return this.planner.filter('packing', (row) => row.planId === planId && row.ownerId === user.id).sort((a, b) => a.position - b.position);
  }

  view(user: Actor, planId: string) {
    const plan = this.plans.viewable(user, planId);
    const items = this.mine(user, planId);
    const have = new Set(items.map((row) => packingKey(row.title)));
    const countries = [...new Set(this.plans.stopsOf(planId).map((row) => codeOf(row.country || plan.destination)))];
    const ideas = packingFor(countries.length ? countries : [codeOf(plan.destination)], {
      days: this.plans.nightsOf(planId) + 1,
      month: Number(plan.startDate.slice(5, 7)),
      children: plan.children ?? 0,
      infants: plan.infants ?? 0,
      interests: plan.interests ?? [],
    });
    return {
      groups: packingGroups,
      items: items.map(({ id, title, group, packed }) => ({ id, title, group, packed })),
      ideas: ideas.filter((row) => !have.has(packingKey(row.title))),
      // Only worth offering while this list is empty.
      others: items.length ? [] : this.otherLists(user, planId),
    };
  }

  private otherLists(user: Actor, planId: string) {
    const counts = new Map<string, number>();
    for (const row of this.planner.filter('packing', (item) => item.ownerId === user.id && item.planId !== planId)) counts.set(row.planId, (counts.get(row.planId) ?? 0) + 1);
    return this.planner
      .filter('plans', (row) => counts.has(row.id))
      .sort((a, b) => b.startDate.localeCompare(a.startDate))
      .slice(0, 3)
      .map((row) => ({ planId: row.id, title: row.title, count: counts.get(row.id)! }));
  }

  async add(user: Actor, planId: string, body: unknown) {
    this.plans.viewable(user, planId);
    await this.append(user, planId, parsePackingItems(body));
    return this.view(user, planId);
  }

  /** Starts from the list of another trip, with nothing packed yet. */
  async copy(user: Actor, planId: string, body: unknown) {
    this.plans.viewable(user, planId);
    const from = (body as { from?: unknown } | null)?.from;
    const rows = typeof from === 'string' && from !== planId ? this.mine(user, from) : [];
    if (rows.length === 0) throw new NotFoundException('That packing list was not found');
    await this.append(user, planId, rows.map(({ title, group }) => ({ title, group, packed: false })));
    return this.view(user, planId);
  }

  private async append(user: Actor, planId: string, wanted: Pick<PackingItem, 'title' | 'group' | 'packed'>[]) {
    const before = this.mine(user, planId);
    const have = new Set(before.map((row) => packingKey(row.title)));
    const now = new Date().toISOString();
    let position = (before.at(-1)?.position ?? -1) + 1;
    const rows: PackingItem[] = [];
    for (const row of wanted) {
      if (have.has(packingKey(row.title))) continue;
      have.add(packingKey(row.title));
      rows.push({ id: randomUUID(), planId, ownerId: user.id, title: row.title, group: row.group, packed: row.packed, position: position++, createdAt: now });
    }
    if (rows.length === 0) {
      if (wanted.length === 1) throw new BadRequestException('That is already on your list');
      return;
    }
    if (before.length + rows.length > maxPackingItems) throw new BadRequestException(`Up to ${maxPackingItems} things on a list`);
    await this.planner.put('packing', rows);
  }

  async edit(user: Actor, planId: string, itemId: string, body: unknown) {
    const row = this.own(user, planId, itemId);
    const patch = parsePackingPatch(body);
    if (patch.title && this.mine(user, planId).some((item) => item.id !== itemId && packingKey(item.title) === packingKey(patch.title!))) throw new BadRequestException('That is already on your list');
    await this.planner.put('packing', { ...row, ...patch });
    return this.view(user, planId);
  }

  /** Unticks everything: packing again for the way home. */
  async unpack(user: Actor, planId: string) {
    this.plans.viewable(user, planId);
    const rows = this.mine(user, planId).filter((row) => row.packed);
    if (rows.length) await this.planner.put('packing', rows.map((row) => ({ ...row, packed: false })));
    return this.view(user, planId);
  }

  async remove(user: Actor, planId: string, itemId: string) {
    this.own(user, planId, itemId);
    await this.planner.remove('packing', (row) => row.id === itemId);
    return this.view(user, planId);
  }

  private own(user: Actor, planId: string, itemId: string) {
    this.plans.viewable(user, planId);
    const row = this.planner.find('packing', (item) => item.id === itemId && item.planId === planId && item.ownerId === user.id);
    if (!row) throw new NotFoundException('That is not on your list');
    return row;
  }
}
