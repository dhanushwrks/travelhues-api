import { Module } from '@nestjs/common';
import { PlannerStore } from './planner.store.js';

/** Just the store, so orders can hand over a creator's trip without a cycle. */
@Module({
  providers: [PlannerStore],
  exports: [PlannerStore],
})
export class PlannerCoreModule {}
