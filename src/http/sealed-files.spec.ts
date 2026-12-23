import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { forgetKeys, openFile, saveFile, sealFile, sealFolder, sendFile } from './sealed-files.js';

const read = async (path: string, range?: { start: number; end: number }) => {
  const { stream } = await openFile(path, range);
  const parts: Buffer[] = [];
  for await (const bytes of stream) parts.push(bytes as Buffer);
  return Buffer.concat(parts);
};

describe('locked files', () => {
  const env = { ...process.env };
  let folder = '';
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'th-sealed-'));
    process.env.FILE_KEY_PATH = join(mkdtempSync(join(tmpdir(), 'th-key-')), 'file.key');
    delete process.env.FILE_KEY;
    forgetKeys();
  });
  afterAll(() => {
    process.env = env;
    forgetKeys();
  });

  it('keeps nothing readable on disk, and gives back what went in', async () => {
    const path = join(folder, 'ticket.pdf');
    for (const size of [0, 1, 65_535, 65_536, 65_537, 200_000]) {
      const bytes = Buffer.concat([Buffer.from('%PDF passenger '), randomBytes(size)]).subarray(0, size);
      await saveFile(path, bytes);
      expect(readFileSync(path).includes('passenger')).toBe(false);
      expect((await openFile(path)).size).toBe(size);
      expect((await read(path)).equals(bytes)).toBe(true);
    }
    expect(readdirSync(folder)).toEqual(['ticket.pdf']);
    expect(statSync(process.env.FILE_KEY_PATH!).mode & 0o777).toBe(0o600);
  });

  it('opens any part without the rest', async () => {
    const path = join(folder, 'clip.mp4');
    const bytes = randomBytes(200_000);
    await saveFile(path, bytes);
    for (const [start, end] of [[0, 0], [10, 65_535], [65_535, 65_536], [70_000, 199_999], [199_999, 199_999]]) {
      expect((await read(path, { start, end })).equals(bytes.subarray(start, end + 1))).toBe(true);
    }
  });

  it('does not open a file that was changed or cut short', async () => {
    const path = join(folder, 'visa.png');
    const bytes = randomBytes(150_000);
    await saveFile(path, bytes);
    const stored = readFileSync(path);
    stored[70_000] ^= 1;
    writeFileSync(path, stored);
    await expect(read(path)).rejects.toThrow();
    await saveFile(path, bytes);
    truncateSync(path, 24 + 2 * (65_536 + 16));
    await expect(read(path)).rejects.toThrow();
  });

  it('opens older files, locks them once, and clears what a restart left behind', async () => {
    const path = join(folder, 'old.pdf');
    writeFileSync(path, '%PDF old');
    writeFileSync(join(folder, 'now.part'), 'coming in');
    writeFileSync(join(folder, 'then.seal'), 'left');
    utimesSync(join(folder, 'then.seal'), new Date(0), new Date(0));
    expect((await read(path)).toString()).toBe('%PDF old');
    expect((await read(path, { start: 1, end: 3 })).toString()).toBe('PDF');
    expect(await sealFolder(folder)).toBe(1);
    expect(readFileSync(path).includes('old')).toBe(false);
    expect((await read(path)).toString()).toBe('%PDF old');
    expect(await sealFolder(folder)).toBe(0);
    expect(readdirSync(folder).sort()).toEqual(['now.part', 'old.pdf']);
    expect(await sealFolder(join(folder, 'nothing'))).toBe(0);
  });

  it('still opens files after FILE_KEY is set, and refuses with another key', async () => {
    const path = join(folder, 'a.pdf');
    await saveFile(path, Buffer.from('one'));
    process.env.FILE_KEY = randomBytes(32).toString('base64');
    forgetKeys();
    expect((await read(path)).toString()).toBe('one');
    const next = join(folder, 'b.pdf');
    await saveFile(next, Buffer.from('two'));
    delete process.env.FILE_KEY;
    forgetKeys();
    await expect(openFile(next)).rejects.toThrow('another key');
    process.env.FILE_KEY = 'short';
    forgetKeys();
    await expect(sealFile(join(folder, 'a.pdf'))).resolves.toBe(false);
    await expect(saveFile(path, Buffer.from('x'))).rejects.toThrow('32 bytes');
  });

  it('answers byte ranges', async () => {
    const path = join(folder, 'clip.mp4');
    const bytes = randomBytes(100_000);
    await saveFile(path, bytes);
    const app = express();
    app.get('/clip', (request, response) => void sendFile(request, response, path, 'video/mp4'));
    const server: Server = createServer(app).listen(0);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/clip`;
    const whole = await fetch(url);
    expect([whole.status, whole.headers.get('content-length'), whole.headers.get('accept-ranges')]).toEqual([200, '100000', 'bytes']);
    expect(Buffer.from(await whole.arrayBuffer()).equals(bytes)).toBe(true);
    const part = await fetch(url, { headers: { range: 'bytes=65000-66000' } });
    expect([part.status, part.headers.get('content-range')]).toEqual([206, 'bytes 65000-66000/100000']);
    expect(Buffer.from(await part.arrayBuffer()).equals(bytes.subarray(65_000, 66_001))).toBe(true);
    expect((await fetch(url, { headers: { range: 'bytes=200000-' } })).status).toBe(416);
    expect((await fetch(url, { method: 'HEAD' })).headers.get('content-length')).toBe('100000');
    server.close();
  });
});
