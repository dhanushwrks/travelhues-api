import { BadRequestException, Body, Controller, Get, Header, HttpCode, Post, UseGuards } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AdminGuard } from '../admin/admin.guard.js';
import { RateLimit } from '../maps/rate-limit.js';
import { StoreService } from '../store/store.service.js';
import { noticeEmail } from './invite-template.js';
import { Mailer, MailProblem } from './mailer.js';
import { asEmail } from './partner-invites.parse.js';

/** Names of the settings that are empty on the server. Never their values. */
const missing = (names: string[]) => names.filter((name) => !process.env[name]?.trim());

/** What inviting creators needs, and whether the server has it. */
@Controller('admin/creator-setup')
@UseGuards(AdminGuard)
export class CreatorSetupController {
  constructor(
    private readonly mailer: Mailer,
    private readonly store: StoreService,
    private readonly limit: RateLimit,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  state() {
    const siteUrl = this.siteUrl();
    const returnUrl = `${siteUrl}/join/instagram`;
    const set = process.env.INSTAGRAM_REDIRECT_URL?.trim();
    return {
      siteUrl,
      email: { missing: missing(['RESEND_API_KEY']), from: this.mailer.from() },
      // Instagram refuses an address that differs in one letter, so say it here first.
      instagram: { missing: missing(['INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET', 'INSTAGRAM_REDIRECT_URL']), returnUrl, wrongReturnUrl: !!set && set !== returnUrl },
      youtube: { missing: missing(['SUPADATA_API_KEY']) },
    };
  }

  @Post('test-email')
  @HttpCode(200)
  async test(@Body() body: unknown) {
    const email = asEmail((body && typeof body === 'object' ? (body as Record<string, unknown>) : {}).email);
    if (!this.mailer.configured()) throw new BadRequestException('Email is not switched on yet');
    this.limit.take('test-email', 3, Date.now(), 'Wait a minute before you send another test');
    const mail = await noticeEmail(this.siteUrl(), { subject: 'Travelhues test email', label: 'TEST', heading: 'Email works', text: 'An admin sent this to check that Travelhues can email creators. There is nothing to do.' });
    try {
      await this.mailer.send({ to: email, ...mail, key: `test:${randomUUID()}` });
    } catch (error) {
      if (error instanceof MailProblem) throw new BadRequestException(error.message);
      throw error;
    }
    return { sent: true };
  }

  private siteUrl() {
    return this.store.getSettings().app.publicUrl.replace(/\/$/, '');
  }
}
