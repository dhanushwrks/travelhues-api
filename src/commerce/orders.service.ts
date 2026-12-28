import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import type { AuthUser } from '../auth/auth.user.js';
import type { ContentPurchase } from '../purchases/purchases.types.js';
import { openFile, saveFile } from '../http/sealed-files.js';
import { cleanFileName, fileSignatureOk, readUpload, signFile } from '../http/uploads.js';
import { StoreService } from '../store/store.service.js';
import { CommerceStore } from './commerce.store.js';
import { iso, obj, oneOf, text } from './commerce.parse.js';
import {
  acceptHours,
  inr,
  isWaiting,
  serviceKinds,
  type CallBooking,
  type OrderAttachment,
  type OrderFile,
  type OrderMessage,
  type Order,
  type OrderKind,
  type OrderStatus,
  type Payment,
} from './commerce.types.js';
import { NotificationsService, type News } from '../notifications/notifications.service.js';
import { PlannerStore } from '../planner/planner.store.js';
import { RateLimit } from '../maps/rate-limit.js';
import { CreatorsService } from './creators.service.js';
import { LiveService } from './live.service.js';
import { creatorOpensFiles, deleteOrderFiles, fileAsk, isOrderFile, maxFilesPerAsk, maxFilesPerOrder, maxOrderFileBytes, orderFilePath, takesFiles, withoutPlace } from './order-files.js';
import { requireMockPayments } from './payments.js';

const HOLD_MS = 30 * 60 * 1000;
const AUTO_COMPLETE_MS = 3 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const FILE_LINK_SECONDS = 600;

/** In a sentence: "sent you a ...". */
const called: Record<OrderKind, string> = { content: 'guide', dm: 'Priority DM', call: 'call', custom_plan: 'custom plan', plan_review: 'plan review' };
/** A creator is reminded this long before the buyer is refunded, or later when the whole time is short. */
const DUE_SOON_MS = 6 * HOUR_MS;
/** A call is agreed at least this long before it starts. */
const CALL_NOTICE_MS = HOUR_MS;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** While they can write to each other. */
const talks: OrderStatus[] = ['paid', 'in_progress', 'delivered', 'completed'];

/** Orders a creator still has to act on. */
const needsCreator: OrderStatus[] = ['paid', 'in_progress'];

/**
 * Orders for content and creator services, with mock payments.
 *
 * Payment flow: `create` makes a pending order and a `created` charge →
 * `confirmMock` (stand-in for a gateway webhook) marks it paid. Swapping in
 * a real gateway only replaces `confirmMock` with a verified webhook that
 * calls `markPaid` / `markFailed`.
 *
 * A call, a custom plan and a plan review are requests: `paid` means they wait
 * for the creator's yes (`accept`, decided 26 Dec 2026), and nothing is agreed
 * before it. A Priority DM is accepted by itself; the creator answers in time.
 *
 * Refund policy (decided 13 Dec 2026): 100% back when the creator does not
 * accept in time, misses the deadline, declines, or cancels a call.
 */
@Injectable()
export class OrdersService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private readonly limit = new RateLimit();

  constructor(
    private readonly commerce: CommerceStore,
    private readonly creators: CreatorsService,
    private readonly store: StoreService,
    private readonly planner: PlannerStore,
    private readonly notifications: NotificationsService,
    private readonly live: LiveService,
  ) {}

  onModuleInit() {
    // Whatever changes an order, both sides see it at once.
    this.commerce.watch('orders', (rows) => rows.forEach((row) => this.show(row.id)));
    this.commerce.watch('bookings', (rows) => rows.forEach((row) => this.show(row.orderId)));
    this.commerce.watch('messages', (rows) => rows.forEach((row) => this.show(row.orderId, row)));
    this.timer = setInterval(() => {
      this.sweep().catch((error: unknown) => console.error('Order sweep failed', error));
    }, 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---- buying -----------------------------------------------------------------

  async create(user: AuthUser, body: unknown) {
    // Without a way to pay, an order would only hold a call slot until it expires.
    requireMockPayments();
    const record = obj(body);
    const kind = oneOf(record.kind, ['content', ...serviceKinds] as const, 'Order kind');
    const now = new Date();
    const order: Order = {
      id: randomUUID(),
      buyerId: user.id,
      creatorId: '',
      kind,
      serviceId: null,
      ref: {},
      details: {},
      amountPaise: 0,
      feePaise: 0,
      status: 'pending_payment',
      refundReason: '',
      expiresAt: new Date(now.getTime() + HOLD_MS).toISOString(),
      dueAt: null,
      paidAt: null,
      deliveredAt: null,
      completedAt: null,
      payoutId: null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    let booking: CallBooking | null = null;

    if (kind === 'content') {
      Object.assign(order, this.contentOrder(user, record));
    } else {
      const creator = this.creators.creatorByUsername(text(record.creator, 'Creator', 60, { required: true }));
      if (creator.id === user.id) throw new BadRequestException('You cannot book yourself');
      const service = this.creators.service(creator.id, kind);
      if (!service?.enabled) throw new NotFoundException('This creator does not offer that right now');
      order.creatorId = creator.id;
      order.serviceId = service.id;
      order.amountPaise = service.pricePaise;
      order.details = this.serviceDetails(kind, record.details);
      if (kind === 'call') {
        const startsAt = iso(obj(record.details).startsAt, 'Call time');
        const slot = this.creators.slots(creator.id).find((item) => item.startsAt === startsAt);
        if (!slot) throw new ConflictException('That time is no longer free. Pick another slot.');
        booking = {
          id: randomUUID(),
          orderId: order.id,
          creatorId: creator.id,
          buyerId: user.id,
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
          meetingUrl: '',
          status: 'held',
          createdAt: order.createdAt,
        };
        order.details = { ...order.details, startsAt: slot.startsAt, endsAt: slot.endsAt };
      }
    }
    Object.assign(order, this.creators.split(order.creatorId, kind, order.amountPaise, now));

    const payment: Payment = {
      id: randomUUID(),
      orderId: order.id,
      direction: 'charge',
      provider: this.creators.settings().paymentProvider,
      providerRef: `mock_${randomUUID().slice(0, 12)}`,
      amountPaise: order.amountPaise,
      status: 'created',
      raw: {},
      createdAt: order.createdAt,
    };
    await this.commerce.put('orders', order);
    if (booking) {
      const held = booking;
      await this.commerce.put('bookings', held, () => {
        const clash = this.creators
          .liveBookings(held.creatorId)
          .some((item) => item.id !== held.id && Date.parse(item.startsAt) < Date.parse(held.endsAt) && Date.parse(held.startsAt) < Date.parse(item.endsAt));
        if (clash) throw new ConflictException('That time was just taken. Pick another slot.');
      }).catch(async (error: unknown) => {
        await this.commerce.put('orders', { ...order, status: 'cancelled', updatedAt: new Date().toISOString() });
        throw error;
      });
    }
    await this.commerce.put('payments', payment);
    return {
      order: this.view(order, user.id),
      checkout: {
        provider: payment.provider,
        paymentId: payment.id,
        amountInr: inr(payment.amountPaise),
        expiresAt: order.expiresAt,
        /** Mock only: POST here with {outcome: 'success' | 'failure'} to finish paying. */
        confirmPath: `/payments/mock/${order.id}/confirm`,
      },
    };
  }

  /** Stand-in for a payment gateway. Disabled in production unless MOCK_PAYMENTS=on. */
  async confirmMock(user: AuthUser, orderId: string, body: unknown) {
    requireMockPayments();
    const outcome = oneOf(obj(body ?? { outcome: 'success' }).outcome ?? 'success', ['success', 'failure'] as const, 'Outcome');
    const order = this.requireOrder(orderId);
    if (order.buyerId !== user.id) throw new NotFoundException('That order was not found');
    if (order.status !== 'pending_payment') throw new ConflictException('This order is not waiting for payment');
    if (order.expiresAt && Date.parse(order.expiresAt) <= Date.now()) {
      await this.expire(order);
      throw new ConflictException('This checkout expired. Start again.');
    }
    if (outcome === 'failure') return this.markFailed(order);
    return this.markPaid(order);
  }

  private async markPaid(order: Order) {
    const now = new Date();
    const payment = this.commerce.find('payments', (row) => row.orderId === order.id && row.direction === 'charge' && row.status === 'created');
    if (payment) await this.commerce.put('payments', { ...payment, status: 'succeeded', raw: { mock: true, at: now.toISOString() } });
    const next: Order = { ...order, status: 'paid', paidAt: now.toISOString(), expiresAt: null, updatedAt: now.toISOString() };
    if (order.kind === 'content') {
      next.status = 'completed';
      next.completedAt = now.toISOString();
      await this.unlockContent(next);
    } else if (order.kind === 'dm') {
      next.status = 'in_progress';
      next.dueAt = this.answerBy(order, now);
    } else {
      // The call time stays held for them until the creator says yes or no.
      const starts = this.booking(order.id)?.startsAt;
      const by = now.getTime() + acceptHours * HOUR_MS;
      next.dueAt = new Date(starts ? Math.min(by, Date.parse(starts) - CALL_NOTICE_MS) : by).toISOString();
    }
    await this.commerce.put('orders', next);
    const buyer = this.notifications.nameOf(order.buyerId);
    const title = { content: `${buyer} bought your guide`, dm: `${buyer} sent you a Priority DM`, call: `${buyer} wants a call with you`, custom_plan: `${buyer} wants a plan from you`, plan_review: `${buyer} wants their plan checked` }[order.kind];
    const body = order.kind === 'content' ? '' : `${order.kind === 'dm' ? 'Answer' : 'Accept'} by ${when(next.dueAt!)}, or they are refunded`;
    await this.tell(next, order.creatorId, order.kind === 'content' ? { kind: 'sale', title, body, go: '/creator/earn' } : { title, body });
    return this.view(next, order.buyerId);
  }

  /** The promised answer or delivery, counted from the moment it was agreed. */
  private answerBy(order: Order, from: Date) {
    const service = this.commerce.find('services', (row) => row.id === order.serviceId);
    const hours = service?.slaHours ?? (order.kind === 'dm' ? 24 : 120);
    return new Date(from.getTime() + hours * HOUR_MS).toISOString();
  }

  private async markFailed(order: Order) {
    const payment = this.commerce.find('payments', (row) => row.orderId === order.id && row.direction === 'charge' && row.status === 'created');
    if (payment) await this.commerce.put('payments', { ...payment, status: 'failed', raw: { mock: true } });
    // The order stays pending so the buyer can retry until the hold expires.
    const retry: Payment = {
      id: randomUUID(),
      orderId: order.id,
      direction: 'charge',
      provider: payment?.provider ?? 'mock',
      providerRef: `mock_${randomUUID().slice(0, 12)}`,
      amountPaise: order.amountPaise,
      status: 'created',
      raw: {},
      createdAt: new Date().toISOString(),
    };
    await this.commerce.put('payments', retry);
    return { ...this.view(order, order.buyerId), paymentFailed: true };
  }

  async cancelPending(user: AuthUser, orderId: string) {
    const order = this.requireOrder(orderId);
    if (order.buyerId !== user.id) throw new NotFoundException('That order was not found');
    if (order.status !== 'pending_payment') {
      throw new BadRequestException('Paid orders can only be cancelled by the creator, which refunds you in full');
    }
    await this.close(order, 'cancelled');
    return this.view(this.requireOrder(orderId), user.id);
  }

  async complete(user: AuthUser, orderId: string) {
    const order = this.requireOrder(orderId);
    if (order.buyerId !== user.id) throw new NotFoundException('That order was not found');
    if (order.status !== 'delivered') throw new BadRequestException('Only delivered orders can be marked complete');
    const next = { ...order, status: 'completed' as const, completedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await this.commerce.put('orders', next);
    return this.view(next, user.id);
  }

  // ---- creator side -------------------------------------------------------------

  async accept(user: AuthUser, orderId: string) {
    const order = this.creatorOrder(user, orderId);
    if (order.kind === 'dm') throw new BadRequestException('A Priority DM needs no accepting. Just answer it.');
    if (!isWaiting(order)) throw new BadRequestException('Only new paid requests can be accepted');
    const now = new Date();
    if (order.dueAt && Date.parse(order.dueAt) <= now.getTime()) throw new ConflictException('The time to accept this has passed. They get their money back.');
    const booking = this.booking(order.id);
    if (booking) await this.commerce.put('bookings', { ...booking, status: 'booked' });
    const next: Order = { ...order, status: 'in_progress', dueAt: booking?.startsAt ?? this.answerBy(order, now), updatedAt: now.toISOString() };
    await this.commerce.put('orders', next);
    await this.notifications.settle(user.id, `order:${order.id}`);
    await this.tell(next, order.buyerId, { title: `${this.notifications.nameOf(user.id)} accepted your ${called[order.kind]}`, body: booking ? when(booking.startsAt) : `You get it by ${when(next.dueAt!)}` });
    return this.view(next, user.id);
  }

  async decline(user: AuthUser, orderId: string, body: unknown) {
    const order = this.creatorOrder(user, orderId);
    if (!needsCreator.includes(order.status)) throw new BadRequestException('This order can no longer be declined');
    const reason = text(obj(body ?? {}).reason, 'Reason', 300) || 'declined';
    return this.view(await this.refund(order, order.kind === 'call' && !isWaiting(order) ? 'creator_cancelled' : 'declined', reason), user.id);
  }

  async deliver(user: AuthUser, orderId: string, body: unknown) {
    const order = this.creatorOrder(user, orderId);
    if (!needsCreator.includes(order.status)) throw new BadRequestException('This order is not open');
    if (isWaiting(order)) throw new BadRequestException('Accept it first');
    const record = obj(body ?? {});
    const details = { ...order.details };
    if (order.kind === 'custom_plan' || order.kind === 'plan_review') {
      const tripId = text(record.tripId, 'Trip', 64);
      const deliverable = obj(record.itinerary ?? {}, 'Itinerary');
      const storySlug = text(deliverable.storySlug, 'Story', 120);
      const itinerarySlug = text(deliverable.itinerarySlug, 'Itinerary', 120);
      if (order.kind === 'custom_plan' && !tripId && (!storySlug || !itinerarySlug)) {
        throw new BadRequestException('Attach the itinerary you made');
      }
      if (storySlug) {
        const story = this.store.getStories().find((item) => item.slug === storySlug);
        if (!story?.itineraries.some((item) => item.slug === itinerarySlug)) {
          throw new NotFoundException('That itinerary was not found');
        }
        details.deliverable = { storySlug, itinerarySlug };
      }
      if (tripId) details.deliverable = await this.giveTrip(user.id, order.buyerId, tripId);
    }
    if (order.kind === 'call') {
      const booking = this.booking(order.id);
      if (booking && Date.parse(booking.endsAt) > Date.now()) throw new BadRequestException('The call has not happened yet');
      if (booking) await this.commerce.put('bookings', { ...booking, status: 'done' });
    }
    const note = text(record.message, 'Message', 4000);
    if (note) await this.addMessage(order, user.id, note, [], false);
    const now = new Date().toISOString();
    const next = await this.change(order.id, (row) => ({ ...row, details: { ...row.details, ...(details.deliverable ? { deliverable: details.deliverable } : {}) }, status: 'delivered', deliveredAt: now, updatedAt: now }));
    const creator = this.notifications.nameOf(user.id);
    if (order.kind !== 'call') await this.tell(next, order.buyerId, { title: order.kind === 'custom_plan' ? `Your plan from ${creator} is ready` : `${creator} answered your ${called[order.kind]}`, body: details.deliverable ? 'Open it and start your trip from it' : '' });
    await this.notifications.settle(user.id, `order:${order.id}`);
    return this.view(next, user.id);
  }

  /** Hands a trip from the creator's builder to the buyer. A draft stays private to the two of them. */
  private async giveTrip(creatorId: string, buyerId: string, tripId: string) {
    const trip = this.planner.find('templates', (row) => row.id === tripId && row.creatorId === creatorId && row.status !== 'archived');
    if (!trip) throw new NotFoundException('That trip was not found');
    if (!this.planner.find('unlocks', (row) => row.templateId === trip.id && row.userId === buyerId)) {
      await this.planner.put('unlocks', {
        id: randomUUID(),
        templateId: trip.id,
        userId: buyerId,
        pricePaise: 0,
        provider: 'mock',
        createdAt: new Date().toISOString(),
      });
    }
    return { tripId: trip.id, title: trip.title };
  }

  async setMeetingLink(user: AuthUser, orderId: string, body: unknown) {
    const order = this.creatorOrder(user, orderId);
    const booking = this.booking(order.id);
    if (isWaiting(order)) throw new BadRequestException('Accept the call first');
    if (!booking || booking.status !== 'booked') throw new BadRequestException('This order has no booked call');
    const raw = text(obj(body).meetingUrl, 'Meeting link', 500);
    if (raw && !raw.startsWith('https://')) throw new BadRequestException('Meeting link must start with https://');
    await this.commerce.put('bookings', { ...booking, meetingUrl: raw });
    if (raw && raw !== booking.meetingUrl) await this.tell(order, order.buyerId, { title: `The link for your call with ${this.notifications.nameOf(user.id)} is ready`, body: when(booking.startsAt) });
    return this.view(order, user.id);
  }

  // ---- messages -------------------------------------------------------------------

  messages(user: AuthUser, orderId: string) {
    const order = this.partyOrder(user, orderId);
    return this.talk(order);
  }

  async postMessage(user: AuthUser, orderId: string, body: unknown) {
    const order = this.partyOrder(user, orderId);
    if (order.status === 'pending_payment') throw new BadRequestException('Messages open once the order is paid');
    if (['refunded', 'cancelled', 'expired'].includes(order.status)) throw new BadRequestException('This order is closed');
    const record = obj(body);
    const message = text(record.body, 'Message', 4000);
    const attachments = Array.isArray(record.attachments)
      ? record.attachments.slice(0, 6).map((item) => {
          const value = obj(item, 'Attachment');
          return { name: text(value.name, 'File name', 120, { required: true }), url: text(value.url, 'File link', 1000, { required: true }) };
        })
      : [];
    if (!message && attachments.length === 0) throw new BadRequestException('Write a message or attach something');
    // The app names its message, so one that is sent again after a bad connection is still one message.
    const id = text(record.id, 'Message id', 36);
    if (id && !uuid.test(id)) throw new BadRequestException('Message id is not valid');
    const known = () => (id ? this.commerce.find('messages', (row) => row.id === id) : undefined);
    const free = () => {
      if (known()) throw new ConflictException('That message was sent already');
    };
    const saved = known() ?? (await this.addMessage(order, user.id, message, attachments, true, free, id || undefined).catch((error: unknown) => {
      // Both tries came in at the same time.
      const other = known();
      if (other) return other;
      throw error;
    }));
    if (saved.orderId !== order.id || saved.senderId !== user.id) throw new ConflictException('That message id is taken');
    // A creator's first reply answers a Priority DM.
    if (order.kind === 'dm' && user.id === order.creatorId && needsCreator.includes(order.status)) {
      const now = new Date().toISOString();
      await this.change(order.id, (row) => (needsCreator.includes(row.status) ? { ...row, status: 'delivered', deliveredAt: now, updatedAt: now } : row));
    }
    // They have seen what they answer.
    await this.notifications.settle(user.id, `order:${order.id}`);
    return saved;
  }

  // ---- live -----------------------------------------------------------------------

  /** Everything that happens to this person's orders, on both sides, as it happens. */
  watch(user: AuthUser) {
    return this.live.open(user.id);
  }

  /** The order, and the message when that is what changed, to both of them. */
  private show(orderId: string, message?: OrderMessage) {
    const order = this.commerce.find('orders', (row) => row.id === orderId);
    if (!order || order.kind === 'content') return;
    for (const id of [order.buyerId, order.creatorId]) {
      // Not theirs to see before it is paid.
      if (id === order.creatorId && !order.paidAt) continue;
      this.live.send(id, message ? 'message' : 'order', () => ({ order: this.view(order, id), ...(message ? { message } : {}) }));
    }
  }

  /** The other one sees that they are writing. Nothing is kept. */
  typing(user: AuthUser, orderId: string) {
    const order = this.partyOrder(user, orderId);
    if (!talks.includes(order.status)) return;
    this.limit.take(`typing:${user.id}`, 40, Date.now(), 'Slow down a little');
    this.live.send(user.id === order.buyerId ? order.creatorId : order.buyerId, 'typing', () => ({ orderId: order.id }));
  }

  /** They have the conversation open: the other one sees it, and the bell has nothing left to say about it. */
  async seen(user: AuthUser, orderId: string) {
    const order = this.partyOrder(user, orderId);
    const side = sideOf(order, user.id);
    const newest = this.talk(order).filter((row) => row.senderId !== user.id).at(-1)?.createdAt ?? order.paidAt;
    if (newest && order.paidAt && newest > (seenOf(order)[side] ?? '')) {
      await this.change(order.id, (row) => ({ ...row, details: { ...row.details, seen: { ...seenOf(row), [side]: newest } } }));
    }
    await this.notifications.settle(user.id, `order:${order.id}`);
  }

  /** Oldest first. */
  private talk(order: Order) {
    return this.commerce.filter('messages', (row) => row.orderId === order.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** What a list and the page need to know of the messages, for one of the two. */
  private talkView(order: Order, viewerId: string) {
    if (order.kind === 'content') return {};
    const rows = this.talk(order);
    const side = sideOf(order, viewerId);
    const seen = seenOf(order);
    // Before it was kept who saw what, writing something meant having read the rest.
    const mine = rows.filter((row) => row.senderId === viewerId).at(-1)?.createdAt ?? '';
    const since = [seen[side] ?? '', mine].sort().at(-1)!;
    const last = rows.at(-1);
    return {
      unread: rows.filter((row) => row.senderId !== viewerId && row.createdAt > since).length,
      /** Up to when the other one has read. */
      seenAt: seen[side === 'buyer' ? 'creator' : 'buyer'],
      last: last && { body: last.body.replace(/\s+/g, ' ').slice(0, 140), file: last.attachments.length > 0, mine: last.senderId === viewerId, at: last.createdAt },
    };
  }

  /** Changes an order as it is now, whatever was read before. */
  private async change(orderId: string, how: (row: Order) => Order) {
    const next = await this.commerce.edit('orders', (row) => row.id === orderId, how);
    if (!next) throw new NotFoundException('That order was not found');
    return next;
  }

  // ---- files ----------------------------------------------------------------------

  /**
   * The creator has read a Priority DM and needs a file to answer it. This is
   * not the answer: the order stays open and its deadline stays as it is.
   */
  async askForFiles(user: AuthUser, orderId: string, body: unknown) {
    const order = this.creatorOrder(user, orderId);
    if (order.kind !== 'dm') throw new BadRequestException('Files can be asked for in a Priority DM');
    if (!takesFiles.includes(order.status)) throw new BadRequestException('This order is closed');
    const note = text(obj(body ?? {}).note, 'What you need', 300);
    if (this.filesOf(order).length >= maxFilesPerOrder) throw new BadRequestException(`They have sent ${maxFilesPerOrder} files already`);
    const now = new Date().toISOString();
    const next = await this.change(order.id, (row) => ({ ...row, details: { ...row.details, fileAsk: { note, askedAt: now } }, updatedAt: now }));
    await this.tell(next, order.buyerId, { kind: 'order_message', title: `${this.notifications.nameOf(user.id)} asked you for files`, body: 'PDFs or pictures, up to 10 MB each' });
    return this.view(next, user.id);
  }

  /** One file from the traveller, as the body of the request. It becomes a message of its own. */
  async sendFile(user: AuthUser, orderId: string, request: IncomingMessage) {
    const mayStill = () => {
      const order = this.partyOrder(user, orderId);
      if (order.buyerId !== user.id) throw new BadRequestException('Only the traveller sends files here');
      if (!takesFiles.includes(order.status)) throw new BadRequestException('This order is closed');
      const { left } = this.asked(order) ?? {};
      if (left === undefined) throw new BadRequestException('You can send files once the creator asks for them');
      if (!left) throw new BadRequestException(`You have sent all ${maxFilesPerAsk} files. The creator can ask for more.`);
      return order;
    };
    const order = mayStill();
    const { bytes: sent, mimeType, ext } = await readUpload(request, maxOrderFileBytes);
    const bytes = withoutPlace(sent, mimeType);
    const file: OrderFile = { id: randomUUID(), name: cleanFileName(nameFrom(request.headers['x-file-name']), ext), mimeType, sizeBytes: bytes.length };
    await saveFile(orderFilePath(file), bytes);
    try {
      const saved = await this.addMessage(order, user.id, '', [file], true, mayStill);
      await this.notifications.settle(user.id, `order:${order.id}`);
      return saved;
    } catch (error) {
      await deleteOrderFiles([file]);
      throw error;
    }
  }

  /** The traveller takes a file back. The message stays, so the creator knows. */
  async removeFile(user: AuthUser, orderId: string, fileId: string) {
    const order = this.partyOrder(user, orderId);
    const { message, file } = this.findFile(fileId, (row) => row.orderId === order.id && row.senderId === user.id);
    await this.commerce.put('messages', { ...message, body: message.body || 'File removed', attachments: message.attachments.filter((row) => row !== file) });
    await deleteOrderFiles([file]);
  }

  /** A short-lived link, so the phone can open the file in a viewer without a token. */
  fileLink(user: AuthUser, orderId: string, fileId: string) {
    const order = this.partyOrder(user, orderId);
    if (user.id !== order.buyerId && !creatorOpensFiles.includes(order.status)) throw new BadRequestException('This order was refunded, so its files are closed');
    const { file } = this.findFile(fileId, (row) => row.orderId === order.id);
    const expires = Math.floor(Date.now() / 1000) + FILE_LINK_SECONDS;
    return { url: `/order-files/${file.id}?exp=${expires}&sig=${signFile(`order:${file.id}`, expires)}`, expiresAt: new Date(expires * 1000).toISOString() };
  }

  async openFile(fileId: string, exp: string, sig: string) {
    if (!fileSignatureOk(`order:${fileId}`, exp, sig)) throw new NotFoundException('That link has expired');
    const { file } = this.findFile(fileId);
    const path = orderFilePath(file);
    if (!existsSync(path)) throw new NotFoundException('That file was not found');
    return { ...(await openFile(path)), mimeType: file.mimeType, fileName: file.name };
  }

  private findFile(fileId: string, match: (row: OrderMessage) => boolean = () => true) {
    const message = this.commerce.find('messages', (row) => match(row) && row.attachments.some((item) => isOrderFile(item) && item.id === fileId));
    const file = message?.attachments.filter(isOrderFile).find((item) => item.id === fileId);
    if (!message || !file) throw new NotFoundException('That file was not found');
    return { message, file };
  }

  private filesOf(order: Order, since = '') {
    return this.commerce.filter('messages', (row) => row.orderId === order.id && row.createdAt >= since).flatMap((row) => row.attachments.filter(isOrderFile));
  }

  /** What the creator asked for, and how many files can still come. */
  private asked(order: Order) {
    const ask = fileAsk(order);
    if (!ask) return undefined;
    const sent = this.filesOf(order, ask.askedAt).length;
    return { ...ask, sent, left: Math.max(0, Math.min(maxFilesPerAsk - sent, maxFilesPerOrder - this.filesOf(order).length)), open: takesFiles.includes(order.status) };
  }

  /** One line for the other side of an order. */
  private tell(order: Order, to: string, news: Pick<News, 'title'> & Partial<News>) {
    const from = to === order.buyerId ? order.creatorId : order.buyerId;
    return this.notifications.tell(to, { kind: 'order', topic: `order:${order.id}`, go: `/orders/${order.id}`, actorId: from, ...news });
  }

  private async addMessage(order: Order, senderId: string, body: string, attachments: OrderAttachment[], tell = true, check?: () => void, id: string = randomUUID()) {
    const row: OrderMessage = { id, orderId: order.id, senderId, body, attachments, createdAt: new Date().toISOString() };
    await this.commerce.put('messages', row, check);
    const name = this.notifications.nameOf(senderId);
    const first = order.kind === 'dm' && senderId === order.creatorId && needsCreator.includes(order.status);
    if (tell) await this.tell(order, senderId === order.buyerId ? order.creatorId : order.buyerId, { kind: 'order_message', title: first ? `${name} answered your Priority DM` : attachments.some(isOrderFile) ? `${name} sent you a file` : `${name} sent you a message`, joined: (count) => ({ title: `${name} sent you ${count} messages` }) });
    return row;
  }

  // ---- lists -------------------------------------------------------------------------

  mine(user: AuthUser) {
    return this.commerce
      .filter('orders', (row) => row.buyerId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((row) => this.view(row, user.id));
  }

  creatorOrders(user: AuthUser, query: { kind?: string; status?: string }) {
    const kinds = query.kind ? query.kind.split(',') : null;
    const statuses = query.status ? query.status.split(',') : null;
    return this.commerce
      .filter(
        'orders',
        (row) =>
          row.creatorId === user.id &&
          row.status !== 'pending_payment' &&
          row.status !== 'expired' &&
          (!kinds || kinds.includes(row.kind)) &&
          (!statuses || statuses.includes(row.status)),
      )
      .sort((a, b) => (a.dueAt ?? a.createdAt).localeCompare(b.dueAt ?? b.createdAt))
      .map((row) => this.view(row, user.id));
  }

  one(user: AuthUser, orderId: string) {
    return this.view(this.partyOrder(user, orderId), user.id);
  }

  earnings(user: AuthUser) {
    const orders = this.commerce.filter('orders', (row) => row.creatorId === user.id && row.kind !== 'content');
    const contentOrders = this.commerce.filter('orders', (row) => row.creatorId === user.id && row.kind === 'content');
    const net = (row: Order) => row.amountPaise - row.feePaise;
    const sum = (rows: Order[]) => inr(rows.reduce((total, row) => total + net(row), 0));
    const all = [...orders, ...contentOrders];
    const weekAgo = Date.now() - 7 * 24 * HOUR_MS;
    const settled = all.filter((row) => row.status === 'completed');
    return {
      platformFeePercent: this.creators.feePercent(user.id),
      share: this.creators.shareView(user.id),
      availableInr: sum(settled.filter((row) => !row.payoutId)),
      // A request nobody accepted is not theirs yet.
      pendingInr: sum(all.filter((row) => !isWaiting(row) && ['paid', 'in_progress', 'delivered'].includes(row.status))),
      paidOutInr: sum(settled.filter((row) => row.payoutId)),
      refundedCount: all.filter((row) => row.status === 'refunded').length,
      last7Days: {
        orders: all.filter((row) => row.paidAt && Date.parse(row.paidAt) > weekAgo).length,
        earnedInr: sum(all.filter((row) => row.paidAt && Date.parse(row.paidAt) > weekAgo && row.status !== 'refunded' && !isWaiting(row))),
      },
      byKind: serviceKinds.concat([]).map((kind) => ({
        kind,
        count: orders.filter((row) => row.kind === kind && row.status === 'completed').length,
        earnedInr: sum(orders.filter((row) => row.kind === kind && row.status === 'completed')),
      })),
      payouts: this.commerce
        .filter('payouts', (row) => row.creatorId === user.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((row) => ({ id: row.id, amountInr: inr(row.amountPaise), status: row.status, orderCount: row.orderIds.length, createdAt: row.createdAt })),
    };
  }

  /** Admin: record a payout per creator for completed, unpaid orders. Nothing is sent while payments are mocked. */
  async runPayouts() {
    const due = this.commerce.filter('orders', (row) => row.status === 'completed' && !row.payoutId && row.amountPaise > row.feePaise);
    const byCreator = new Map<string, Order[]>();
    for (const row of due) byCreator.set(row.creatorId, [...(byCreator.get(row.creatorId) ?? []), row]);
    const created = [];
    for (const [creatorId, rows] of byCreator) {
      const payout = {
        id: randomUUID(),
        creatorId,
        amountPaise: rows.reduce((total, row) => total + row.amountPaise - row.feePaise, 0),
        orderIds: rows.map((row) => row.id),
        status: 'recorded' as const,
        providerRef: '',
        createdAt: new Date().toISOString(),
      };
      await this.commerce.put('payouts', payout);
      await this.commerce.put(
        'orders',
        rows.map((row) => ({ ...row, payoutId: payout.id, updatedAt: payout.createdAt })),
      );
      created.push({ ...payout, amountInr: inr(payout.amountPaise) });
    }
    return created;
  }

  needsYou(creatorId: string) {
    return this.commerce
      .filter('orders', (row) => row.creatorId === creatorId && needsCreator.includes(row.status))
      .sort((a, b) => (a.dueAt ?? '').localeCompare(b.dueAt ?? ''))
      .map((row) => this.view(row, creatorId));
  }

  // ---- background rules ---------------------------------------------------------------

  /** Expire unpaid holds, refund what was not accepted or answered in time, auto-complete. Runs every minute. */
  async sweep(now = new Date()) {
    const time = now.getTime();
    for (const { id } of this.commerce.all('orders').slice()) {
      await this.remind(this.requireOrder(id), time);
      // Read again: the ones before it took a while, and this one may have been answered since.
      const order = this.requireOrder(id);
      if (order.status === 'pending_payment' && order.expiresAt && Date.parse(order.expiresAt) <= time) {
        await this.expire(order);
      } else if (isWaiting(order) && order.dueAt && Date.parse(order.dueAt) <= time) {
        await this.refund(order, 'not_accepted', 'The creator did not accept in time');
      } else if (
        (order.kind === 'dm' || order.kind === 'custom_plan' || order.kind === 'plan_review') &&
        needsCreator.includes(order.status) &&
        order.dueAt &&
        Date.parse(order.dueAt) <= time
      ) {
        await this.refund(order, 'missed_deadline', 'The creator did not deliver in time');
      } else if (order.kind === 'call' && order.status === 'in_progress') {
        const booking = this.booking(order.id);
        if (booking && Date.parse(booking.endsAt) + 24 * HOUR_MS <= time) {
          await this.commerce.put('bookings', { ...booking, status: 'done' });
          await this.commerce.put('orders', { ...order, status: 'completed', deliveredAt: booking.endsAt, completedAt: now.toISOString(), updatedAt: now.toISOString() });
        }
      } else if (order.status === 'delivered' && order.deliveredAt && Date.parse(order.deliveredAt) + AUTO_COMPLETE_MS <= time) {
        await this.commerce.put('orders', { ...order, status: 'completed', completedAt: now.toISOString(), updatedAt: now.toISOString() });
      }
    }
  }

  /** A deadline or a call that is close. */
  private async remind(order: Order, time: number) {
    if (!needsCreator.includes(order.status)) return;
    const left = (at: string | null) => (at ? Date.parse(at) - time : -1);
    const soon = (at: string | null, ms: number) => left(at) > 0 && left(at) <= ms;
    if (isWaiting(order) || order.kind !== 'call') {
      const whole = order.dueAt && order.paidAt ? Date.parse(order.dueAt) - Date.parse(order.paidAt) : 0;
      if (!soon(order.dueAt, Math.min(DUE_SOON_MS, whole / 4))) return;
      const [yes, once] = isWaiting(order) ? ['Accept', 'accept'] : ['Answer', 'due'];
      await this.tell(order, order.creatorId, { kind: 'order_reminder', title: `${this.notifications.nameOf(order.buyerId)} is waiting for your answer`, body: `${yes} by ${when(order.dueAt!)}, or they are refunded`, once: `${once}:${order.id}` });
      return;
    }
    const booking = this.booking(order.id);
    if (booking?.status !== 'booked') return;
    if (!booking.meetingUrl && soon(booking.startsAt, 24 * HOUR_MS)) await this.tell(order, order.creatorId, { kind: 'order_reminder', title: `Add a link for your call with ${this.notifications.nameOf(order.buyerId)}`, body: `It starts ${when(booking.startsAt)}`, once: `link:${booking.id}` });
    if (!soon(booking.startsAt, HOUR_MS)) return;
    for (const [to, from] of [[order.buyerId, order.creatorId], [order.creatorId, order.buyerId]]) {
      await this.tell(order, to, { kind: 'order_reminder', title: `Your call with ${this.notifications.nameOf(from)} starts soon`, body: when(booking.startsAt), once: `call:${booking.id}` });
    }
  }

  private async expire(order: Order) {
    await this.close(order, 'expired');
  }

  private async close(order: Order, status: 'expired' | 'cancelled') {
    const booking = this.booking(order.id);
    if (booking && booking.status === 'held') await this.commerce.put('bookings', { ...booking, status: 'cancelled' });
    const open = this.commerce.filter('payments', (row) => row.orderId === order.id && row.status === 'created');
    if (open.length) await this.commerce.put('payments', open.map((row) => ({ ...row, status: 'failed' as const })));
    await this.commerce.put('orders', { ...order, status, expiresAt: null, updatedAt: new Date().toISOString() });
  }

  /** Full refund (mock): records a refund payment, frees the call slot, closes the order. */
  private async refund(order: Order, reason: string, note: string) {
    const now = new Date().toISOString();
    await this.commerce.put('payments', {
      id: randomUUID(),
      orderId: order.id,
      direction: 'refund',
      provider: this.creators.settings().paymentProvider,
      providerRef: `mock_refund_${randomUUID().slice(0, 8)}`,
      amountPaise: order.amountPaise,
      status: 'succeeded',
      raw: { reason, note },
      createdAt: now,
    });
    const booking = this.booking(order.id);
    if (booking && booking.status !== 'cancelled') await this.commerce.put('bookings', { ...booking, status: 'cancelled' });
    const next: Order = { ...order, status: 'refunded', refundReason: reason, updatedAt: now };
    await this.commerce.put('orders', next);
    const creator = this.notifications.nameOf(order.creatorId);
    await this.notifications.settle(order.creatorId, `order:${order.id}`);
    await this.tell(next, order.buyerId, { title: reason === 'missed_deadline' ? `${creator} did not answer in time` : reason === 'not_accepted' ? `${creator} did not accept in time` : `${creator} cannot do your ${called[order.kind]}`, body: 'You get all of it back' });
    if (reason === 'missed_deadline' || reason === 'not_accepted') await this.tell(next, order.creatorId, { title: `You missed the deadline for ${this.notifications.nameOf(order.buyerId)}`, body: 'They were refunded' });
    return next;
  }

  // ---- helpers -----------------------------------------------------------------------------

  private contentOrder(user: AuthUser, record: Record<string, unknown>): Partial<Order> {
    const ref = obj(record.ref, 'Item');
    const storySlug = text(ref.storySlug, 'Story', 120, { required: true });
    const itemKind = oneOf(ref.itemKind, ['spot', 'itinerary', 'blog'] as const, 'Item kind');
    const itemId = text(ref.itemId, 'Item', 120, { required: true });
    const story = this.store.getStories().find((item) => item.slug === storySlug);
    if (!story || story.archived || story.deletedAt) throw new NotFoundException('That story was not found');
    const list =
      itemKind === 'spot'
        ? story.spots.map((item) => ({ ...item }))
        : itemKind === 'itinerary'
          ? story.itineraries.map((item) => ({ id: item.slug, ...item }))
          : (story.blogs ?? []).map((item) => ({ id: item.slug, ...item }));
    const item = list.find((entry) => entry.id === itemId && !entry.archived && !entry.deletedAt);
    if (!item) throw new NotFoundException('That item was not found');
    if (!item.purchaseOnly) throw new BadRequestException('That item is free');
    const owned = this.store
      .getPurchases()
      .some((row) => row.buyerId === user.id && row.storySlug === storySlug && row.kind === itemKind && row.itemId === itemId);
    if (owned) throw new ConflictException('You already own this');
    const owner = this.store
      .getProfiles()
      .find((profile) => profile.id === story.ownerId || profile.username === story.creator.username);
    if (!owner) throw new NotFoundException('That creator was not found');
    if (owner.id === user.id) throw new BadRequestException('You cannot buy your own content');
    return { creatorId: owner.id, ref: { storySlug, itemKind, itemId }, amountPaise: (item.priceInr ?? 99) * 100 };
  }

  private async unlockContent(order: Order) {
    const purchase: ContentPurchase = {
      id: order.id,
      buyerId: order.buyerId,
      storySlug: order.ref.storySlug,
      kind: order.ref.itemKind as ContentPurchase['kind'],
      itemId: order.ref.itemId,
      priceInr: Math.round(order.amountPaise / 100),
      createdAt: order.paidAt ?? new Date().toISOString(),
    };
    await this.store.recordPurchase(purchase);
  }

  private serviceDetails(kind: OrderKind, value: unknown): Record<string, unknown> {
    const record = obj(value ?? {}, 'Details');
    if (kind === 'dm') {
      return { question: text(record.question, 'Your question', 2000, { required: true }), tripSlug: text(record.tripSlug, 'Trip', 120) };
    }
    if (kind === 'call') {
      return { topic: text(record.topic, 'What to cover', 1000) };
    }
    const brief = obj(record.brief ?? {}, 'Brief');
    return {
      tripSlug: text(record.tripSlug, 'Trip', 120),
      note: text(record.note, 'Note', 2000),
      brief: {
        destination: text(brief.destination, 'Destination', 120, { required: kind === 'custom_plan' }),
        startDate: text(brief.startDate, 'Start date', 20),
        days: typeof brief.days === 'number' ? Math.max(1, Math.min(30, Math.round(brief.days))) : null,
        travellers: typeof brief.travellers === 'number' ? Math.max(1, Math.min(20, Math.round(brief.travellers))) : null,
        vibe: Array.isArray(brief.vibe) ? brief.vibe.filter((item): item is string => typeof item === 'string').slice(0, 8) : [],
        budget: text(brief.budget, 'Budget', 40),
        bookingHelp: Array.isArray(brief.bookingHelp)
          ? brief.bookingHelp.filter((item): item is string => typeof item === 'string').slice(0, 6)
          : [],
      },
    };
  }

  private booking(orderId: string) {
    return this.commerce.find('bookings', (row) => row.orderId === orderId);
  }

  private requireOrder(orderId: string) {
    const order = this.commerce.find('orders', (row) => row.id === orderId);
    if (!order) throw new NotFoundException('That order was not found');
    return order;
  }

  private creatorOrder(user: AuthUser, orderId: string) {
    const order = this.requireOrder(orderId);
    if (order.creatorId !== user.id) throw new NotFoundException('That order was not found');
    return order;
  }

  private partyOrder(user: AuthUser, orderId: string) {
    const order = this.requireOrder(orderId);
    if (order.creatorId !== user.id && order.buyerId !== user.id) throw new NotFoundException('That order was not found');
    return order;
  }

  /** What makes up `feeInr`, as it was when they were booked. Older orders only know the sum. */
  private why(order: Order) {
    if (typeof order.paymentFeePaise !== 'number' || typeof order.shareBps !== 'number') return {};
    return { paymentFeeInr: inr(order.paymentFeePaise), travelhuesFeeInr: inr(order.feePaise - order.paymentFeePaise), sharePercent: order.shareBps / 100 };
  }

  view(order: Order, viewerId: string) {
    const profiles = this.store.getProfiles();
    const person = (id: string) => {
      const profile = profiles.find((item) => item.id === id);
      return profile ? { id, username: profile.username, displayName: profile.displayName, avatarUrl: profile.avatarUrl } : { id, username: '', displayName: '', avatarUrl: '' };
    };
    const booking = this.booking(order.id);
    const isCreator = viewerId === order.creatorId;
    const { fileAsk: _ask, seen: _seen, ...details } = order.details;
    return {
      id: order.id,
      kind: order.kind,
      status: order.status,
      role: isCreator ? 'creator' : 'buyer',
      buyer: person(order.buyerId),
      creator: person(order.creatorId),
      ref: order.ref,
      details,
      fileAsk: this.asked(order),
      ...this.talkView(order, viewerId),
      amountInr: inr(order.amountPaise),
      ...(isCreator ? { feeInr: inr(order.feePaise), youGetInr: inr(order.amountPaise - order.feePaise), ...this.why(order) } : {}),
      refundReason: order.refundReason || undefined,
      expiresAt: order.expiresAt,
      dueAt: order.dueAt,
      paidAt: order.paidAt,
      deliveredAt: order.deliveredAt,
      completedAt: order.completedAt,
      call: booking
        ? { startsAt: booking.startsAt, endsAt: booking.endsAt, status: booking.status, meetingUrl: booking.status === 'booked' ? booking.meetingUrl : '' }
        : undefined,
      createdAt: order.createdAt,
    };
  }
}

type Seen = { buyer?: string; creator?: string };
/** Kept with the order: the newest message each of them has had on their screen. */
const seenOf = (order: Order) => (order.details.seen ?? {}) as Seen;
const sideOf = (order: Order, userId: string) => (userId === order.creatorId ? 'creator' : 'buyer');

/** Most people here are in India, so times are said that way. */
function when(at: string) {
  return `${new Date(at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })} India time`;
}

/** The name comes in a header, so it is in no address and no log. */
function nameFrom(header: string | string[] | undefined) {
  try {
    return decodeURIComponent(typeof header === 'string' ? header : '');
  } catch {
    return '';
  }
}
