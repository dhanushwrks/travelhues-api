import { Module } from '@nestjs/common';
import { ControlsService } from './controls.service.js';

/** No imports, so sign-in and the planner can both ask it. */
@Module({ providers: [ControlsService], exports: [ControlsService] })
export class ControlsModule {}
