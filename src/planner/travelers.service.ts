import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { maxTravelers, parseTraveler, parseVisas } from './before-you-go.js';
import { PlannerStore } from './planner.store.js';
import type { Traveler } from './planner.types.js';

/** The people someone travels with, when their passports run out, and the visas they hold. Only their owner sees or changes them. */
@Injectable()
export class TravelersService {
  constructor(private readonly planner: PlannerStore) {}

  list(user: { id: string }) {
    const rows = this.planner.filter('travelers', (row) => row.ownerId === user.id).sort((a, b) => Number(b.isMe) - Number(a.isMe) || a.createdAt.localeCompare(b.createdAt));
    return { travelers: rows.map(({ id, name, isMe, passportCountry, passportExpiry, visas = [] }) => ({ id, name, isMe, passportCountry, passportExpiry, visas })) };
  }

  async add(user: { id: string }, body: unknown) {
    const input = { ...parseTraveler(body), ...parseVisas(body) };
    if (this.planner.filter('travelers', (row) => row.ownerId === user.id).length >= maxTravelers) throw new BadRequestException(`Up to ${maxTravelers} travellers`);
    const now = new Date().toISOString();
    const row: Traveler = { id: randomUUID(), ownerId: user.id, ...input, createdAt: now, updatedAt: now };
    await this.save(row);
    return { ...this.list(user), id: row.id };
  }

  async edit(user: { id: string }, id: string, body: unknown) {
    await this.save({ ...this.own(user, id), ...parseTraveler(body), ...parseVisas(body), updatedAt: new Date().toISOString() });
    return this.list(user);
  }

  async remove(user: { id: string }, id: string) {
    this.own(user, id);
    await this.planner.remove('travelers', (row) => row.id === id);
    return this.list(user);
  }

  private own(user: { id: string }, id: string): Traveler {
    const row = this.planner.find('travelers', (item) => item.id === id && item.ownerId === user.id);
    if (!row) throw new NotFoundException('That traveller was not found');
    return row;
  }

  /** Only one of them is you, so marking someone else moves it. */
  private async save({ visas, ...rest }: Traveler) {
    // An empty list is only sent to clear one: saving works before the visas column is there.
    const cleared = !!this.planner.find('travelers', (item) => item.id === rest.id)?.visas?.length;
    const row: Traveler = visas?.length || cleared ? { ...rest, visas: visas ?? [] } : rest;
    const before = row.isMe ? this.planner.filter('travelers', (item) => item.ownerId === row.ownerId && item.isMe && item.id !== row.id) : [];
    if (before.length) await this.planner.put('travelers', before.map((item) => ({ ...item, isMe: false })));
    await this.planner.put('travelers', row);
  }
}
