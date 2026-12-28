import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ControlsService } from '../controls/controls.service.js';
import type { Channel } from '../controls/controls.types.js';
import { isHeld, isPrivateTrip } from '../controls/held.js';
import { maskRequest } from '../controls/masking.js';
import { saveFile } from '../http/sealed-files.js';
import { mediaDir, mediaNames } from '../http/uploads.js';
import type { AuthUser } from '../auth/auth.user.js';
import { AuthService } from '../auth/auth.service.js';
import { publicStory, entitlementSet } from '../content/public-story.js';
import { CommerceStore } from '../commerce/commerce.store.js';
import { Channels, instagramHandle, youtubeChannel } from '../partner-invites/channels.js';
import { EmailCodes } from '../partner-invites/email-codes.js';
import { InviteDetailsService } from '../partner-invites/invite-details.service.js';
import { asEmail } from '../partner-invites/partner-invites.parse.js';
import { InviteMailService } from '../partner-invites/invite-mail.service.js';
import { StoreService } from '../store/store.service.js';
import {
  parseInviteAccount,
  parsePasswordChange,
  parseProfilePatch,
  parseUsernameQuery,
  parseWaitlist,
} from './people.parse.js';
import { ReplacedUploads } from './replaced-uploads.js';
import type {
  CreatorInvite,
  Profile,
  ProfileDraft,
  WaitlistRequest,
} from './people.types.js';

@Injectable()
export class PeopleService {
  private readonly logger = new Logger(PeopleService.name);

  constructor(
    private readonly store: StoreService,
    private readonly auth: AuthService,
    private readonly commerce: CommerceStore,
    private readonly inviteMail: InviteMailService,
    private readonly details: InviteDetailsService,
    private readonly channels: Channels,
    private readonly codes: EmailCodes,
    private readonly controls: ControlsService,
    private readonly replaced: ReplacedUploads,
  ) {}

  async submitWaitlist(body: unknown) {
    const input = parseWaitlist(body);
    const id = randomBytes(12).toString('hex');
    const request: WaitlistRequest = {
      id,
      status: 'pending',
      createdAt: new Date().toISOString(),
      name: input.name,
      country: input.country,
      dateOfBirth: input.dateOfBirth,
      socials: input.socials,
      handle: input.username,
      bio: input.bio,
      hobbies: input.hobbies,
      countriesTraveled: input.countriesTraveled,
    };
    await this.store.updateCommunity((draft) => {
      if (handleTaken(draft, request.handle)) {
        throw new ConflictException('That handle is already in use');
      }
      draft.waitlist.push(request);
    });
    return { id, status: 'pending' as const };
  }

  waitlist() {
    return [...this.store.getWaitlist()]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map(maskRequest);
  }

  async setWaitlistStatus(id: string, body: unknown) {
    const status = readStatus(body);
    let updated: WaitlistRequest | undefined;
    await this.store.updateCommunity((draft) => {
      const request = draft.waitlist.find((item) => item.id === id);
      if (!request) throw new NotFoundException('That request was not found');
      if (status === 'accepted' && handleTaken(draft, request.handle, undefined, id)) {
        throw new ConflictException('That handle is already in use');
      }
      request.status = status;
      updated = structuredClone(request);
    });
    return updated && maskRequest(updated);
  }

  async invites() {
    const mails = await this.inviteMail.shownByToken();
    return [...this.store.getInvites()]
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map((invite) => ({ ...invite, url: this.inviteUrl(invite.token), mail: mails.get(invite.token) ?? null }));
  }

  /** With an `email` the creator is written to. The link works either way. */
  async createInvite(body: unknown) {
    const record = asObject(body);
    const days = record.expiresInDays;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 30) {
      throw new BadRequestException('Choose an expiry between 1 and 30 days');
    }
    const waitlistId =
      typeof record.waitlistId === 'string' && record.waitlistId
        ? record.waitlistId
        : null;
    const recipient = await this.inviteMail.readRecipient(record);
    const known = await this.details.read(record);
    const token = randomBytes(18).toString('base64url');
    const now = new Date();
    const invite: CreatorInvite = {
      token,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString(),
      usedAt: null,
      waitlistId,
    };
    await this.store.updateCommunity((draft) => {
      if (waitlistId) {
        const request = draft.waitlist.find((item) => item.id === waitlistId);
        if (!request) throw new NotFoundException('That request was not found');
        if (request.status !== 'accepted') {
          throw new BadRequestException('Accept the request before creating a link');
        }
      }
      draft.invites.push(invite);
    });
    if (recipient && !recipient.name && waitlistId) recipient.name = this.store.getWaitlist().find((item) => item.id === waitlistId)?.name.trim().split(/\s+/)[0]?.slice(0, 40) ?? '';
    if (known) await this.details.save(token, known);
    return { ...invite, url: this.inviteUrl(token), mail: recipient ? await this.inviteMail.send(invite, recipient) : null };
  }

  async revokeInvite(token: string) {
    await this.store.updateCommunity((draft) => {
      const invite = draft.invites.find((item) => item.token === token);
      if (!invite) throw new NotFoundException('That link was not found');
      if (invite.usedAt) throw new BadRequestException('That link has already been used');
      draft.invites = draft.invites.filter((item) => item.token !== token);
    });
    await this.inviteMail.forget(token);
  }

  async previewInvite(token: string) {
    const invite = this.requireOpenInvite(token);
    const request = invite.waitlistId
      ? this.store.getWaitlist().find((item) => item.id === invite.waitlistId)
      : undefined;
    const creator = this.commerce.find('prefills', (item) => item.token === token);
    const [known, address] = await Promise.all([this.details.find(token), this.inviteMail.addressOf(token)]);
    return {
      expiresAt: invite.expiresAt,
      /** For the join page. The address is shown only to who holds the link, which we sent there. */
      email: address,
      known: known && { name: known.name, country: known.country, instagram: known.instagram, youtube: known.youtube },
      channels: known?.channels ?? [],
      connect: { instagram: this.channels.instagramReady() },
      /** Name, handle and one social link the admin entered with the invite. */
      creator: creator
        ? {
            displayName: creator.displayName,
            handle: creator.handle,
            social: creator.socialUrl ? { platform: creator.platform, url: creator.socialUrl } : null,
          }
        : null,
      prefill: request
        ? {
            name: request.name,
            country: request.country,
            dateOfBirth: request.dateOfBirth,
            socials: request.socials,
            handle: request.handle,
            bio: request.bio,
            hobbies: request.hobbies,
            countriesTraveled: request.countriesTraveled,
          }
        : null,
    };
  }

  /** Whether this address can have the account. The invited one is proven by the link; another gets a code. */
  async checkEmail(token: string, body: unknown) {
    this.requireOpenInvite(token);
    const email = asEmail(asObject(body).email);
    this.travellerWith(email);
    if (await this.isInvited(token, email)) return { checked: true, sent: false };
    return { checked: false, ...(await this.codes.send(token, email, this.siteUrl())) };
  }

  checkEmailCode(token: string, body: unknown) {
    this.requireOpenInvite(token);
    const record = asObject(body);
    if (!this.codes.check(token, asEmail(record.email), record.code)) throw new BadRequestException('That code is not right, or it is too old');
    return { checked: true };
  }

  handleFree(token: string, handle: string) {
    const invite = this.requireOpenInvite(token);
    const username = parseUsernameQuery(handle);
    const draft = { profiles: this.store.getProfiles(), waitlist: this.store.getWaitlist(), invites: this.store.getInvites() };
    return { username, available: !handleTaken(draft, username, undefined, invite.waitlistId ?? undefined) };
  }

  async readYoutube(token: string, body: unknown) {
    this.requireOpenInvite(token);
    const handle = youtubeChannel(asObject(body).channel);
    if (!handle) throw new BadRequestException('Type your YouTube channel');
    const found = await this.channels.youtube(handle);
    if (found) await this.details.keepChannel(token, found);
    return { handle, channel: found };
  }

  instagramLogin(token: string) {
    this.requireOpenInvite(token);
    return { url: this.channels.instagramLogin(token) };
  }

  /** Back from Instagram. Says which invite it was, so the page can go on there. */
  async finishInstagram(body: unknown) {
    const { code, state } = asObject(body);
    const token = this.channels.takeState(state);
    if (!token) throw new GoneException('That took too long. Open your invite link and connect again');
    this.requireOpenInvite(token);
    // Without a code they said no on Instagram.
    if (typeof code !== 'string' || !code) return { token, connected: false };
    try {
      await this.details.keepChannel(token, await this.channels.instagram(code));
      return { token, connected: true };
    } catch (error) {
      this.logger.warn(`Instagram not connected: ${error instanceof Error ? error.message : 'unknown'}`);
      return { token, connected: false };
    }
  }

  private async isInvited(token: string, email: string) {
    const invited = await this.inviteMail.addressOf(token);
    return !!invited?.proven && invited.email === email;
  }

  /** The traveller who has this email already: they get a creator side on the same account. */
  private travellerWith(email: string) {
    const found = this.store.getProfiles().find((row) => !row.deletedAt && row.email?.toLowerCase() === email);
    if (found?.role === 'tcc') throw new ConflictException('That email already has a creator page. Sign in with it instead');
    return found;
  }

  /** The password proves the account is theirs. */
  private async signInTo(email: string, password: string) {
    try {
      return await this.auth.login({ email, password });
    } catch (error) {
      if (!(error instanceof UnauthorizedException) || /suspended/.test(error.message)) throw error;
      throw new ConflictException('That email already has a Travelhues account. Use its password here, or sign in first and open your invite again');
    }
  }

  /** What they connected or looked up here; else what YouTube says now. A link we cannot read is only a link. */
  private async channelsOf(token: string, socials: ProfileDraft['socials']) {
    const kept = (await this.details.find(token))?.channels ?? [];
    const rows: Channel[] = [];
    for (const { platform, url } of socials) {
      if ((platform !== 'instagram' && platform !== 'youtube') || rows.some((row) => row.platform === platform)) continue;
      try {
        const handle = platform === 'instagram' ? instagramHandle(url) : youtubeChannel(url);
        const known = kept.find((row) => row.platform === platform && row.handle === handle);
        const row = known ?? (platform === 'youtube' ? await this.channels.youtube(handle) : null);
        rows.push(row ?? { platform, handle, name: '', followers: null, posts: null, likes: null, connected: false, at: new Date().toISOString() });
      } catch {
        // Shown to the admin as the link it is.
      }
    }
    return rows;
  }

  /** Makes the account. Nothing of it is public until an admin approves it. */
  async redeemInvite(token: string, body: unknown, signedIn?: { user: AuthUser; accessToken: string }) {
    if (signedIn?.user.role === 'tcc') throw new ConflictException('You already have a creator page');
    const input = parseInviteAccount(body, signedIn?.user);
    this.requireOpenInvite(token);
    const known = signedIn ? this.store.getProfiles().find((row) => row.id === signedIn.user.id) : this.travellerWith(input.email);
    const invited = await this.inviteMail.addressOf(token);
    const emailChecked = (invited?.proven && invited.email === input.email) || this.codes.check(token, input.email, input.emailCode);
    // Their own account needs no other proof.
    if (!known && !emailChecked && invited?.proven) throw new BadRequestException('Use the email we invited, or open the invite link in your browser to use another one');
    const channels = await this.channelsOf(token, input.socials);
    const avatarUrl = input.avatarDataUrl ? await this.saveImage(input.avatarDataUrl) : '';
    const coverUrl = input.coverDataUrl ? await this.saveImage(input.coverDataUrl) : '';
    await this.store.updateCommunity((draft) => {
      const current = draft.invites.find((item) => item.token === token);
      if (!current || current.usedAt || Date.parse(current.expiresAt) <= Date.now()) {
        throw new GoneException('This link is no longer valid');
      }
      if (handleTaken(draft, input.username, known?.id, current.waitlistId ?? undefined)) {
        throw new ConflictException('That handle is already in use');
      }
    });
    if (known) {
      // Before anything is changed, so a wrong password changes nothing.
      const session = signedIn ? { ...signedIn, refreshToken: '' } : await this.signInTo(input.email, input.password);
      await this.openCreatorSide(token, known.id, input, { avatarUrl, coverUrl }, { emailChecked: !!emailChecked, channels });
      const user: AuthUser = { ...session.user, role: 'tcc', username: input.username, displayName: input.displayName };
      return { ...session, user, approval: this.approval(known.id) };
    }
    const session = await this.auth.createAccount({
      email: input.email,
      password: input.password,
      username: input.username,
      displayName: input.displayName,
      role: 'tcc',
    });
    // Before the profile exists, so it is never public in between.
    const application = { status: 'pending' as const, at: new Date().toISOString(), decidedAt: null, reason: '', emailChecked: !!emailChecked, offers: input.offers, channels };
    await this.controls.change(null, (draft) => {
      draft.applications[session.user.id] = application;
    });
    await this.store.updateCommunity((draft) => {
      const current = draft.invites.find((item) => item.token === token);
      if (!current || current.usedAt) throw new GoneException('This link is no longer valid');
      if (handleTaken(draft, input.username, undefined, current.waitlistId ?? undefined)) {
        throw new ConflictException('That handle is already in use');
      }
      draft.profiles.push(
        profileFromDraft(session.user.id, 'tcc', input.email, input, {
          avatarUrl,
          coverUrl,
        }),
      );
      current.usedAt = new Date().toISOString();
    });
    await this.inviteMail.forget(token);
    this.codes.forget(token);
    return { ...session, approval: this.approval(session.user.id) };
  }

  /** A traveller becomes a creator too. What they made and saved stays; older trips stay private. */
  private async openCreatorSide(
    token: string,
    id: string,
    input: ReturnType<typeof parseInviteAccount>,
    images: { avatarUrl: string; coverUrl: string },
    checked: { emailChecked: boolean; channels: Channel[] },
  ) {
    const own = this.store.getProfiles().find((row) => row.id === id)!;
    const trips = this.storiesFor(own.username, id).map((story) => story.slug);
    await this.controls.change(null, (draft) => {
      draft.privateTrips = [...new Set([...draft.privateTrips, ...trips])];
      draft.applications[id] = { status: 'pending', at: new Date().toISOString(), decidedAt: null, reason: '', offers: input.offers, ...checked };
    });
    await this.auth.makeCreator(id);
    await this.store.updateCommunity((draft) => {
      const invite = draft.invites.find((item) => item.token === token);
      if (!invite || invite.usedAt) throw new GoneException('This link is no longer valid');
      if (handleTaken(draft, input.username, id, invite.waitlistId ?? undefined)) throw new ConflictException('That handle is already in use');
      const profile = draft.profiles.find((row) => row.id === id);
      if (!profile) throw new NotFoundException('Profile was not found');
      profile.role = 'tcc';
      profile.username = input.username;
      profile.displayName = input.displayName;
      profile.dateOfBirth = input.dateOfBirth;
      profile.country = input.country;
      profile.socials = input.socials;
      // Left empty in the form: what they had is kept.
      profile.headline = input.headline || profile.headline;
      profile.bio = input.bio || profile.bio;
      profile.hobbies = input.hobbies.length ? input.hobbies : profile.hobbies;
      // On the creator page from now on, which the app says before they join.
      profile.countriesTraveled = [...new Set([...input.countriesTraveled, ...profile.countriesTraveled])];
      profile.avatarUrl = images.avatarUrl || profile.avatarUrl;
      profile.coverUrl = images.coverUrl || profile.coverUrl;
      profile.usernameChangedAt = null;
      invite.usedAt = new Date().toISOString();
    });
    await this.auth.syncProfile(id, input.username, input.displayName);
    await this.inviteMail.forget(token);
    this.codes.forget(token);
  }

  async ensureProfile(user: AuthUser) {
    if (this.store.getProfiles().some((item) => item.id === user.id)) return;
    await this.store.updateCommunity((draft) => {
      if (draft.profiles.some((item) => item.id === user.id)) return;
      const profile = blankProfile(user);
      if (handleTaken(draft, profile.username)) {
        profile.username = `user-${user.id.slice(0, 8)}`;
      }
      draft.profiles.push(profile);
    });
  }

  async me(user: AuthUser) {
    const profile = this.store.getProfiles().find((item) => item.id === user.id);
    if (!profile) throw new NotFoundException('Profile was not found');
    normalizeProfileInPlace(profile);
    const hasPassword = await this.resolveHasPassword(profile, user.id);
    if (hasPassword !== profile.hasPassword) {
      await this.store.updateCommunity((draft) => {
        const current = draft.profiles.find((item) => item.id === user.id);
        if (current) current.hasPassword = hasPassword;
      });
    }
    return this.present({ ...profile, hasPassword }, true, user.id);
  }

  async updateMe(user: AuthUser, body: unknown) {
    const patch = parseProfilePatch(body);
    const avatarUrl = patch.avatarDataUrl ? await this.saveImage(patch.avatarDataUrl) : undefined;
    const coverUrl = patch.coverDataUrl ? await this.saveImage(patch.coverDataUrl) : undefined;
    const introFromData =
      patch.introVideoDataUrl && patch.introVideoDataUrl !== ''
        ? await this.saveVideo(patch.introVideoDataUrl)
        : undefined;
    let next: Profile | undefined;
    let before: string[] = [];
    await this.store.updateCommunity((draft) => {
      const profile = draft.profiles.find((item) => item.id === user.id);
      if (!profile) throw new NotFoundException('Profile was not found');
      normalizeProfileInPlace(profile);
      before = [...picturesOf(profile)];
      if (patch.username && patch.username !== profile.username) {
        const canChange =
          profile.role === 'tcc' || profile.usernameChangedAt === null;
        if (!canChange) {
          throw new BadRequestException('Username can only be changed once');
        }
        if (handleTaken(draft, patch.username, profile.id)) {
          throw new ConflictException('That handle is already in use');
        }
        profile.username = patch.username;
        if (profile.role !== 'tcc') {
          profile.usernameChangedAt = new Date().toISOString();
        }
      }
      if (patch.displayName !== undefined) profile.displayName = patch.displayName;
      if (patch.headline !== undefined) profile.headline = patch.headline;
      if (patch.bio !== undefined) profile.bio = patch.bio;
      if (patch.dateOfBirth !== undefined) profile.dateOfBirth = patch.dateOfBirth;
      if (patch.country !== undefined) profile.country = patch.country;
      if (patch.homeAirport !== undefined) {
        profile.homeAirport = patch.homeAirport;
        // Apps from before the city only send an airport: the old city may not fit it.
        if (patch.homeCity === undefined) profile.homeCity = '';
      }
      if (patch.homeCity !== undefined) profile.homeCity = patch.homeCity;
      if (patch.hobbies !== undefined) profile.hobbies = patch.hobbies;
      if (patch.countriesTraveled !== undefined) {
        profile.countriesTraveled = patch.countriesTraveled;
      }
      if (patch.socials !== undefined) profile.socials = patch.socials;
      if (patch.hidden !== undefined) profile.hidden = patch.hidden;
      if (patch.avatarDataUrl === '') profile.avatarUrl = '';
      else if (avatarUrl !== undefined) profile.avatarUrl = avatarUrl;
      if (patch.coverDataUrl === '') profile.coverUrl = '';
      else if (coverUrl !== undefined) profile.coverUrl = coverUrl;
      if (profile.role === 'tcc') {
        if (patch.introVideoUrl === '') profile.introVideoUrl = '';
        else if (introFromData !== undefined) profile.introVideoUrl = introFromData;
        else if (patch.introVideoUrl !== undefined) profile.introVideoUrl = patch.introVideoUrl;
      } else if (patch.introVideoUrl !== undefined || patch.introVideoDataUrl !== undefined) {
        throw new BadRequestException('Only a creator can set an introduction video');
      }
      if (profile.role === 'tcc') requireCreatorBasics(patch);
      next = structuredClone(profile);
    });
    if (!next) throw new NotFoundException('Profile was not found');
    await this.dropReplaced(next, before);
    if (patch.homeAirport !== undefined || patch.homeCity !== undefined) {
      await this.store.patchProfileHome(user.id, next.homeAirport, next.homeCity);
    }
    await this.auth.syncProfile(user.id, next.username, next.displayName);
    return this.present(next, true, user.id);
  }

  /**
   * After the profile was saved. When their stories could not get the new
   * picture they still show the old one, so it stays. Never fails the save.
   */
  private async dropReplaced(profile: Profile, before: string[]) {
    try {
      const copies = await this.store.refreshCreator(profile.id);
      const now = picturesOf(profile);
      await this.replaced.remove([...new Set([...before, ...copies])].filter((name) => !now.has(name)));
    } catch (error) {
      this.logger.error(`Old pictures of ${profile.id} stay: ${error instanceof Error ? error.message : error}`);
    }
  }

  async changePassword(user: AuthUser, body: unknown) {
    const profile = this.store.getProfiles().find((item) => item.id === user.id);
    if (!profile) throw new NotFoundException('Profile was not found');
    normalizeProfileInPlace(profile);
    const hasPassword = await this.resolveHasPassword(profile, user.id);
    const input = parsePasswordChange(body, { requireCurrent: hasPassword });
    if (hasPassword) {
      if (!input.currentPassword) {
        throw new BadRequestException('Current password is required');
      }
      await this.auth.checkPassword(user.email, input.currentPassword);
    }
    await this.auth.updatePassword(user.id, input.password);
    await this.store.updateCommunity((draft) => {
      const current = draft.profiles.find((item) => item.id === user.id);
      if (!current) throw new NotFoundException('Profile was not found');
      current.hasPassword = true;
    });
    return { updated: true, hasPassword: true };
  }

  usernameAvailable(user: AuthUser, handle: string) {
    const username = parseUsernameQuery(handle);
    const profiles = this.store.getProfiles();
    const self = profiles.find((item) => item.id === user.id);
    if (self && self.username === username) {
      return { available: true, username };
    }
    const draft = {
      profiles,
      waitlist: this.store.getWaitlist(),
      invites: this.store.getInvites(),
    };
    if (handleTaken(draft, username, user.id)) {
      return { available: false, username };
    }
    return { available: true, username };
  }

  private async resolveHasPassword(profile: Profile, userId: string) {
    if (profile.hasPassword) return true;
    const providers = await this.auth.authProviders(userId);
    if (providers.includes('email')) return true;
    return false;
  }

  async disableMe(user: AuthUser) {
    await this.store.updateCommunity((draft) => {
      const profile = draft.profiles.find((item) => item.id === user.id);
      if (!profile) throw new NotFoundException('Profile was not found');
      if (profile.deletedAt) throw new ForbiddenException('This account has been deleted');
      profile.disabled = true;
    });
    return { disabled: true };
  }

  publicProfile(username: string, viewer?: AuthUser | null) {
    const profile = this.store.getProfiles().find((item) => item.username === username);
    if (profile) {
      if (profile.role !== 'tcc') throw new NotFoundException('Profile was not found');
      if (profile.deletedAt || profile.disabled) throw new NotFoundException('Profile was not found');
      if ((profile.hidden || isHeld(profile.id)) && profile.id !== viewer?.id) {
        throw new NotFoundException('Profile was not found');
      }
      return this.present(profile, Boolean(viewer && profile.id === viewer.id), viewer?.id);
    }
    const stories = this.storiesFor(username, undefined);
    const story = stories[0];
    if (!story) throw new NotFoundException('Profile was not found');
    return this.present(
      {
        id: '',
        role: 'tcc',
        email: '',
        username: story.creator.username,
        displayName: story.creator.displayName,
        headline: '',
        bio: story.creator.bio,
        dateOfBirth: '',
        country: '',
        homeAirport: '',
        homeCity: '',
        hobbies: [],
        countriesTraveled: [],
        socials: [],
        avatarUrl: story.creator.avatarUrl,
        coverUrl: story.coverUrl,
        introVideoUrl: '',
        hidden: false,
        disabled: false,
        deletedAt: null,
        hasPassword: true,
        usernameChangedAt: null,
      },
      false,
      viewer?.id,
    );
  }

  /** Creators from before approvals have no application, and are approved. */
  private approval(id: string) {
    const row = this.controls.all.applications[id];
    return { status: row?.status ?? 'approved', reason: row?.status === 'declined' ? row.reason : '' };
  }

  private present(profile: Profile, includePrivate: boolean, viewerId?: string) {
    const stories = this.storiesFor(profile.username, profile.id).filter(
      (story) => includePrivate || (!story.archived && !isPrivateTrip(story.slug)),
    );
    const entitlements = viewerId
      ? entitlementSet(
          this.store
            .getPurchases()
            .filter((item) => item.buyerId === viewerId)
            .map((item) => ({
              storySlug: item.storySlug,
              kind: item.kind,
              itemId: item.itemId,
            })),
        )
      : new Set<string>();
    const visible = stories.map((story) =>
      publicStory(story, { viewerId, entitlements }),
    );
    const spots = visible.reduce((total, story) => total + story.spots.length, 0);
    const itineraries = visible.reduce((total, story) => total + story.itineraries.length, 0);
    const normalized = normalizeProfile(profile);
    return {
      id: includePrivate ? normalized.id : undefined,
      email: includePrivate ? normalized.email : undefined,
      dateOfBirth: includePrivate ? normalized.dateOfBirth : undefined,
      username: normalized.username,
      displayName: normalized.displayName,
      headline: normalized.headline,
      bio: normalized.bio,
      // A traveller's passport and airport are nobody else's business.
      country: includePrivate || normalized.role === 'tcc' ? normalized.country : '',
      homeAirport: includePrivate ? (normalized.homeAirport ?? '') : '',
      homeCity: includePrivate ? (normalized.homeCity ?? '') : '',
      countriesTraveled: includePrivate || normalized.role === 'tcc' ? normalized.countriesTraveled : [],
      hobbies: normalized.hobbies,
      socials: normalized.socials,
      avatarUrl: normalized.avatarUrl,
      coverUrl: normalized.coverUrl,
      introVideoUrl: normalized.introVideoUrl,
      role: normalized.role,
      hidden: normalized.hidden,
      approval: includePrivate && normalized.role === 'tcc' ? this.approval(normalized.id) : undefined,
      hasPassword: includePrivate ? normalized.hasPassword : undefined,
      canChangeUsername: includePrivate
        ? normalized.role === 'tcc' || normalized.usernameChangedAt === null
        : undefined,
      counts: {
        stories: stories.length,
        spots,
        itineraries,
      },
      stories: visible,
    };
  }

  private storiesFor(username: string, id: string | undefined) {
    return this.store
      .getStories()
      .filter(
        (story) =>
          !story.deletedAt &&
          (story.creator.username === username || (id !== undefined && id !== '' && story.ownerId === id)),
      );
  }

  private requireOpenInvite(token: string) {
    const invite = this.store.getInvites().find((item) => item.token === token);
    if (!invite) throw new NotFoundException('This link is not valid');
    if (invite.usedAt) throw new GoneException('This link has already been used');
    if (Date.parse(invite.expiresAt) <= Date.now()) {
      throw new GoneException('This link has expired');
    }
    return invite;
  }

  private inviteUrl(token: string) {
    return `${this.siteUrl()}/join/${token}`;
  }

  private siteUrl() {
    return this.store.getSettings().app.publicUrl.replace(/\/$/, '');
  }

  async storePhoto(body: unknown) {
    const dataUrl =
      body && typeof body === 'object' && 'dataUrl' in body
        ? (body as { dataUrl?: unknown }).dataUrl
        : undefined;
    if (typeof dataUrl !== 'string' || dataUrl === '') {
      throw new BadRequestException('Photo is required');
    }
    if (dataUrl.startsWith('data:video/')) {
      return { url: await this.saveVideo(dataUrl) };
    }
    return { url: await this.saveImage(dataUrl) };
  }

  private async saveImage(dataUrl: string) {
    const matched = /^data:image\/(jpeg|png|webp);base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl);
    if (!matched) throw new BadRequestException('Photo must be a JPEG, PNG, or WebP');
    const bytes = Buffer.from(matched[2], 'base64');
    if (bytes.length > 2_000_000) {
      throw new BadRequestException('Photo must be under 2 MB');
    }
    const ext = matched[1].toLowerCase() === 'jpeg' ? 'jpg' : matched[1].toLowerCase();
    const name = `${randomBytes(8).toString('hex')}.${ext}`;
    await saveFile(join(mediaDir(), name), bytes);
    return `/media/${name}`;
  }

  private async saveVideo(dataUrl: string) {
    const matched = /^data:video\/(mp4|webm|quicktime);base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl);
    if (!matched) throw new BadRequestException('Intro video must be an MP4, WebM, or MOV file');
    const bytes = Buffer.from(matched[2], 'base64');
    if (bytes.length > 8_000_000) {
      throw new BadRequestException('Intro video must be under 8 MB');
    }
    const kind = matched[1].toLowerCase();
    const ext = kind === 'quicktime' ? 'mov' : kind;
    const name = `${randomBytes(8).toString('hex')}.${ext}`;
    await saveFile(join(mediaDir(), name), bytes);
    return `/media/${name}`;
  }
}

const picturesOf = ({ avatarUrl, coverUrl, introVideoUrl }: Profile) => mediaNames([avatarUrl, coverUrl, introVideoUrl]);

function blankProfile(user: AuthUser): Profile {
  return {
    id: user.id,
    role: user.role,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    headline: '',
    bio: '',
    dateOfBirth: '',
    country: '',
    homeAirport: '',
    homeCity: '',
    hobbies: [],
    countriesTraveled: [],
    socials: [],
    avatarUrl: '',
    coverUrl: '',
    introVideoUrl: '',
    hidden: false,
    disabled: false,
    deletedAt: null,
    hasPassword: false,
    usernameChangedAt: null,
  };
}

function profileFromDraft(
  id: string,
  role: Profile['role'],
  email: string,
  draft: ProfileDraft,
  images: { avatarUrl: string; coverUrl: string },
): Profile {
  return {
    id,
    role,
    email,
    username: draft.username,
    displayName: draft.displayName,
    headline: draft.headline,
    bio: draft.bio,
    dateOfBirth: draft.dateOfBirth,
    country: draft.country,
    homeAirport: '',
    homeCity: '',
    hobbies: draft.hobbies,
    countriesTraveled: draft.countriesTraveled,
    socials: draft.socials,
    avatarUrl: images.avatarUrl,
    coverUrl: images.coverUrl,
    introVideoUrl: '',
    hidden: false,
    disabled: false,
    deletedAt: null,
    hasPassword: true,
    usernameChangedAt: role === 'traveler' ? new Date().toISOString() : null,
  };
}

function normalizeProfile(profile: Profile): Profile {
  const next = { ...profile };
  normalizeProfileInPlace(next);
  return next;
}

function normalizeProfileInPlace(profile: Profile) {
  if (typeof profile.introVideoUrl !== 'string') {
    profile.introVideoUrl = '';
  }
  if (typeof profile.hasPassword !== 'boolean') {
    // Resolved on /me via auth providers; false until proven.
    profile.hasPassword = false;
  }
  if (typeof profile.homeAirport !== 'string') {
    profile.homeAirport = '';
  }
  if (typeof profile.homeCity !== 'string') {
    profile.homeCity = '';
  }
  if (profile.usernameChangedAt === undefined) {
    if (profile.role === 'tcc') {
      profile.usernameChangedAt = null;
    } else if (profile.username === `user-${profile.id.slice(0, 8)}`) {
      // Auto handle from Google / ensureProfile: allow one edit.
      profile.usernameChangedAt = null;
    } else {
      // Email signup already chose a handle.
      profile.usernameChangedAt = new Date(0).toISOString();
    }
  }
}

/** None of these may be emptied. One still missing does not stop them changing, say, their home airport. */
function requireCreatorBasics(patch: ReturnType<typeof parseProfilePatch>) {
  if (patch.dateOfBirth === '' || patch.country === '' || patch.bio === '' || patch.socials?.length === 0) {
    throw new BadRequestException('A creator profile needs a birthday, country, bio, and a link');
  }
}

function handleTaken(
  draft: {
    profiles: Profile[];
    waitlist: WaitlistRequest[];
    invites: CreatorInvite[];
  },
  handle: string,
  exceptProfileId?: string,
  exceptWaitlistId?: string,
) {
  if (
    draft.profiles.some((profile) => profile.username === handle && profile.id !== exceptProfileId)
  ) {
    return true;
  }
  return draft.waitlist.some((item) => {
    if (item.handle !== handle || item.id === exceptWaitlistId) return false;
    if (item.status === 'declined') return false;
    if (item.status === 'pending') return true;
    const used = draft.invites.some((invite) => invite.waitlistId === item.id && invite.usedAt);
    return !used;
  });
}

function readStatus(body: unknown) {
  const record = asObject(body);
  if (record.status === 'accepted' || record.status === 'declined') return record.status;
  throw new BadRequestException('Choose accepted or declined');
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('Expected an object');
  }
  return value as Record<string, unknown>;
}
