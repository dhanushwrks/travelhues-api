import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { isBuild } from '../planner/creator-builds.js';
import { addDays, dayLabel } from '../planner/plan-builder.js';
import { PlannerService } from '../planner/planner.service.js';
import { PlannerStore } from '../planner/planner.store.js';
import type { TripPlan } from '../planner/planner.types.js';
import { NotificationsService } from './notifications.service.js';

const hourMs = 3_600_000;
const indiaMs = 5.5 * hourMs;
/** Nobody is reminded in the night. */
const [from, until] = [8, 21];
/** Reminders with something left to do, by days to go. The nearest that fits is the one that is said. */
const steps = [30, 7];

/** What the dates of a trip bring: steps that open or run out, the countdown, and a review afterwards. */
@Injectable()
export class TripReminders implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TripReminders.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly planner: PlannerStore,
    private readonly plans: PlannerService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep(), hourMs / 2);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async sweep(now = new Date()) {
    await this.notifications.clean(now.getTime());
    const india = new Date(now.getTime() + indiaMs);
    if (india.getUTCHours() < from || india.getUTCHours() >= until) return;
    const today = india.toISOString().slice(0, 10);
    for (const plan of this.planner.filter('plans', (row) => !isBuild(row) && row.dateMode !== 'flexible' && row.startDate >= addDays(today, -40) && row.startDate <= addDays(today, 95))) {
      try {
        await this.about(plan, today, now);
      } catch (error) {
        this.logger.warn(`No reminders for a trip: ${(error as Error).message}`);
      }
    }
  }

  private async about(plan: TripPlan, today: string, now: Date) {
    const toGo = days(today, plan.startDate);
    const topic = `trip:${plan.id}`;
    const members = this.planner.filter('members', (row) => row.planId === plan.id);
    const planning = [plan.ownerId, ...members.filter((row) => row.role === 'editor').map((row) => row.userId)];
    const said = (rule: string) => `${rule}:${plan.id}:${plan.startDate}`;
    if (toGo < 0) return this.afterwards(plan, today);
    if (toGo === 0) return;
    // They have only just made it: they know.
    const fresh = now.getTime() - Date.parse(plan.createdAt) < 24 * hourMs;
    const view = this.plans.view({ id: plan.ownerId }, plan.id);
    const open = view.checks.filter((row) => !row.done && !row.optional);
    const checks = `/trips/plan/${plan.id}?tab=checks`;
    const tell = (title: string, body: string, once: string, go = checks) => this.notifications.tell(planning, { kind: 'trip_reminder', topic, title, body, go, once: said(once) });

    for (const row of open) {
      // Something to fill in that could not be done before, like an arrival card.
      if (row.opensOn && row.opensOn <= today && row.opensOn >= addDays(today, -2)) {
        await tell(`You can do this now: ${row.title}`, `It just opened for ${plan.title}. ${row.dueOn && row.dueOn < plan.startDate ? `Do it by ${dayLabel(row.dueOn).label}` : 'Do it before you go'}`, `opens-${row.key}`);
      }
      // One that opened only days before has just been said.
      else if (row.dueOn && row.dueOn >= today && row.dueOn <= addDays(today, 3) && (!row.opensOn || row.opensOn < addDays(row.dueOn, -7))) {
        await tell(`${row.dueOn === today ? 'Last day' : `By ${dayLabel(row.dueOn).label}`}: ${row.title}`, `Still to do for ${plan.title}`, `due-${row.key}`);
      }
    }
    if (toGo === 1) {
      return this.notifications.tell([...planning, ...members.map((row) => row.userId)], { kind: 'trip_reminder', topic, title: `${plan.title} starts tomorrow`, body: 'Your days, bookings and tickets are here', go: `/trips/plan/${plan.id}`, once: said('tomorrow') });
    }
    const step = steps.findLast((n) => toGo <= n);
    const left = open.length;
    if (step && left && !fresh) await tell(`${plan.title} is in ${toGo} days`, left === 1 ? `1 thing left: ${open[0].title}` : `${left} things left before you go. Next: ${open[0].title}`, `in-${step}`);
  }

  /** Planned with a creator's trip: a review helps the next traveler. */
  private async afterwards(plan: TripPlan, today: string) {
    const back = addDays(plan.startDate, this.plans.nightsOf(plan.id));
    if (!plan.templateId || back >= today || back < addDays(today, -7)) return;
    const template = this.planner.find('templates', (row) => row.id === plan.templateId && row.status === 'live');
    if (!template?.creatorId || template.creatorId === plan.ownerId) return;
    if (this.planner.find('reviews', (row) => row.templateId === template.id && row.userId === plan.ownerId)) return;
    await this.notifications.tell(plan.ownerId, { kind: 'trip_review', topic: `template:${template.id}`, title: `How was ${plan.title}?`, body: `Say how ${this.notifications.nameOf(template.creatorId)}'s plan worked for you`, go: `/t/${template.id}`, once: `review:${plan.id}` });
  }
}

const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
