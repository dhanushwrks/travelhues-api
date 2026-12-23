import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { ContentModule } from '../content/content.module.js';
import { ControlsModule } from '../controls/controls.module.js';
import { PlannerModule } from '../planner/planner.module.js';
import { StoreModule } from '../store/store.module.js';
import { WebsiteController } from './website.controller.js';
import { WebsiteService } from './website.service.js';

@Module({
  imports: [AdminModule, StoreModule, ContentModule, PlannerModule, ControlsModule],
  controllers: [WebsiteController],
  providers: [WebsiteService],
})
export class WebsiteModule {}
