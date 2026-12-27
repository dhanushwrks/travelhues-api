import { existsSync } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { sealFile, watchFiles } from '../http/sealed-files.js';
import { BackupBucket } from './backup-bucket.js';
import { forgetRemoved, nameOf, namesOnDisk, noteRemoved, pathOf, removedNames } from './backup-files.js';

const hour = 3_600_000;
const day = 24 * hour;
/** The free plan of Supabase holds 1 GB for all buckets, and past it trip videos stop playing too. */
const large = 500 * 1024 * 1024;

const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Keeps a copy of every upload in a private bucket. A new file goes there
 * right away and a deleted one leaves right away; once a day everything is
 * compared, for what went wrong in between.
 *
 * A file that is missing here without having been deleted is never taken out
 * of the bucket: that is what a lost disk looks like.
 */
@Injectable()
export class FileBackup implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FileBackup.name);
  private bucket: BackupBucket | null = null;
  private timers: NodeJS.Timeout[] = [];
  /** One thing at a time, so a file is never sent after it was deleted. */
  private line: Promise<unknown> = Promise.resolve();
  private clearing = false;
  private comparedAt = 0;

  onModuleInit() {
    // Only where it is asked for: a laptop with the same keys must not mix its files in.
    if (process.env.FILE_BACKUP?.trim() !== 'on') return;
    this.bucket = BackupBucket.open();
    if (!this.bucket) {
      this.logger.error('FILE_BACKUP is on, but SUPABASE_URL or SUPABASE_SECRET_KEY is missing: uploads have no copy');
      return;
    }
    watchFiles({
      saved: (path) => this.saved(path),
      removing: (path) => this.removing(path),
      removed: (path) => this.removed(path),
    });
    this.timers = [setTimeout(() => void this.work(), 2 * 60_000), setInterval(() => void this.work(), hour)];
    for (const timer of this.timers) timer.unref();
  }

  onModuleDestroy() {
    if (this.bucket) watchFiles(null);
    for (const timer of this.timers) clearTimeout(timer);
  }

  /** Every hour: deletions that are still open, and once a day the comparison. A failed one is tried again in an hour. */
  async work() {
    await this.next('Deleted files are still in the backup', () => this.clear());
    if (Date.now() - this.comparedAt < day) return;
    await this.next('The daily backup of uploads failed', async () => {
      if (await this.compare()) this.comparedAt = Date.now();
    });
  }

  /** Until everything asked for so far is done. */
  settled() {
    return this.line;
  }

  private next(failure: string, job: () => Promise<void>) {
    const run = this.line.then(job).catch((error: unknown) => this.logger.error(`${failure}: ${said(error)}`));
    this.line = run;
    return run;
  }

  private saved(path: string) {
    const name = nameOf(path);
    if (!name) return;
    void this.next(`${name} has no copy yet, the daily backup tries again`, async () => {
      if (existsSync(path)) await this.bucket!.put(name, path);
    });
  }

  /** Written down first: a restart or a refusal in the middle must not leave the copy behind. */
  private async removing(path: string) {
    const name = nameOf(path);
    if (name) await noteRemoved(name).catch((error: unknown) => this.logger.error(`Could not note that ${name} was deleted, its copy stays: ${said(error)}`));
  }

  private removed(path: string) {
    if (!nameOf(path) || this.clearing) return;
    this.clearing = true;
    void this.next('Deleted files are still in the backup, trying again within the hour', () => {
      this.clearing = false;
      return this.clear();
    });
  }

  private async clear() {
    const names = await removedNames();
    if (!names.length) return;
    // Also here, when the server stopped between the note and the file.
    await Promise.all(names.map((name) => rm(pathOf(name)!, { force: true })));
    await this.bucket!.remove(names);
    await Promise.all(names.map(forgetRemoved));
  }

  /** Sends what the bucket does not have. Says whether all of it got there. */
  private async compare() {
    const copies = await this.bucket!.list();
    const here = await namesOnDisk();
    let sent = 0;
    let failed = 0;
    let different = 0;
    for (const name of here) {
      const path = pathOf(name)!;
      try {
        const copy = copies.get(name);
        if (copy === undefined) {
          await sealFile(path);
          await this.bucket!.put(name, path);
          sent += 1;
        } else if (copy !== (await stat(path)).size) different += 1;
      } catch (error) {
        // Deleted meanwhile.
        if (!existsSync(path)) continue;
        failed += 1;
        this.logger.error(`${name} has no copy: ${said(error)}`);
      }
    }
    const known = new Set([...here, ...(await removedNames())]);
    // Saved and copied by another process of this server, or sent back since we looked.
    const lost = [...copies.keys()].filter((name) => !known.has(name) && pathOf(name) && !existsSync(pathOf(name)!));
    if (lost.length) {
      this.logger.error(`${lost.length} files are in the backup but not on this server. Nothing was deleted. To bring them back: npm run files:restore`);
    }
    // A file never changes under its name, so one of the two is damaged. The copy is not written over.
    if (different) this.logger.error(`${different} files differ from their copy in the backup. The copies were left as they are`);
    const size = [...copies.values()].reduce((sum, bytes) => sum + bytes, 0);
    if (size > large) this.logger.warn(`The backup holds ${Math.round(size / 1024 / 1024)} MB. The free plan of Supabase stops at 1 GB for everything`);
    this.logger.log(`Uploads compared with the backup: ${here.length} here, ${sent} sent, ${failed} failed`);
    return failed === 0;
  }
}
