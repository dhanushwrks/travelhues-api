import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { isHeld } from '../controls/held.js';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth.user.js';
import { StoreService } from '../store/store.service.js';
import { publicHttpUrl, readOpenGraph } from '../trips/link-preview.js';
import { TripAccessService } from '../trips/trip-access.service.js';
import { CommerceStore } from './commerce.store.js';
import { bool, obj, oneOf, rupees, text } from './commerce.parse.js';
import { inr, type AffiliateKit, type KitCategory, type KitItem, type PackingItem } from './commerce.types.js';

const categories = ['pack', 'gadgets', 'book'] as const;

/** Known store hosts → display names. Anything else shows its domain. */
const storeNames: [RegExp, string][] = [
  [/(^|\.)amazon\.|amzn\.(to|in)$/i, 'Amazon'],
  [/(^|\.)flipkart\.com$|fkrt\.it$/i, 'Flipkart'],
  [/(^|\.)myntra\.com$/i, 'Myntra'],
  [/(^|\.)decathlon\./i, 'Decathlon'],
  [/(^|\.)booking\.com$/i, 'Booking.com'],
  [/(^|\.)agoda\./i, 'Agoda'],
  [/(^|\.)airbnb\./i, 'Airbnb'],
  [/(^|\.)klook\.com$/i, 'Klook'],
  [/(^|\.)getyourguide\./i, 'GetYourGuide'],
  [/(^|\.)makemytrip\.com$/i, 'MakeMyTrip'],
];

export function storeName(url: URL) {
  const host = url.hostname.replace(/^www\./, '');
  return storeNames.find(([pattern]) => pattern.test(host))?.[1] ?? host;
}

/**
 * Affiliate kits. Creators paste their own affiliate links (no central
 * program or commission split yet); TravelHues logs views and clicks and
 * sends every buy tap through `/r/kits/items/:id`.
 */
@Injectable()
export class KitsService {
  constructor(
    private readonly commerce: CommerceStore,
    private readonly store: StoreService,
    private readonly trips: TripAccessService,
  ) {}

  // ---- creator -------------------------------------------------------------------

  mine(user: AuthUser) {
    return this.commerce
      .filter('kits', (kit) => kit.creatorId === user.id && kit.status !== 'archived')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((kit) => this.creatorView(kit));
  }

  one(user: AuthUser, id: string) {
    return this.creatorView(this.ownKit(user, id));
  }

  async create(user: AuthUser, body: unknown) {
    const record = obj(body);
    const now = new Date().toISOString();
    const kit: AffiliateKit = {
      id: randomUUID(),
      creatorId: user.id,
      title: text(record.title, 'Kit name', 80, { required: true }),
      destination: text(record.destination, 'Destination', 80),
      note: text(record.note, 'Note', 600),
      coverUrl: '',
      status: 'draft',
      disclosureAcceptedAt: null,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.commerce.put('kits', kit);
    return this.creatorView(kit);
  }

  async update(user: AuthUser, id: string, body: unknown) {
    const kit = this.ownKit(user, id);
    const record = obj(body);
    const next = { ...kit, updatedAt: new Date().toISOString() };
    if ('title' in record) next.title = text(record.title, 'Kit name', 80, { required: true });
    if ('destination' in record) next.destination = text(record.destination, 'Destination', 80);
    if ('note' in record) next.note = text(record.note, 'Note', 600);
    if ('coverUrl' in record) next.coverUrl = record.coverUrl ? publicHttpUrl(text(record.coverUrl, 'Cover', 1000)).toString() : '';
    await this.commerce.put('kits', next);
    return this.creatorView(next);
  }

  async archive(user: AuthUser, id: string) {
    const kit = this.ownKit(user, id);
    await this.commerce.put('kits', { ...kit, status: 'archived', updatedAt: new Date().toISOString() });
  }

  async publish(user: AuthUser, id: string, body: unknown) {
    const kit = this.ownKit(user, id);
    if (!bool(obj(body).disclosureAccepted, 'Disclosure')) {
      throw new BadRequestException('Confirm the affiliate disclosure to publish');
    }
    if (!this.items(kit.id).length) throw new BadRequestException('Add at least one item first');
    const now = new Date().toISOString();
    const next = { ...kit, status: 'published' as const, disclosureAcceptedAt: now, publishedAt: kit.publishedAt ?? now, updatedAt: now };
    await this.commerce.put('kits', next);
    return this.creatorView(next);
  }

  /** Paste a link: fills title and image from the page when not given. */
  async addItem(user: AuthUser, kitId: string, body: unknown) {
    const kit = this.ownKit(user, kitId);
    const record = obj(body);
    const url = publicHttpUrl(text(record.url, 'Link', 1000, { required: true }));
    const items = this.items(kit.id);
    if (items.length >= 60) throw new BadRequestException('A kit holds at most 60 items');
    let title = text(record.title, 'Item name', 120);
    let imageUrl = record.imageUrl ? publicHttpUrl(text(record.imageUrl, 'Image', 1000)).toString() : '';
    if (!title || !imageUrl) {
      const preview = await readOpenGraph(url.toString()).catch(() => ({ title: '', image: '' }));
      title ||= preview.title.slice(0, 120);
      imageUrl ||= preview.image;
    }
    const item: KitItem = {
      id: randomUUID(),
      kitId: kit.id,
      category: oneOf(record.category ?? 'pack', categories, 'Category') as KitCategory,
      title: title || storeName(url),
      imageUrl,
      store: text(record.store, 'Store', 60) || storeName(url),
      url: url.toString(),
      pricePaise: record.priceInr === undefined || record.priceInr === null ? null : rupees(record.priceInr, 'Price'),
      note: text(record.note, 'Note', 300),
      position: items.length,
      createdAt: new Date().toISOString(),
    };
    await this.commerce.put('kitItems', item);
    await this.touch(kit);
    return this.itemView(item, true);
  }

  async updateItem(user: AuthUser, kitId: string, itemId: string, body: unknown) {
    const kit = this.ownKit(user, kitId);
    const item = this.items(kit.id).find((row) => row.id === itemId);
    if (!item) throw new NotFoundException('That item was not found');
    const record = obj(body);
    const next = { ...item };
    if ('title' in record) next.title = text(record.title, 'Item name', 120, { required: true });
    if ('category' in record) next.category = oneOf(record.category, categories, 'Category');
    if ('note' in record) next.note = text(record.note, 'Note', 300);
    if ('store' in record) next.store = text(record.store, 'Store', 60);
    if ('priceInr' in record) next.pricePaise = record.priceInr === null ? null : rupees(record.priceInr, 'Price');
    if ('url' in record) next.url = publicHttpUrl(text(record.url, 'Link', 1000, { required: true })).toString();
    if ('position' in record && typeof record.position === 'number') {
      const ordered = this.items(kit.id).filter((row) => row.id !== item.id);
      ordered.splice(Math.max(0, Math.min(ordered.length, Math.round(record.position))), 0, next);
      await this.commerce.put('kitItems', ordered.map((row, position) => ({ ...(row.id === next.id ? next : row), position })));
    } else {
      await this.commerce.put('kitItems', next);
    }
    await this.touch(kit);
    return this.itemView(this.items(kit.id).find((row) => row.id === itemId)!, true);
  }

  async removeItem(user: AuthUser, kitId: string, itemId: string) {
    const kit = this.ownKit(user, kitId);
    if (!this.items(kit.id).some((row) => row.id === itemId)) throw new NotFoundException('That item was not found');
    await this.commerce.remove('kitItems', (row) => row.id === itemId);
    await this.commerce.put('kitItems', this.items(kit.id).map((row, position) => ({ ...row, position })));
    await this.touch(kit);
  }

  // ---- traveler -------------------------------------------------------------------

  async publicKit(id: string, viewerId?: string) {
    const kit = this.commerce.find('kits', (row) => row.id === id);
    if (!kit || ((kit.status !== 'published' || isHeld(kit.creatorId)) && kit.creatorId !== viewerId)) throw new NotFoundException('That kit was not found');
    if (kit.status === 'published' && kit.creatorId !== viewerId) await this.log(kit.id, null, viewerId ?? null, 'view');
    const creator = this.store.getProfiles().find((profile) => profile.id === kit.creatorId);
    const items = this.items(kit.id);
    return {
      id: kit.id,
      title: kit.title,
      destination: kit.destination,
      note: kit.note,
      coverUrl: kit.coverUrl || items[0]?.imageUrl || '',
      disclosure: 'Some links here are affiliate links. The creator may earn a commission when you buy, at no extra cost to you.',
      creator: creator
        ? { username: creator.username, displayName: creator.displayName, avatarUrl: creator.avatarUrl }
        : null,
      categories: categories
        .map((category) => ({ category, items: items.filter((item) => item.category === category).map((item) => this.itemView(item, false)) }))
        .filter((group) => group.items.length > 0),
      totalInr: inr(items.reduce((sum, item) => sum + (item.pricePaise ?? 0), 0)),
    };
  }

  /** Logs the click and returns where to send the traveler. */
  async clickThrough(itemId: string, viewerId?: string) {
    const item = this.commerce.find('kitItems', (row) => row.id === itemId);
    const kit = item && this.commerce.find('kits', (row) => row.id === item.kitId);
    if (!item || !kit || kit.status !== 'published') throw new NotFoundException('That link was not found');
    await this.log(kit.id, item.id, viewerId ?? null, 'click');
    return item.url;
  }

  // ---- packing list (per trip) -------------------------------------------------

  packing(user: AuthUser, slug: string) {
    this.trips.requireTrip(user, slug);
    return this.commerce
      .filter('packing', (row) => row.storySlug === slug)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async addPacking(user: AuthUser, slug: string, body: unknown) {
    this.requireEditor(user, slug);
    const record = obj(body);
    const row: PackingItem = {
      id: randomUUID(),
      storySlug: slug,
      title: text(record.title, 'Item', 120, { required: true }),
      category: oneOf(record.category ?? 'pack', categories, 'Category'),
      kitItemId: null,
      have: false,
      addedBy: user.id,
      createdAt: new Date().toISOString(),
    };
    await this.commerce.put('packing', row);
    return row;
  }

  /** "Add all" from a kit. Skips items already on the list. */
  async addKitToPacking(user: AuthUser, slug: string, kitId: string) {
    this.requireEditor(user, slug);
    const kit = this.commerce.find('kits', (row) => row.id === kitId && row.status === 'published');
    if (!kit) throw new NotFoundException('That kit was not found');
    const existing = new Set(this.commerce.filter('packing', (row) => row.storySlug === slug).map((row) => row.kitItemId));
    const now = new Date().toISOString();
    const rows: PackingItem[] = this.items(kit.id)
      .filter((item) => item.category !== 'book' && !existing.has(item.id))
      .map((item) => ({ id: randomUUID(), storySlug: slug, title: item.title, category: item.category, kitItemId: item.id, have: false, addedBy: user.id, createdAt: now }));
    if (rows.length) {
      await this.commerce.put('packing', rows);
      await this.log(kit.id, null, user.id, 'add_to_list');
    }
    return { added: rows.length, items: this.packing(user, slug) };
  }

  async updatePacking(user: AuthUser, slug: string, id: string, body: unknown) {
    this.trips.requireTrip(user, slug);
    const row = this.commerce.find('packing', (item) => item.storySlug === slug && item.id === id);
    if (!row) throw new NotFoundException('That item was not found');
    const record = obj(body);
    const next = { ...row };
    if ('have' in record) next.have = bool(record.have, 'Have it');
    if ('title' in record) {
      this.requireEditor(user, slug);
      next.title = text(record.title, 'Item', 120, { required: true });
    }
    await this.commerce.put('packing', next);
    return next;
  }

  async removePacking(user: AuthUser, slug: string, id: string) {
    this.requireEditor(user, slug);
    if (!this.commerce.find('packing', (item) => item.storySlug === slug && item.id === id)) {
      throw new NotFoundException('That item was not found');
    }
    await this.commerce.remove('packing', (item) => item.id === id);
  }

  // ---- helpers -------------------------------------------------------------------

  private requireEditor(user: AuthUser, slug: string) {
    const { role } = this.trips.requireTrip(user, slug);
    if (role === 'viewer') throw new BadRequestException('Viewers cannot change the packing list');
  }

  private items(kitId: string) {
    return this.commerce.filter('kitItems', (row) => row.kitId === kitId).sort((a, b) => a.position - b.position);
  }

  private ownKit(user: AuthUser, id: string) {
    const kit = this.commerce.find('kits', (row) => row.id === id && row.creatorId === user.id && row.status !== 'archived');
    if (!kit) throw new NotFoundException('That kit was not found');
    return kit;
  }

  private async touch(kit: AffiliateKit) {
    const items = this.items(kit.id);
    await this.commerce.put('kits', { ...kit, coverUrl: kit.coverUrl || items[0]?.imageUrl || '', updatedAt: new Date().toISOString() });
  }

  private async log(kitId: string, kitItemId: string | null, userId: string | null, event: 'view' | 'click' | 'add_to_list') {
    await this.commerce.put('kitEvents', { id: randomUUID(), kitId, kitItemId, userId, event, createdAt: new Date().toISOString() });
  }

  private creatorView(kit: AffiliateKit) {
    const items = this.items(kit.id);
    const counts = this.commerce.kitCount(kit.id);
    return {
      ...kit,
      items: items.map((item) => this.itemView(item, true)),
      totalInr: inr(items.reduce((sum, item) => sum + (item.pricePaise ?? 0), 0)),
      stats: { views: counts.view, clicks: counts.click, addedToLists: counts.add_to_list },
    };
  }

  private itemView(item: KitItem, own: boolean) {
    return {
      id: item.id,
      category: item.category,
      title: item.title,
      imageUrl: item.imageUrl,
      store: item.store,
      priceInr: inr(item.pricePaise),
      note: item.note,
      position: item.position,
      /** Travelers always go through the logged redirect. */
      buyPath: `/r/kits/items/${item.id}`,
      ...(own ? { url: item.url } : {}),
    };
  }
}
