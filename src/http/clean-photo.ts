import { BadRequestException } from '@nestjs/common';

const broken = () => new BadRequestException('That photo could not be read. Try another one.');

/**
 * A photo without what the phone wrote into it: where and when it was taken,
 * with which phone, a small preview, the video of a live photo. What is needed
 * to show it (its turn, its colours) stays. The picture itself is not touched.
 */
export function cleanPhoto(bytes: Buffer, mimeType: string) {
  if (mimeType === 'image/jpeg') return cleanJpeg(bytes);
  if (mimeType === 'image/png') return cleanPng(bytes);
  throw new BadRequestException('Photos must be JPEG or PNG');
}

function cleanJpeg(bytes: Buffer) {
  const kept: Buffer[] = [bytes.subarray(0, 2)];
  let turn = 1;
  let at = 2;
  let drawn = false;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) throw broken();
    const marker = bytes[at + 1];
    // Fill bytes may stand before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9) break;
    const size = bytes.readUInt16BE(at + 2);
    const end = at + 2 + size;
    if (size < 2 || end > bytes.length) throw broken();
    const segment = bytes.subarray(at, end);
    const body = segment.subarray(4);
    if (marker === 0xe1) turn = readTurn(body) ?? turn;
    const about = marker >= 0xe0 && marker <= 0xef;
    // JFIF, the colour profile and Adobe's colour order. Every other note goes.
    const needed = marker === 0xe0 || marker === 0xee || (marker === 0xe2 && body.subarray(0, 11).toString('latin1') === 'ICC_PROFILE');
    if (about ? needed : marker !== 0xfe) kept.push(segment);
    at = end;
    if (marker !== 0xda) continue;
    drawn = true;
    // The picture runs until a marker that is not a pause (D0 to D7) or a written FF (00).
    let next = at;
    while (next + 1 < bytes.length && !(bytes[next] === 0xff && bytes[next + 1] !== 0 && !(bytes[next + 1] >= 0xd0 && bytes[next + 1] <= 0xd7))) next += 1;
    if (next + 1 >= bytes.length) next = bytes.length;
    kept.push(bytes.subarray(at, next));
    at = next;
  }
  if (!drawn) throw broken();
  // Whatever stands after the end, such as a live photo's video, is left out.
  kept.push(Buffer.from([0xff, 0xd9]));
  if (turn > 1) kept.splice(1, 0, turnSegment(turn));
  return Buffer.concat(kept);
}

/** How the phone was held, 1 to 8, from the Exif part. */
function readTurn(body: Buffer) {
  if (body.subarray(0, 6).toString('latin1') !== 'Exif\0\0') return null;
  const tiff = body.subarray(6);
  if (tiff.length < 14) return null;
  const little = tiff.subarray(0, 2).toString('latin1') === 'II';
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const first = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (first + 2 > tiff.length) return null;
  for (let i = 0, count = u16(first); i < count; i += 1) {
    const at = first + 2 + i * 12;
    if (at + 12 > tiff.length) return null;
    if (u16(at) !== 0x0112) continue;
    const turn = u16(at + 8);
    return turn >= 1 && turn <= 8 ? turn : null;
  }
  return null;
}

/** An Exif part that only says how the picture is turned. */
function turnSegment(turn: number) {
  const tiff = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  return Buffer.concat([Buffer.from([0xff, 0xe1, 0, body.length + 2]), body]);
}

function cleanPng(bytes: Buffer) {
  const kept: Buffer[] = [bytes.subarray(0, 8)];
  const notes = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
  let at = 8;
  while (at + 12 <= bytes.length) {
    const end = at + 12 + bytes.readUInt32BE(at);
    if (end > bytes.length) throw broken();
    const type = bytes.subarray(at + 4, at + 8).toString('latin1');
    if (!notes.has(type)) kept.push(bytes.subarray(at, end));
    at = end;
    if (type === 'IEND') return Buffer.concat(kept);
  }
  throw broken();
}
