import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PlannerService } from './planner.service.js';
import { PlannerStore } from './planner.store.js';
import { canStart, dayLogId, latestToday, mayBeOver, movable, parseClosedDay, parseVisit } from './trip-mode.js';
import { AiAllowance } from './ai-allowance.js';
import { isTravelling } from './under-way.js';
import type { ItemVisit, PlanItem } from './planner.types.js';

type Actor = Parameters<PlannerService['viewable']>[0];

/** A trip while it happens: start it, tick places, close each day. Nothing here happens by itself. */
@Injectable()
export class TripModeService {
  constructor(
    private readonly planner: PlannerStore,
    private readonly plans: PlannerService,
    allowance: AiAllowance,
  ) {
    allowance.travelling = (who) => isTravelling(planner, who, (plan) => plans.daysOf(plan).at(-1)?.date ?? '');
  }

  /** For everyone on the trip. Starting twice changes nothing. */
  async start(user: Actor, id: string) {
    const plan = this.plans.editable(user, id);
    if (plan.dateMode === 'flexible') throw new BadRequestException('Set the dates of your trip first');
    if (!canStart(plan)) throw new BadRequestException('You can start this trip from the day before it begins');
    if (!this.progress(id)) await this.planner.put('progress', { planId: id, startedAt: new Date().toISOString(), startedBy: user.id, endedAt: null });
    return this.plans.open(user, id);
  }

  /** Takes a start back. What was ticked and written stays for when it starts again. */
  async unstart(user: Actor, id: string) {
    this.plans.editable(user, id);
    await this.planner.remove('progress', (row) => row.planId === id);
    return this.plans.open(user, id);
  }

  async visit(user: Actor, id: string, itemId: string, body: unknown) {
    this.started(user, id);
    const state = parseVisit(body);
    if (!this.plans.itemsOf(id).some((row) => row.id === itemId)) throw new NotFoundException('That item was not found');
    if (state) await this.planner.put('visits', this.mark(user, id, itemId, state));
    else await this.planner.remove('visits', (row) => row.itemId === itemId);
    return this.plans.open(user, id);
  }

  /**
   * Closes a day: what they saw, what they left out, what goes to another day
   * and a line about it. Safe to send again: the last one counts. Closing the
   * last day finishes the trip.
   */
  async closeDay(user: Actor, id: string, n: number, body: unknown) {
    const { days, day } = this.day(user, id, n);
    if (day.date > latestToday()) throw new BadRequestException('That day has not come yet');
    const input = parseClosedDay(body);
    const items = new Map(this.plans.itemsOf(id).map((row) => [row.id, row]));
    const on = (itemId: string) => {
      const row = items.get(itemId);
      if (!row || row.day !== n) throw new ConflictException('This day has changed. Look at it again');
      return row;
    };
    for (const itemId of [...input.visited, ...input.skipped]) on(itemId);
    const moves = input.moved.flatMap(({ id: itemId, day: to }) => {
      if (to < 1 || to > days.length || to === n) throw new BadRequestException('Pick another day of this trip');
      // Sent again after a lost answer: it is there already.
      if (items.get(itemId)?.day === to) return [];
      const row = on(itemId);
      if (!movable(row)) throw new BadRequestException(`${row.title} cannot go to another day`);
      return [{ ...row, day: to }];
    });
    for (const row of moves) await this.planner.put('items', this.plans.byTime(this.dayItems(id, row.day), row));
    const gone = new Set(moves.map((row) => row.id));
    if (gone.size) await this.planner.remove('visits', (row) => gone.has(row.itemId));
    const marks = [...input.visited.map((itemId) => this.mark(user, id, itemId, 'visited')), ...input.skipped.map((itemId) => this.mark(user, id, itemId, 'skipped'))];
    if (marks.length) await this.planner.put('visits', marks);
    const now = new Date().toISOString();
    await this.planner.put('dayLogs', { id: dayLogId(id, day.date), planId: id, onDate: day.date, line: input.line, closedAt: now, closedBy: user.id });
    // A trip that was over before anybody started it has nothing to finish.
    const progress = this.progress(id);
    if (day.last && progress) await this.planner.put('progress', { ...progress, endedAt: now });
    return this.plans.open(user, id);
  }

  /** Opens a closed day again. The ticks stay, and so does what was moved. */
  async reopenDay(user: Actor, id: string, n: number) {
    const { day } = this.day(user, id, n);
    await this.planner.remove('dayLogs', (row) => row.id === dayLogId(id, day.date));
    const progress = this.progress(id);
    if (day.last && progress?.endedAt) await this.planner.put('progress', { ...progress, endedAt: null });
    return this.plans.open(user, id);
  }

  private progress(id: string) {
    return this.planner.find('progress', (row) => row.planId === id);
  }

  /** Started, or over already: then people tick places and write their lines looking back. */
  private started(user: Actor, id: string) {
    const plan = this.plans.editable(user, id);
    const last = this.plans.daysOf(plan).at(-1)?.date;
    if (!this.progress(id) && !mayBeOver(last ?? '')) throw new BadRequestException('Start your trip first');
    return plan;
  }

  private day(user: Actor, id: string, n: number) {
    const days = this.plans.daysOf(this.started(user, id));
    const day = days.find((row) => row.n === n);
    if (!day) throw new NotFoundException('That day was not found');
    return { days, day };
  }

  private dayItems(id: string, n: number): PlanItem[] {
    return this.plans.itemsOf(id).filter((row) => row.day === n);
  }

  private mark(user: Actor, planId: string, itemId: string, state: ItemVisit['state']): ItemVisit {
    return { itemId, planId, state, markedAt: new Date().toISOString(), markedBy: user.id };
  }
}
