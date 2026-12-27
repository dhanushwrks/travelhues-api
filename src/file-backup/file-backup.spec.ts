import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeStorage } from '../../test/fake-storage.js';
import { forgetKeys, openFile, removeFile, saveFile, watchFiles } from '../http/sealed-files.js';
import { BackupBucket } from './backup-bucket.js';
import { nameOf, pathOf } from './backup-files.js';
import { FileBackup } from './file-backup.service.js';
import { restoreFiles } from './restore-files.js';

const read = async (path: string) => {
  const parts: Buffer[] = [];
  for await (const bytes of (await openFile(path)).stream) parts.push(bytes as Buffer);
  return Buffer.concat(parts);
};

describe('the backup of uploads', () => {
  const env = { ...process.env };
  let cloud: Awaited<ReturnType<typeof fakeStorage>>;
  let data = '';
  let backup: FileBackup;
  let said: string[];

  const picture = () => join(data, 'media', `${randomBytes(8).toString('hex')}.jpg`);
  const ticket = () => join(data, 'trip-files', 'plans', `${randomUUID()}.pdf`);
  const visa = () => join(data, 'trip-files', `${randomUUID()}.png`);

  function start() {
    backup = new FileBackup();
    const { logger } = backup as unknown as { logger: Record<string, (text: string) => void> };
    for (const level of ['log', 'warn', 'error']) logger[level] = (text) => void said.push(`${level}: ${text}`);
    backup.onModuleInit();
  }

  beforeEach(async () => {
    cloud = await fakeStorage('upload-backup');
    data = mkdtempSync(join(tmpdir(), 'th-backup-'));
    Object.assign(process.env, {
      STORE_PATH: join(data, 'store.json'),
      MEDIA_DIR: join(data, 'media'),
      SUPABASE_URL: cloud.url,
      SUPABASE_SECRET_KEY: 'made-up',
      FILE_BACKUP: 'on',
    });
    for (const name of ['TRIP_FILES_DIR', 'FILE_KEY', 'FILE_KEY_PATH']) delete process.env[name];
    forgetKeys();
    said = [];
    start();
  });
  afterEach(async () => {
    backup.onModuleDestroy();
    await cloud.close();
    process.env = { ...env };
    forgetKeys();
  });

  it('sends each upload right away, locked, and never the key or an email', async () => {
    const files = [picture(), ticket(), visa()];
    for (const path of files) await saveFile(path, Buffer.from('%PDF passenger Asha'));
    await saveFile(join(data, 'trip-files', 'booking-emails', `${randomUUID()}.eml`), Buffer.from('mail'));
    writeFileSync(join(data, 'media', 'half.part'), 'x');
    await backup.settled();
    await backup.work();
    expect([...cloud.files.keys()].sort()).toEqual(files.map((path) => nameOf(path)).sort());
    const key = readFileSync(join(data, 'file.key'), 'utf8').trim();
    for (const [name, bytes] of cloud.files) {
      expect(bytes.equals(readFileSync(pathOf(name)!))).toBe(true);
      expect(bytes.includes('passenger')).toBe(false);
      expect(bytes.includes(key) || bytes.includes(Buffer.from(key, 'hex'))).toBe(false);
    }
  });

  it('sends older files once a day, and locks one that was not', async () => {
    backup.onModuleDestroy();
    const old = picture();
    mkdirSync(join(data, 'media'));
    writeFileSync(old, 'a picture from before');
    start();
    await backup.work();
    expect(cloud.files.get(nameOf(old)!)!.subarray(0, 4).toString()).toBe('THF1');
    const calls = cloud.calls.length;
    await backup.work();
    expect(cloud.calls.length).toBe(calls);
  });

  it('takes deleted files out, also when storage was down and the server restarted', async () => {
    const [first, second, stays] = [picture(), ticket(), picture()];
    for (const path of [first, second, stays]) await saveFile(path, Buffer.from('x'));
    await removeFile(first);
    await backup.settled();
    expect([...cloud.files.keys()].sort()).toEqual([nameOf(second), nameOf(stays)].sort());

    cloud.state.down = true;
    await removeFile(second);
    await backup.settled();
    expect(existsSync(second)).toBe(false);
    expect(cloud.files.has(nameOf(second)!)).toBe(true);
    expect(said.join()).toContain('still in the backup');
    // Never brought back, even before the copy is gone.
    cloud.state.down = false;
    await restoreFiles(BackupBucket.open()!);
    expect(existsSync(second)).toBe(false);

    backup.onModuleDestroy();
    start();
    await backup.work();
    expect([...cloud.files.keys()]).toEqual([nameOf(stays)]);
    expect(readdirSync(join(data, 'removed-files'))).toEqual([]);
  });

  it('does not send a file that is deleted in the same moment', async () => {
    const path = picture();
    await saveFile(path, randomBytes(200_000));
    await removeFile(path);
    await backup.settled();
    expect(cloud.files.size).toBe(0);
  });

  it('keeps every copy when the disk is lost, and says so', async () => {
    const files = [picture(), ticket()];
    for (const path of files) await saveFile(path, Buffer.from('x'));
    await backup.settled();
    rmSync(join(data, 'media'), { recursive: true });
    rmSync(join(data, 'trip-files'), { recursive: true });
    await backup.work();
    expect(cloud.files.size).toBe(2);
    expect(said.join()).toContain('2 files are in the backup but not on this server');
  });

  it('does not write a damaged file over a good copy', async () => {
    const path = picture();
    await saveFile(path, randomBytes(100_000));
    await backup.settled();
    const good = cloud.files.get(nameOf(path)!)!;
    truncateSync(path, 500);
    await backup.work();
    expect(cloud.files.get(nameOf(path)!)).toBe(good);
    expect(said.join()).toContain('1 files differ');
  });

  it('tries again when storage refused, and an upload does not fail for it', async () => {
    cloud.state.down = true;
    const path = picture();
    await saveFile(path, Buffer.from('x'));
    await backup.work();
    expect(existsSync(path)).toBe(true);
    cloud.state.down = false;
    await backup.work();
    expect(cloud.files.has(nameOf(path)!)).toBe(true);
  });

  it('does nothing unless it is switched on', async () => {
    backup.onModuleDestroy();
    delete process.env.FILE_BACKUP;
    start();
    const path = picture();
    await saveFile(path, Buffer.from('x'));
    await removeFile(path);
    await backup.settled();
    expect(cloud.calls).toEqual([]);
    expect(existsSync(path)).toBe(false);
  });

  it('is told of every deletion: nothing else deletes files by itself', () => {
    const allowed = [
      // Only half-written files, or emails, which have no copy.
      'booking-mail/booking-mail.service.ts', 'http/mp4-start.ts', 'http/sealed-files.ts', 'planner/trip-video-files.ts', 'planner/trip-videos.service.ts',
      'file-backup/backup-files.ts', 'file-backup/file-backup.service.ts', 'file-backup/restore-files.ts',
    ];
    const found = (readdirSync('src', { recursive: true }) as string[])
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
      .filter((file) => /import \{[^}]*\b(unlink|unlinkSync|rm|rmSync)\b[^}]*\} from 'node:fs/.test(readFileSync(join('src', file), 'utf8')));
    // A new one? Use `removeFile` from sealed-files.ts, or the copy of a deleted file stays in the backup.
    expect(found.sort()).toEqual(allowed.sort());
  });

  it('lists past a thousand files', async () => {
    for (let i = 0; i < 1001; i += 1) cloud.files.set(`media/${i.toString(16).padStart(16, '0')}.jpg`, Buffer.from('x'));
    cloud.files.set(`trip-files/plans/${randomUUID()}.pdf`, Buffer.from('x'));
    expect((await BackupBucket.open()!.list()).size).toBe(1002);
  });

  describe('restoring', () => {
    let files: { path: string; bytes: Buffer }[];
    let key = '';
    /** A new server: nothing on disk, not even the key. */
    beforeEach(async () => {
      files = [picture(), ticket(), visa()].map((path, i) => ({ path, bytes: randomBytes([10, 65_536, 200_000][i]) }));
      for (const { path, bytes } of files) await saveFile(path, bytes);
      await backup.settled();
      backup.onModuleDestroy();
      watchFiles(null);
      key = readFileSync(join(data, 'file.key'), 'utf8').trim();
      rmSync(data, { recursive: true });
      forgetKeys();
    });

    it('brings everything back with the safe copy of the key', async () => {
      process.env.FILE_KEY = key;
      expect(await restoreFiles(BackupBucket.open()!)).toEqual({ copies: 3, restored: 3, there: 0, failed: [] });
      for (const { path, bytes } of files) expect((await read(path)).equals(bytes)).toBe(true);
      expect(await restoreFiles(BackupBucket.open()!)).toMatchObject({ restored: 0, there: 3 });
    });

    it('stops without a key, and makes none', async () => {
      await expect(restoreFiles(BackupBucket.open()!)).rejects.toThrow('no key on this server');
      expect(existsSync(join(data, 'file.key'))).toBe(false);
    });

    it('puts nothing in place with a wrong key, or that was changed', async () => {
      process.env.FILE_KEY = randomBytes(32).toString('hex');
      expect((await restoreFiles(BackupBucket.open()!)).failed.map((row) => row.why)).toEqual(Array(3).fill('This file was locked with another key'));
      process.env.FILE_KEY = key;
      forgetKeys();
      const name = nameOf(files[2].path)!;
      const changed = Buffer.from(cloud.files.get(name)!);
      changed[70_000] ^= 1;
      cloud.files.set(name, changed);
      const result = await restoreFiles(BackupBucket.open()!);
      expect(result).toMatchObject({ restored: 2, failed: [{ name }] });
      expect(existsSync(files[2].path)).toBe(false);
      expect(readdirSync(join(data, 'trip-files'))).toEqual(['plans']);
    });

    it('checks every copy without touching the disk', async () => {
      process.env.FILE_KEY = key;
      expect(await restoreFiles(BackupBucket.open()!, true)).toMatchObject({ copies: 3, restored: 3, failed: [] });
      expect(existsSync(data)).toBe(false);
    });
  });
});
