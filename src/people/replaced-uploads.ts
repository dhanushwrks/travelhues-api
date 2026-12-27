import { join } from 'node:path';
import { Injectable } from '@nestjs/common';
import { CommerceStore } from '../commerce/commerce.store.js';
import { removeFile } from '../http/sealed-files.js';
import { mediaDir } from '../http/uploads.js';
import { PlannerStore } from '../planner/planner.store.js';
import { StoreService } from '../store/store.service.js';
import { TripsStore } from '../trips/trips.store.js';

/** Deletes pictures and videos somebody replaced, here and in the backup. */
@Injectable()
export class ReplacedUploads {
  constructor(
    private readonly store: StoreService,
    private readonly planner: PlannerStore,
    private readonly commerce: CommerceStore,
    private readonly trips: TripsStore,
  ) {}

  /** `names` as in `/media/<name>`. One that anything else still mentions stays. */
  async remove(names: string[]) {
    for (const name of names) {
      if ([this.store, this.planner, this.commerce, this.trips].some((rows) => rows.mentions(name))) continue;
      await removeFile(join(mediaDir(), name));
    }
  }
}
