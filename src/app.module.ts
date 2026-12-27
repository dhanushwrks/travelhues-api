import { Module } from '@nestjs/common';
import { AccountModule } from './account/account.module.js';
import { AdminModule } from './admin/admin.module.js';
import { DeskModule } from './controls/desk.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { CommerceModule } from './commerce/commerce.module.js';
import { ContentModule } from './content/content.module.js';
import { GlimpsesModule } from './glimpses/glimpses.module.js';
import { HueAdsModule } from './hue-ads/hue-ads.module.js';
import { ListingsModule } from './listings/listings.module.js';
import { MapsModule } from './maps/maps.module.js';
import { MarksModule } from './marks/marks.module.js';
import { PeopleModule } from './people/people.module.js';
import { ReelsModule } from './reels/reels.module.js';
import { PurchasesModule } from './purchases/purchases.module.js';
import { FlightDealsModule } from './flight-deals/flight-deals.module.js';
import { TripsModule } from './trips/trips.module.js';
import { PartnersModule } from './partners/partners.module.js';
import { ReferralsModule } from './referrals/referrals.module.js';
import { PlannerModule } from './planner/planner.module.js';
import { BookingMailModule } from './booking-mail/booking-mail.module.js';
import { MonthGuidesModule } from './month-guides/month-guides.module.js';
import { PartnerInvitesModule } from './partner-invites/partner-invites.module.js';
import { FileBackupModule } from './file-backup/file-backup.module.js';
import { WebsiteModule } from './website/website.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';

@Module({
  imports: [
    AuthModule,
    ContentModule,
    AdminModule,
    PeopleModule,
    GlimpsesModule,
    MapsModule,
    MarksModule,
    PurchasesModule,
    FlightDealsModule,
    HueAdsModule,
    ListingsModule,
    TripsModule,
    CommerceModule,
    ReelsModule,
    PlannerModule,
    BookingMailModule,
    MonthGuidesModule,
    NotificationsModule,
    PartnersModule,
    AccountModule,
    ReferralsModule,
    DeskModule,
    PartnerInvitesModule,
    WebsiteModule,
    FileBackupModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
