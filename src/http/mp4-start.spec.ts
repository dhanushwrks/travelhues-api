import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startEarly } from './mp4-start.js';

const dir = mkdtempSync(join(tmpdir(), 'th-mp4-'));
const box = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const offsets = (wide: boolean, ...list: number[]) => {
  const body = Buffer.alloc(8 + list.length * (wide ? 8 : 4));
  body.writeUInt32BE(list.length, 4);
  list.forEach((n, i) => (wide ? body.writeBigUInt64BE(BigInt(n), 8 + i * 8) : body.writeUInt32BE(n, 8 + i * 4)));
  return box(wide ? 'co64' : 'stco', body);
};
const index = (table: Buffer) => box('moov', box('mvhd', Buffer.alloc(20)), box('trak', box('mdia', box('minf', box('stbl', table)))));
const ftyp = box('ftyp', Buffer.from('isom0000'));
const media = box('mdat', Buffer.from('FIRSTsecond'));
const at = ftyp.length + 8;

function file(name: string, ...parts: Buffer[]) {
  const path = join(dir, name);
  writeFileSync(path, Buffer.concat(parts));
  return path;
}

describe('startEarly', () => {
  it.each([false, true])('moves the index first and keeps every offset pointing at the same bytes (64-bit: %s)', async (wide) => {
    const path = file(`late-${wide}.mp4`, ftyp, media, index(offsets(wide, at, at + 5)), box('free', Buffer.alloc(3)));
    const size = readFileSync(path).length;
    expect(await startEarly(path)).toBe(true);
    const out = readFileSync(path);
    expect(out.length).toBe(size);
    expect(out.indexOf('moov')).toBeLessThan(out.indexOf('mdat'));
    const table = out.indexOf(wide ? 'co64' : 'stco') + 12;
    const read = (i: number) => (wide ? Number(out.readBigUInt64BE(table + i * 8)) : out.readUInt32BE(table + i * 4));
    expect(out.toString('latin1', read(0), read(0) + 5)).toBe('FIRST');
    expect(out.toString('latin1', read(1), read(1) + 6)).toBe('second');
    expect(await startEarly(path)).toBe(false);
  });

  it('leaves files it does not understand alone', async () => {
    const odd = [
      file('early.mp4', ftyp, index(offsets(false, 200)), media),
      file('cut.mp4', ftyp, media, index(offsets(false, at)).subarray(0, 40)),
      file('outside.mp4', ftyp, media, index(offsets(false, 9999))),
      file('fragments.mp4', ftyp, media, index(offsets(false, at)), box('moof')),
      file('not.mp4', Buffer.from('hello')),
    ];
    for (const path of odd) {
      const before = readFileSync(path);
      expect(await startEarly(path)).toBe(false);
      expect(readFileSync(path).equals(before)).toBe(true);
    }
  });
});
