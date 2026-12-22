import { Module } from '@nestjs/common';
import { ViatorDeals } from './viator.js';

/** On its own so the planner's cards and the click route share what was found. */
@Module({ providers: [ViatorDeals], exports: [ViatorDeals] })
export class DealsModule {}
