import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { StoreModule } from '../store/store.module.js';
import { ListingsAdminController } from './listings-admin.controller.js';
import { ListingsController } from './listings.controller.js';
import { ListingsService } from './listings.service.js';

@Module({
  imports: [StoreModule, AuthModule, AdminModule],
  controllers: [ListingsController, ListingsAdminController],
  providers: [ListingsService],
})
export class ListingsModule {}
