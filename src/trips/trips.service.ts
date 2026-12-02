import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Story } from '../content/content.types.js';
import type { Profile } from '../people/people.types.js';
import { StoreService } from '../store/store.service.js';
import {
  computeBalances,
  splitExpense,
  SplitError,
  suggestTransfers,
} from './expense-split.js';
import {
  parseExpense,
  parseMember,
  parseReservation,
  parseSettlement,
  record,
  text,
} from './trips.parse.js';
import { TripAccessService } from './trip-access.service.js';
import { TripsStore } from './trips.store.js';
import {
  maxTripInvitees,
  type TripAttachment,
  type TripExpense,
  type TripMember,
  type TripReservation,
  type TripRole,
  type TripSettlement,
} from './trips.types.js';

type Actor = { id: string; username: string };

export const maxAttachmentBytes = 8_000_000;
const maxAttachmentsPerReservation = 8;
const linkSeconds = 600;

const attachmentTypes: Record<string, { ext: string; matches: (bytes: Buffer) => boolean }> = {
  'application/pdf': { ext: 'pdf', matches: (b) => b.subarray(0, 4).toString('latin1') === '%PDF' },
  'image/jpeg': { ext: 'jpg', matches: (b) => b[0] === 0xff && b[1] === 0xd8 },
  'image/png': { ext: 'png', matches: (b) => b.subarray(1, 4).toString('latin1') === 'PNG' },
  'image/webp': {
    ext: 'webp',
    matches: (b) =>
      b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
  'image/heic': { ext: 'heic', matches: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' },
};
attachmentTypes['image/heif'] = { ...attachmentTypes['image/heic'], ext: 'heif' };

@Injectable()
export class TripsService {
  private readonly fallbackSecret = randomBytes(32).toString('hex');

  constructor(
    private readonly store: StoreService,
    private readonly trips: TripsStore,
    private readonly access: TripAccessService,
  ) {}

  roleFor(story: Story, user: Actor) {
    return this.access.roleFor(story, user);
  }

  private requireTrip(user: Actor, slug: string) {
    return this.access.requireTrip(user, slug);
  }

  private requireEditor(user: Actor, slug: string) {
    const trip = this.requireTrip(user, slug);
    if (trip.role === 'viewer') {
      throw new ForbiddenException('You have view-only access to this trip');
    }
    return trip;
  }

  private requireOwner(user: Actor, slug: string) {
    const trip = this.requireTrip(user, slug);
    if (trip.role !== 'owner') throw new ForbiddenException('Only the trip owner can do that');
    return trip;
  }

  private isPersonalTrip(story: Story) {
    return this.access.isPersonalTrip(story);
  }

  private ownerProfile(story: Story) {
    return this.access.ownerProfile(story);
  }

  private memberIds(story: Story) {
    return this.access.memberIds(story);
  }

  // ── Travellers ──────────────────────────────────────────────────────────

  trip(user: Actor, slug: string) {
    const { story, role } = this.requireTrip(user, slug);
    return this.tripView(story, role);
  }

  private tripView(story: Story, myRole: TripRole) {
    const owner = this.ownerProfile(story);
    const invitees = this.trips
      .members(story.slug)
      .slice()
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const members = [
      this.memberView(owner?.id ?? story.ownerId ?? '', 'owner', owner, story.creator.displayName),
      ...invitees.map((row) =>
        this.memberView(row.userId, row.role, this.profileOf(row.userId), 'Traveller'),
      ),
    ];
    const details = this.trips.detail(story.slug);
    const now = Date.now();
    return {
      slug: story.slug,
      title: story.title,
      myRole,
      maxMembers: 1 + maxTripInvitees,
      members,
      canEdit: myRole !== 'viewer',
      canInvite: myRole === 'owner' && invitees.length < maxTripInvitees,
      details: details
        ? {
            startDate: details.startDate,
            endDate: shiftDate(details.startDate, Math.max(0, details.days - 1)),
            days: details.days,
            nights: Math.max(0, details.days - 1),
            origin: details.origin,
            setupStep: details.setupStep,
            sourceItinerary: details.sourceItinerary,
          }
        : null,
      pendingInvites:
        myRole === 'owner'
          ? this.trips
              .invites(story.slug)
              .filter((item) => !item.acceptedBy && Date.parse(item.expiresAt) > now)
              .map((item) => ({
                id: item.id,
                role: item.role,
                expiresAt: item.expiresAt,
                url: `${this.store.getSettings().app.publicUrl.replace(/\/$/, '')}/trip-invite/${item.token}`,
              }))
          : [],
    };
  }

  private memberView(userId: string, role: TripRole, profile: Profile | undefined, fallback: string) {
    return {
      userId,
      role,
      username: profile?.username ?? '',
      displayName: profile?.displayName || fallback,
      avatarUrl: profile?.avatarUrl ?? '',
    };
  }

  private profileOf(userId: string) {
    return this.store.getProfiles().find((item) => item.id === userId);
  }

  async addMember(user: Actor, slug: string, body: unknown) {
    const { story } = this.requireOwner(user, slug);
    if (!this.isPersonalTrip(story)) {
      throw new BadRequestException('Only personal trips can be shared');
    }
    const draft = parseMember(body);
    const profile = this.store
      .getProfiles()
      .find((item) => item.username === draft.username && !item.deletedAt && !item.disabled);
    if (!profile || profile.role !== 'traveler') {
      throw new NotFoundException(`No traveller with the username @${draft.username}`);
    }
    if (profile.id === user.id || this.memberIds(story).includes(profile.id)) {
      throw new ConflictException(`@${draft.username} is already on this trip`);
    }
    const row: TripMember = {
      storySlug: slug,
      userId: profile.id,
      role: draft.role,
      addedBy: user.id,
      createdAt: new Date().toISOString(),
    };
    await this.trips.put('members', row, () => {
      if (this.trips.members(slug).length >= maxTripInvitees) {
        throw new ConflictException(`A trip can have the owner plus ${maxTripInvitees} friends`);
      }
    });
    return this.tripView(story, 'owner');
  }

  async updateMember(user: Actor, slug: string, userId: string, body: unknown) {
    const { story } = this.requireOwner(user, slug);
    const row = this.trips.member(slug, userId);
    if (!row) throw new NotFoundException('That traveller is not on this trip');
    const input = record(body, 'Traveller');
    const role = input.role === 'editor' || input.role === 'viewer' ? input.role : null;
    if (!role) throw new BadRequestException('Role must be editor or viewer');
    await this.trips.put('members', { ...row, role });
    return this.tripView(story, 'owner');
  }

  async removeMember(user: Actor, slug: string, userId: string) {
    const { story, role } = this.requireTrip(user, slug);
    const leaving = userId === user.id;
    if (!leaving && role !== 'owner') throw new ForbiddenException('Only the trip owner can do that');
    const row = this.trips.member(slug, userId);
    if (!row) {
      throw new BadRequestException(
        leaving ? 'The owner cannot leave their own trip' : 'That traveller is not on this trip',
      );
    }
    const involved =
      this.trips
        .expenses(slug)
        .some((item) => item.paidBy === userId || item.shares.some((share) => share.userId === userId)) ||
      this.trips.settlements(slug).some((item) => item.fromUserId === userId || item.toUserId === userId);
    if (involved) {
      throw new ConflictException(
        'They are part of this trip’s expenses. Delete or edit those expenses first.',
      );
    }
    await this.trips.remove('members', (item) => item.storySlug === slug && item.userId === userId);
    return leaving ? { left: true } : this.tripView(story, role);
  }

  // ── Reservations ────────────────────────────────────────────────────────

  reservations(user: Actor, slug: string) {
    this.requireTrip(user, slug);
    const attachments = this.trips.attachments(slug);
    return this.trips
      .reservations(slug)
      .slice()
      .sort(
        (a, b) =>
          (a.startAt || '9999').localeCompare(b.startAt || '9999') || a.createdAt.localeCompare(b.createdAt),
      )
      .map((item) => this.reservationView(item, attachments));
  }

  async createReservation(user: Actor, slug: string, body: unknown) {
    this.requireEditor(user, slug);
    const draft = parseReservation(body);
    const now = new Date().toISOString();
    const row: TripReservation = {
      id: randomUUID(),
      storySlug: slug,
      ...draft,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    };
    await this.trips.put('reservations', row);
    if (row.direction === 'outbound' && row.endAt) await this.noteArrival(slug, row.endAt);
    const label = row.kind === 'stay' ? 'stay' : row.kind;
    await this.note(slug, user.id, `${user.username} added a ${label}`);
    return this.reservationView(row, []);
  }

  async updateReservation(user: Actor, slug: string, id: string, body: unknown) {
    this.requireEditor(user, slug);
    const current = this.requireReservation(slug, id);
    const row: TripReservation = {
      ...current,
      ...parseReservation(body),
      updatedAt: new Date().toISOString(),
    };
    await this.trips.put('reservations', row);
    return this.reservationView(row, this.trips.attachments(slug));
  }

  async removeReservation(user: Actor, slug: string, id: string) {
    this.requireEditor(user, slug);
    this.requireReservation(slug, id);
    const files = this.trips.attachments(slug).filter((item) => item.reservationId === id);
    await this.trips.remove('attachments', (item) => item.reservationId === id);
    await this.trips.remove('reservations', (item) => item.id === id && item.storySlug === slug);
    await Promise.all(files.map((file) => this.deleteFile(file)));
  }

  private requireReservation(slug: string, id: string) {
    const row = this.trips.reservation(slug, id);
    if (!row) throw new NotFoundException('That reservation was not found');
    return row;
  }

  /** A one-line chat event. A failure here must not undo the booking. */
  private async note(slug: string, senderId: string, body: string) {
    try {
      await this.trips.put('messages', {
        id: randomUUID(),
        storySlug: slug,
        senderId,
        kind: 'system',
        body,
        attachmentId: '',
        createdAt: new Date().toISOString(),
      });
    } catch {
      // The booking is already saved.
    }
  }

  /** Day 1 of a copied plan hears when the outbound leg arrives. */
  private async noteArrival(slug: string, endAt: string) {
    if (typeof this.store.update !== 'function') return;
    const when = endAt.length > 10 ? endAt.slice(11, 16) : endAt;
    const body = `Arrives ${when}. The plan starts after you arrive.`;
    try {
      await this.store.update((draft) => {
        const story = draft.stories.find((item) => item.slug === slug);
        const plan = story?.itineraries?.find((item) => !item.archived && !item.deletedAt);
        const day = plan?.days[0];
        if (!day) return;
        if (day.blocks.some((block) => block.kind === 'note' && block.body.startsWith('Arrives '))) return;
        day.blocks.unshift({ kind: 'note', body });
      });
    } catch {
      // Arrival is a hint, not the booking.
    }
  }

  private reservationView(row: TripReservation, attachments: TripAttachment[]) {
    const { costPaise, storySlug: _slug, ...rest } = row;
    return {
      ...rest,
      costInr: costPaise === null ? null : costPaise / 100,
      attachments: attachments
        .filter((item) => item.reservationId === row.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map(attachmentView),
    };
  }

  // ── Attachments ─────────────────────────────────────────────────────────

  documents(user: Actor, slug: string) {
    this.requireTrip(user, slug);
    return this.trips
      .attachments(slug)
      .filter((item) => !item.reservationId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(attachmentView);
  }

  async addDocument(user: Actor, slug: string, body: unknown) {
    this.requireEditor(user, slug);
    const existing = this.trips.attachments(slug).filter((item) => !item.reservationId);
    if (existing.length >= 30) throw new ConflictException('Up to 30 files in the vault');
    return this.writeAttachment(slug, '', body, user.id);
  }

  async removeDocument(user: Actor, slug: string, id: string) {
    this.requireEditor(user, slug);
    const row = this.trips.attachment(id);
    if (!row || row.storySlug !== slug || row.reservationId) {
      throw new NotFoundException('That file was not found');
    }
    await this.trips.remove('attachments', (item) => item.id === id);
    await this.deleteFile(row);
  }

  async addAttachment(user: Actor, slug: string, reservationId: string, body: unknown) {
    this.requireEditor(user, slug);
    this.requireReservation(slug, reservationId);
    const existing = this.trips.attachments(slug).filter((item) => item.reservationId === reservationId);
    if (existing.length >= maxAttachmentsPerReservation) {
      throw new ConflictException(`Up to ${maxAttachmentsPerReservation} files per reservation`);
    }
    return this.writeAttachment(slug, reservationId, body, user.id);
  }

  private async writeAttachment(slug: string, reservationId: string, body: unknown, userId: string) {
    const input = record(body, 'Attachment');
    const id = randomUUID();
    const matched = /^data:([a-z0-9.+/-]+);base64,([a-z0-9+/=\s]+)$/i.exec(
      typeof input.dataUrl === 'string' ? input.dataUrl : '',
    );
    if (!matched) throw new BadRequestException('Attach a PDF or a picture');
    const mimeType = matched[1].toLowerCase();
    const kind = attachmentTypes[mimeType];
    if (!kind) throw new BadRequestException('Files must be a PDF, JPEG, PNG, WebP, or HEIC');
    const bytes = Buffer.from(matched[2], 'base64');
    if (bytes.length === 0) throw new BadRequestException('That file is empty');
    if (bytes.length > maxAttachmentBytes) {
      throw new BadRequestException('Files must be under 8 MB');
    }
    if (!kind.matches(bytes)) {
      throw new BadRequestException('That file does not look like a real ' + kind.ext.toUpperCase());
    }
    const row: TripAttachment = {
      id,
      storySlug: slug,
      reservationId,
      fileName: cleanFileName(text(input.fileName, 'File name', { max: 200 }), kind.ext),
      mimeType,
      sizeBytes: bytes.length,
      storageName: `${id}.${kind.ext}`,
      uploadedBy: userId,
      createdAt: new Date().toISOString(),
    };
    const path = this.filePath(row);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    try {
      await this.trips.put('attachments', row);
    } catch (error) {
      await this.deleteFile(row);
      throw error;
    }
    return attachmentView(row);
  }

  async removeAttachment(user: Actor, slug: string, reservationId: string, id: string) {
    this.requireEditor(user, slug);
    const row = this.trips.attachment(id);
    if (!row || row.storySlug !== slug || row.reservationId !== reservationId) {
      throw new NotFoundException('That file was not found');
    }
    await this.trips.remove('attachments', (item) => item.id === id);
    await this.deleteFile(row);
  }

  /** A short-lived link, so a phone browser can open the file without a token. */
  attachmentLink(user: Actor, slug: string, id: string) {
    this.requireTrip(user, slug);
    const row = this.trips.attachment(id);
    if (!row || row.storySlug !== slug) throw new NotFoundException('That file was not found');
    const expires = Math.floor(Date.now() / 1000) + linkSeconds;
    return {
      url: `/trip-files/${id}?exp=${expires}&sig=${this.sign(id, expires)}`,
      expiresAt: new Date(expires * 1000).toISOString(),
    };
  }

  openAttachment(id: string, exp: string, sig: string) {
    const expires = Number(exp);
    const row = this.trips.attachment(id);
    const expected = this.sign(id, expires);
    const given = Buffer.from(sig ?? '', 'utf8');
    const wanted = Buffer.from(expected, 'utf8');
    if (
      !row ||
      !Number.isFinite(expires) ||
      expires < Date.now() / 1000 ||
      given.length !== wanted.length ||
      !timingSafeEqual(given, wanted)
    ) {
      throw new NotFoundException('That link has expired');
    }
    const path = this.filePath(row);
    if (!existsSync(path)) throw new NotFoundException('That file was not found');
    return { stream: createReadStream(path), mimeType: row.mimeType, fileName: row.fileName };
  }

  private sign(id: string, expires: number) {
    return createHmac('sha256', this.secret()).update(`${id}.${expires}`).digest('hex');
  }

  private secret() {
    return (
      process.env.TRIP_FILE_SECRET ||
      process.env.SUPABASE_SECRET_KEY ||
      process.env.ADMIN_TOKEN ||
      this.fallbackSecret
    );
  }

  private filesDir() {
    return (
      process.env.TRIP_FILES_DIR ??
      join(dirname(process.env.STORE_PATH ?? 'data/store.json'), 'trip-files')
    );
  }

  private filePath(row: TripAttachment) {
    return join(this.filesDir(), row.storageName);
  }

  private async deleteFile(row: TripAttachment) {
    await unlink(this.filePath(row)).catch(() => undefined);
  }

  // ── Expenses ────────────────────────────────────────────────────────────

  expenses(user: Actor, slug: string) {
    const { story, role } = this.requireTrip(user, slug);
    return this.ledger(story, user, role);
  }

  async createExpense(user: Actor, slug: string, body: unknown) {
    const { story, role } = this.requireTrip(user, slug);
    const now = new Date().toISOString();
    const row: TripExpense = {
      id: randomUUID(),
      storySlug: slug,
      ...this.buildExpense(story, body, user.id),
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
    };
    await this.trips.put('expenses', row);
    return this.ledger(story, user, role);
  }

  async updateExpense(user: Actor, slug: string, id: string, body: unknown) {
    const { story, role } = this.requireTrip(user, slug);
    const current = this.requireExpense(slug, id);
    this.requireExpenseAccess(user, role, current.createdBy);
    const row: TripExpense = {
      ...current,
      ...this.buildExpense(story, body, current.paidBy),
      updatedAt: new Date().toISOString(),
    };
    await this.trips.put('expenses', row);
    return this.ledger(story, user, role);
  }

  async removeExpense(user: Actor, slug: string, id: string) {
    const { story, role } = this.requireTrip(user, slug);
    const current = this.requireExpense(slug, id);
    this.requireExpenseAccess(user, role, current.createdBy);
    await this.trips.remove('expenses', (item) => item.id === id && item.storySlug === slug);
    return this.ledger(story, user, role);
  }

  async createSettlement(user: Actor, slug: string, body: unknown) {
    const { story, role } = this.requireTrip(user, slug);
    const draft = parseSettlement(body);
    const ids = this.memberIds(story);
    if (!ids.includes(draft.fromUserId) || !ids.includes(draft.toUserId)) {
      throw new BadRequestException('Both people must be on this trip');
    }
    if (draft.fromUserId === draft.toUserId) {
      throw new BadRequestException('Choose two different people');
    }
    const row: TripSettlement = {
      id: randomUUID(),
      storySlug: slug,
      ...draft,
      createdBy: user.id,
      createdAt: new Date().toISOString(),
    };
    await this.trips.put('settlements', row);
    return this.ledger(story, user, role);
  }

  async removeSettlement(user: Actor, slug: string, id: string) {
    const { story, role } = this.requireTrip(user, slug);
    const current = this.trips.settlement(slug, id);
    if (!current) throw new NotFoundException('That payment was not found');
    if (role !== 'owner' && current.createdBy !== user.id && current.fromUserId !== user.id) {
      throw new ForbiddenException('Only the person who recorded it or the trip owner can remove it');
    }
    await this.trips.remove('settlements', (item) => item.id === id && item.storySlug === slug);
    return this.ledger(story, user, role);
  }

  private requireExpense(slug: string, id: string) {
    const row = this.trips.expense(slug, id);
    if (!row) throw new NotFoundException('That expense was not found');
    return row;
  }

  private requireExpenseAccess(user: Actor, role: TripRole, createdBy: string) {
    if (role !== 'owner' && createdBy !== user.id) {
      throw new ForbiddenException('Only the person who added it or the trip owner can change it');
    }
  }

  private buildExpense(story: Story, body: unknown, defaultPayer: string) {
    const draft = parseExpense(body);
    const ids = this.memberIds(story);
    const paidBy = draft.paidBy ?? defaultPayer;
    if (!ids.includes(paidBy)) throw new BadRequestException('The payer must be on this trip');
    const inputs = draft.shares ?? ids.map((userId) => ({ userId }));
    for (const input of inputs) {
      if (!ids.includes(input.userId)) throw new BadRequestException('Everyone sharing must be on this trip');
    }
    let shares;
    try {
      shares = splitExpense(draft.amountPaise, draft.splitMode, inputs);
    } catch (error) {
      if (error instanceof SplitError) throw new BadRequestException(error.message);
      throw error;
    }
    return {
      title: draft.title,
      amountPaise: draft.amountPaise,
      paidBy,
      splitMode: draft.splitMode,
      shares,
      category: draft.category,
      spentOn: draft.spentOn,
      notes: draft.notes,
    };
  }

  private ledger(story: Story, user: Actor, role: TripRole) {
    const expenses = this.trips
      .expenses(story.slug)
      .slice()
      .sort((a, b) => b.spentOn.localeCompare(a.spentOn) || b.createdAt.localeCompare(a.createdAt));
    const settlements = this.trips
      .settlements(story.slug)
      .slice()
      .sort((a, b) => b.settledOn.localeCompare(a.settledOn) || b.createdAt.localeCompare(a.createdAt));
    const balances = computeBalances(this.memberIds(story), expenses, settlements);
    const transfers = suggestTransfers(balances);
    return {
      totalInr: expenses.reduce((total, item) => total + item.amountPaise, 0) / 100,
      expenses: expenses.map((item) => ({
        id: item.id,
        title: item.title,
        amountInr: item.amountPaise / 100,
        paidBy: item.paidBy,
        splitMode: item.splitMode,
        shares: item.shares.map((share) => ({
          userId: share.userId,
          value: share.value,
          amountInr: share.amountPaise / 100,
        })),
        category: item.category,
        spentOn: item.spentOn,
        notes: item.notes,
        createdBy: item.createdBy,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        canEdit: role === 'owner' || item.createdBy === user.id,
      })),
      balances: balances.map((item) => ({
        userId: item.userId,
        paidInr: item.paidPaise / 100,
        owedInr: item.owedPaise / 100,
        netInr: item.netPaise / 100,
      })),
      transfers: transfers.map((item) => ({
        fromUserId: item.fromUserId,
        toUserId: item.toUserId,
        amountInr: item.amountPaise / 100,
      })),
      settlements: settlements.map((item) => ({
        id: item.id,
        fromUserId: item.fromUserId,
        toUserId: item.toUserId,
        amountInr: item.amountPaise / 100,
        note: item.note,
        settledOn: item.settledOn,
        createdBy: item.createdBy,
        canRemove: role === 'owner' || item.createdBy === user.id || item.fromUserId === user.id,
      })),
    };
  }
}

function shiftDate(day: string, extra: number) {
  if (!day) return '';
  const parsed = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return '';
  parsed.setUTCDate(parsed.getUTCDate() + extra);
  return parsed.toISOString().slice(0, 10);
}

function attachmentView(row: TripAttachment) {
  return {
    id: row.id,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt,
  };
}

function cleanFileName(name: string, ext: string) {
  const safe = [...name].map((char) => (char === '/' || char === '\\' || char === '"' || char < ' ' ? '_' : char));
  const base = safe.join('').replace(/^\.+/, '').trim();
  return base || `attachment.${ext}`;
}
