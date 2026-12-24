import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { ControlsModule } from '../controls/controls.module.js';
import { RateLimit } from '../maps/rate-limit.js';
import { StoreModule } from '../store/store.module.js';
import { Channels } from './channels.js';
import { EmailCodes } from './email-codes.js';
import { InviteDetailsService } from './invite-details.service.js';
import { CallbacksService } from './callbacks.service.js';
import { InviteMailService } from './invite-mail.service.js';
import { Mailer } from './mailer.js';
import { CallbacksController, PartnerInvitesAdminController } from './partner-invites.controller.js';
import { CreatorSetupController } from './setup.controller.js';
import { PartnerInvitesStore } from './partner-invites.store.js';

/** Inviting creators by email, and calling back those who would rather talk. */
@Module({
  imports: [StoreModule, AdminModule, ControlsModule],
  controllers: [CallbacksController, PartnerInvitesAdminController, CreatorSetupController],
  providers: [PartnerInvitesStore, InviteMailService, CallbacksService, InviteDetailsService, Channels, EmailCodes, Mailer, RateLimit],
  exports: [PartnerInvitesStore, InviteMailService, CallbacksService, InviteDetailsService, Channels, EmailCodes, Mailer],
})
export class PartnerInvitesModule {}
