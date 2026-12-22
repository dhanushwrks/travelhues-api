import { Module } from '@nestjs/common';
import { StoreModule } from '../store/store.module.js';
import { TripAccessModule } from '../trips/trip-access.module.js';
import { AdminController } from './admin.controller.js';
import { AdminLoginController } from './admin-login.controller.js';
import { AdminGuard } from './admin.guard.js';
import { AdminService } from './admin.service.js';

@Module({
  imports: [StoreModule, TripAccessModule],
  controllers: [AdminLoginController, AdminController],
  providers: [AdminService, AdminGuard],
  exports: [AdminService, AdminGuard],
})
export class AdminModule {}
