import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CreatorInvite, Profile, WaitlistRequest } from '../people/people.types.js';
import { StoreService } from './store.service.js';

type Write = { table: string; kind: 'upsert' | 'update' | 'delete'; rows: Record<string, unknown>[] | string[] };

/** A store that is connected to a database which only writes down what it was asked. */
async function store(problem: (table: string) => string | undefined = () => undefined) {
  const writes: Write[] = [];
  const answer = (table: string) => Promise.resolve({ error: problem(table) ? { message: problem(table)! } : null });
  const supabase = {
    from: (table: string) => ({
      upsert: (rows: Record<string, unknown> | Record<string, unknown>[]) => {
        writes.push({ table, kind: 'upsert', rows: [rows].flat() });
        return answer(table);
      },
      update: (row: Record<string, unknown>) => ({
        in: (_: string, keys: string[]) => {
          writes.push({ table, kind: 'update', rows: [{ ...row, keys }] });
          return answer(table);
        },
      }),
      delete: () => ({
        in: (_: string, keys: string[]) => {
          writes.push({ table, kind: 'delete', rows: keys });
          return answer(table);
        },
      }),
    }),
  };
  const service = new StoreService();
  Object.assign(service, { supabase, databaseReady: true });
  await service.updateCommunity((draft) => {
    draft.profiles.push(person('one'), person('two'));
    draft.waitlist.push(request('r1'));
    draft.invites.push(invite('old', 'r1'));
  }).catch(() => undefined);
  writes.length = 0;
  return { service, writes };
}

const person = (id: string) => ({ id, role: 'traveler', email: `${id}@example.com`, username: id, displayName: id, homeAirport: '', hasPassword: true, usernameChangedAt: null, countriesTraveled: [] }) as unknown as Profile;
const request = (id: string) => ({ id, status: 'pending', createdAt: '2026-12-01T00:00:00.000Z', name: 'Asha', country: 'IN', dateOfBirth: '', socials: [], handle: 'asha', bio: '', hobbies: [], countriesTraveled: [] }) as WaitlistRequest;
const invite = (token: string, waitlistId: string | null = null): CreatorInvite => ({ token, createdAt: '2026-12-01T00:00:00.000Z', expiresAt: '2026-12-08T00:00:00.000Z', usedAt: null, waitlistId });

describe('profiles, requests and invites in the database', () => {
  let folder: string;
  const path = process.env.STORE_PATH;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'store-'));
    process.env.STORE_PATH = join(folder, 'store.json');
  });
  afterEach(() => {
    if (path === undefined) delete process.env.STORE_PATH;
    else process.env.STORE_PATH = path;
  });

  it('writes a new invite, so a restart does not lose it', async () => {
    const { service, writes } = await store();
    await service.updateCommunity((draft) => void draft.invites.push(invite('new')));
    expect(writes).toEqual([
      { table: 'creator_invites', kind: 'upsert', rows: [{ token: 'new', created_at: '2026-12-01T00:00:00.000Z', expires_at: '2026-12-08T00:00:00.000Z', used_at: null, waitlist_id: null }] },
    ]);
  });

  it('writes a used invite, and removes one that was taken back', async () => {
    const { service, writes } = await store();
    await service.updateCommunity((draft) => void (draft.invites[0].usedAt = '2026-12-02T00:00:00.000Z'));
    await service.updateCommunity((draft) => void (draft.invites = []));
    expect(writes[0].rows[0]).toMatchObject({ token: 'old', used_at: '2026-12-02T00:00:00.000Z' });
    expect(writes[1]).toEqual({ table: 'creator_invites', kind: 'delete', rows: ['old'] });
  });

  it('writes a request before the invite that names it', async () => {
    const { service, writes } = await store();
    await service.updateCommunity((draft) => {
      draft.invites.push(invite('new', 'r2'));
      draft.waitlist.push(request('r2'));
      draft.waitlist[0].status = 'accepted';
    });
    expect(writes.map((row) => [row.table, row.rows.length])).toEqual([['waitlist', 2], ['creator_invites', 1]]);
    expect(writes[0].rows[0]).toMatchObject({ id: 'r1', status: 'accepted', date_of_birth: '' });
  });

  it('writes only the profile that changed', async () => {
    const { service, writes } = await store();
    await service.updateCommunity((draft) => void (draft.profiles[1].countriesTraveled = ['JP']));
    expect(writes).toHaveLength(1);
    expect(writes[0].rows[0]).toMatchObject({ id: 'two', countries_traveled: ['JP'], has_password: true, username_changed_at: null });
  });

  it('writes a new profile picture, and keeps it when something else changes', async () => {
    const { service, writes } = await store();
    await service.updateCommunity((draft) => void (draft.profiles[0].avatarUrl = '/media/0123456789abcdef.jpg'));
    await service.updateCommunity((draft) => void (draft.profiles[0].displayName = 'New name'));
    expect(writes.map((row) => row.rows[0])).toEqual([
      expect.objectContaining({ id: 'one', avatar_url: '/media/0123456789abcdef.jpg' }),
      expect.objectContaining({ id: 'one', avatar_url: '/media/0123456789abcdef.jpg', display_name: 'New name' }),
    ]);
  });

  it('keeps nothing and says so when the database refuses, a missing column included', async () => {
    let broken = false;
    const { service } = await store((table) => (broken && table === 'profiles' ? "Could not find the 'has_password' column of 'profiles' in the schema cache" : undefined));
    broken = true;
    await expect(service.updateCommunity((draft) => void (draft.profiles[0].displayName = 'New name'))).rejects.toThrow('Not saved');
    expect(service.getProfiles()[0].displayName).toBe('one');
    expect(await readFile(join(folder, 'people.json'), 'utf8')).not.toContain('New name');
    broken = false;
    await service.updateCommunity((draft) => void (draft.profiles[0].displayName = 'New name'));
    expect(service.getProfiles()[0].displayName).toBe('New name');
  });

  it('undoes a change that was refused half way', async () => {
    const { service, writes } = await store();
    await expect(service.updateCommunity((draft) => {
      draft.profiles[0].username = 'taken';
      throw new Error('That handle is already in use');
    })).rejects.toThrow('already in use');
    expect(service.getProfiles()[0].username).toBe('one');
    expect(writes).toEqual([]);
  });

  describe('a new picture on stories and short videos', () => {
    const old = '/media/0123456789abcdef.jpg';
    const now = '/media/fedcba9876543210.jpg';
    async function withCopies(problem?: (table: string) => string | undefined) {
      const { service, writes } = await store(problem);
      const creator = (username: string) => ({ username, displayName: username, bio: '', avatarUrl: old });
      const { data } = service as unknown as { data: { stories: unknown[]; glimpses: unknown[]; profiles: Profile[] } };
      data.stories = [{ slug: 's1', ownerId: 'one', creator: creator('one') }, { slug: 's2', ownerId: 'two', creator: creator('two') }];
      data.glimpses = [{ id: 'g1', creatorId: 'one', username: 'one', avatarUrl: old }];
      Object.assign(data.profiles[0], { avatarUrl: now, bio: 'Hi' });
      return { service, writes };
    }

    it('is written to the database, only for theirs, and once', async () => {
      const { service, writes } = await withCopies();
      expect(await service.refreshCreator('one')).toEqual(['0123456789abcdef.jpg']);
      expect(writes).toEqual([
        { table: 'stories', kind: 'update', rows: [{ creator_username: 'one', creator_display_name: 'one', creator_bio: 'Hi', creator_avatar_url: now, keys: ['s1'] }] },
        { table: 'glimpses', kind: 'update', rows: [{ avatar_url: now, keys: ['g1'] }] },
      ]);
      expect(service.getStories().map((row) => row.creator.avatarUrl)).toEqual([now, old]);
      expect(await service.refreshCreator('one')).toEqual([]);
      expect(writes).toHaveLength(2);
    });

    it('is not on them here either when the database refuses', async () => {
      const { service } = await withCopies((table) => (table === 'glimpses' ? 'no connection' : undefined));
      await expect(service.refreshCreator('one')).rejects.toThrow('Not saved');
      expect(service.mentions('0123456789abcdef.jpg')).toBe(true);
      expect(service.getStories()[0].creator.avatarUrl).toBe(old);
    });
  });
});
