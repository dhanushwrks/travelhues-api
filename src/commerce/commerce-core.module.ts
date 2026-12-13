import { Module } from '@nestjs/common';
import { CommerceStore } from './commerce.store.js';

/** Just the store, so other modules (people) can read commerce rows without a cycle. */
@Module({
  providers: [CommerceStore],
  exports: [CommerceStore],
})
export class CommerceCoreModule {}
