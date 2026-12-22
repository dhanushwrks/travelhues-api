import { createReadStream, createWriteStream } from 'node:fs';
import { open, rename, rm, type FileHandle } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

type Box = { type: string; at: number; size: number; head: number };

/** A minute of video has an index of well under a megabyte. */
const maxIndex = 8_000_000;
/** Boxes that hold the ones we are after. */
const holders = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

/**
 * Puts an MP4's index (`moov`) before its pictures and sound (`mdat`), so a
 * phone can start playing with the first bytes. Phones and encoders write it
 * last, and a player then has to fetch the end of the file first. The picture
 * and sound are not touched. Returns whether the file was changed; anything it
 * does not understand is left as it was.
 */
export async function startEarly(path: string): Promise<boolean> {
  const file = await open(path, 'r');
  let order: Box[];
  let moov: Buffer;
  try {
    const { size } = await file.stat();
    order = await topBoxes(file, size);
    const index = order.find((box) => box.type === 'moov');
    const media = order.findIndex((box) => box.type === 'mdat');
    if (!index || media < 0 || order.indexOf(index) < media || index.size > maxIndex) return false;
    if (order.filter((box) => box.type === 'mdat').length > 1 || order.some((box) => box.type === 'moof')) return false;
    moov = Buffer.alloc(index.size);
    await file.read(moov, 0, index.size, index.at);
    // Everything from the pictures up to the old index moves back by its size.
    if (!shift(moov, index.head, moov.length, index.size, order[media].at, index.at)) return false;
  } finally {
    await file.close();
  }

  const index = order.find((box) => box.type === 'moov')!;
  const first = order.find((box) => box.type === 'mdat')!.at;
  const next = `${path}.early`;
  try {
    const out = createWriteStream(next);
    const from = async function* () {
      if (first > 0) yield* createReadStream(path, { start: 0, end: first - 1 });
      yield moov;
      yield* createReadStream(path, { start: first, end: index.at - 1 });
      yield* createReadStream(path, { start: index.at + index.size });
    };
    await pipeline(from, out);
    await rename(next, path);
    return true;
  } catch (error) {
    await rm(next, { force: true });
    throw error;
  }
}

async function topBoxes(file: FileHandle, size: number) {
  const boxes: Box[] = [];
  const head = Buffer.alloc(16);
  for (let at = 0; at + 8 <= size; ) {
    await file.read(head, 0, 16, at);
    const box = readBox(head, 0, at, size);
    if (!box) return [];
    boxes.push(box);
    if (boxes.length > 200) return [];
    at += box.size;
  }
  return boxes;
}

function readBox(bytes: Buffer, offset: number, at: number, end: number): Box | null {
  let size = bytes.readUInt32BE(offset);
  const type = bytes.toString('latin1', offset + 4, offset + 8);
  let head = 8;
  if (size === 1) {
    if (offset + 16 > bytes.length) return null;
    size = Number(bytes.readBigUInt64BE(offset + 8));
    head = 16;
  } else if (size === 0) {
    size = end - at;
  }
  return size < head || at + size > end ? null : { type, at, size, head };
}

/** Adds `by` to every offset in the index. False when it holds something odd. */
function shift(bytes: Buffer, from: number, to: number, by: number, low: number, high: number): boolean {
  for (let at = from; at + 8 <= to; ) {
    const box = readBox(bytes, at, at, to);
    if (!box) return false;
    const body = at + box.head;
    if (holders.has(box.type)) {
      if (!shift(bytes, body, at + box.size, by, low, high)) return false;
    } else if (box.type === 'cmov') {
      return false;
    } else if (box.type === 'stco' || box.type === 'co64') {
      const wide = box.type === 'co64' ? 8 : 4;
      if (box.size < box.head + 8) return false;
      const count = bytes.readUInt32BE(body + 4);
      if (body + 8 + count * wide > at + box.size) return false;
      for (let i = 0; i < count; i++) {
        const spot = body + 8 + i * wide;
        const was = wide === 8 ? Number(bytes.readBigUInt64BE(spot)) : bytes.readUInt32BE(spot);
        if (was < low || was >= high || (wide === 4 && was + by > 0xffffffff)) return false;
        if (wide === 8) bytes.writeBigUInt64BE(BigInt(was + by), spot);
        else bytes.writeUInt32BE(was + by, spot);
      }
    }
    at += box.size;
  }
  return true;
}
