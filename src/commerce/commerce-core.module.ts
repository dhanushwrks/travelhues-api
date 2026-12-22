import { Module } from '@nestjs/common';
import { StoreModule } from '../store/store.module.js';
import { CommerceStore } from './commerce.store.js';
import { CreatorsService } from './creators.service.js';

/** The store and creator settings, so other modules (people, planner) can read them without a cycle. */
@Module({
  imports: [StoreModule],
  providers: [CommerceStore, CreatorsService],
  exports: [CommerceStore, CreatorsService],
})
export class CommerceCoreModule {}
