import { uploadTypes } from '../http/uploads.js';

export type MailFile = { fileName: string; mimeType: string; bytes: Buffer };
export type Mail = {
  /** Lower-case names; a header sent twice has two values. */
  headers: Map<string, string[]>;
  /** What a person would read, without links. */
  text: string;
  files: MailFile[];
};

const maxDepth = 8;
const maxParts = 200;
/** Smaller pictures are logos and tracking dots. */
const minPicture = 15_000;
const maxHtml = 2_000_000;
const maxHeader = 4_000;
const hidden = new Set(['script', 'style', 'head', 'title']);
const breaks = new Set(['p', 'div', 'tr', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table']);

/** Reads a raw email: its text and the tickets in it, also when the confirmation was forwarded as an attachment. */
export function parseMail(raw: Buffer): Mail {
  const root = splitHead(raw.toString('latin1'));
  const out = { plain: [] as string[], html: [] as string[], extra: [] as string[], files: [] as MailFile[], parts: 0 };
  walk(root, out, 0);
  const plain = tidy(out.plain.join('\n'));
  const html = tidy(out.html.map(htmlText).join('\n'));
  // Some senders put only "View this email in a browser" in the plain part.
  const main = plain.length >= 200 || plain.length >= html.length ? plain : html;
  return { headers: root.headers, text: tidy([main, ...out.extra].join('\n\n')), files: out.files };
}

type Part = { headers: Map<string, string[]>; body: string };

function splitHead(source: string): Part {
  // A part may start with its text, after an empty line.
  const bare = /^\r?\n/.exec(source);
  if (bare) return { headers: new Map(), body: source.slice(bare[0].length) };
  const gap = /\r?\n\r?\n/.exec(source);
  const head = gap ? source.slice(0, gap.index) : source;
  const headers = new Map<string, string[]>();
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    headers.set(name, [...(headers.get(name) ?? []), line.slice(colon + 1).trim().slice(0, maxHeader)]);
  }
  return { headers, body: gap ? source.slice(gap.index + gap[0].length) : '' };
}

function walk(part: Part, out: { plain: string[]; html: string[]; extra: string[]; files: MailFile[]; parts: number }, depth: number) {
  if (depth > maxDepth || ++out.parts > maxParts) return;
  const type = params(part.headers.get('content-type')?.[0] ?? 'text/plain');
  const disposition = params(part.headers.get('content-disposition')?.[0] ?? '');
  if (type.value.startsWith('multipart/') && type.params.boundary) {
    for (const piece of pieces(part.body, type.params.boundary)) walk(splitHead(piece), out, depth + 1);
    return;
  }
  const bytes = decodeBody(part.body, part.headers.get('content-transfer-encoding')?.[0] ?? '');
  if (type.value === 'message/rfc822') {
    walk(splitHead(bytes.toString('latin1')), out, depth + 1);
    return;
  }
  const fileName = decodeWords(disposition.params.filename ?? type.params.name ?? '');
  // The bytes say what a file is; many senders call a PDF "application/octet-stream".
  const mimeType = !type.value.startsWith('text/') && Object.keys(uploadTypes).find((key) => uploadTypes[key].matches(bytes));
  if (mimeType) {
    if (mimeType === 'application/pdf' || bytes.length >= minPicture) out.files.push({ fileName, mimeType, bytes });
    return;
  }
  if (type.value === 'text/calendar') out.extra.push(decodeText(bytes, type.params.charset).slice(0, 6_000));
  else if (disposition.value === 'attachment') return;
  else if (type.value === 'text/plain') out.plain.push(decodeText(bytes, type.params.charset));
  else if (type.value === 'text/html') out.html.push(decodeText(bytes, type.params.charset));
}

function pieces(body: string, boundary: string) {
  const line = new RegExp(`(?:^|\\r?\\n)--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(--)?[ \\t]*(?=\\r?\\n|$)`, 'g');
  const found: string[] = [];
  let from = -1;
  for (const match of body.matchAll(line)) {
    if (from >= 0) found.push(body.slice(from, match.index));
    if (match[1]) return found;
    from = match.index + match[0].length + (/^\r?\n/.exec(body.slice(match.index + match[0].length, match.index + match[0].length + 2))?.[0].length ?? 0);
  }
  // Cut off before its last line: keep what arrived.
  if (from >= 0) found.push(body.slice(from));
  return found;
}

/** `type/sub; name="a.pdf"; name*=utf-8''a.pdf`, also in the numbered pieces long names are sent in. */
function params(header: string) {
  const [value = '', ...rest] = header.match(/(?:"(?:[^"\\]|\\.)*"|[^;"])+/g) ?? [];
  const found: Record<string, string> = {};
  const long: Record<string, { n: number; text: string }[]> = {};
  for (const item of rest) {
    const eq = item.indexOf('=');
    if (eq < 0) continue;
    const name = item.slice(0, eq).trim().toLowerCase();
    const text = item.slice(eq + 1).trim().replace(/^"([\s\S]*)"$/, '$1').replace(/\\(.)/g, '$1');
    const piece = /^([^*]+)\*(\d+)?\*?$/.exec(name);
    if (piece) (long[piece[1]] ??= []).push({ n: Number(piece[2] ?? 0), text });
    else found[name] = text;
  }
  for (const [name, list] of Object.entries(long)) {
    const joined = list.sort((a, b) => a.n - b.n).map((row) => row.text).join('');
    const coded = /^([\w-]*)'[^']*'([\s\S]*)$/.exec(joined);
    found[name] = coded ? decodeText(Buffer.from(coded[2].replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1'), coded[1]) : joined;
  }
  return { value: value.trim().toLowerCase(), params: found };
}

function decodeBody(body: string, encoding: string) {
  const kind = encoding.trim().toLowerCase();
  if (kind === 'base64') return Buffer.from(body, 'base64');
  if (kind === 'quoted-printable') return Buffer.from(unquote(body.replace(/=[ \t]*\r?\n/g, '')), 'latin1');
  return Buffer.from(body, 'latin1');
}

function unquote(text: string) {
  return text.replace(/=([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function decodeText(bytes: Buffer, charset = 'utf-8') {
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** Header words such as `=?UTF-8?Q?R=C3=A9servation?=`. */
export function decodeWords(text: string) {
  return text
    .replace(/(\?=)\s+(=\?)/g, '$1$2')
    .replace(/=\?([\w-]+)(?:\*\w+)?\?([bq])\?([^?]*)\?=/gi, (_, charset: string, kind: string, body: string) =>
      decodeText(kind.toLowerCase() === 'b' ? Buffer.from(body, 'base64') : Buffer.from(unquote(body.replace(/_/g, ' ')), 'latin1'), charset),
    );
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", rarr: '->', middot: '·', bull: '-', euro: '€', pound: '£', deg: '°', eacute: 'é' };

/** Readable lines from HTML: rows and paragraphs on their own line, cells apart. One pass, however broken it is. */
export function htmlText(html: string) {
  const source = html.slice(0, maxHtml).replace(/[\r\n\t ]+/g, ' ');
  const lower = source.toLowerCase();
  let out = '';
  let at = 0;
  while (at < source.length) {
    const open = source.indexOf('<', at);
    if (open < 0) break;
    out += source.slice(at, open);
    const comment = source.startsWith('<!--', open);
    const name = comment ? '' : (/^<\/?([a-z][a-z0-9]*)/.exec(lower.slice(open, open + 20))?.[1] ?? '');
    let close = comment ? source.indexOf('-->', open) + 2 : source.indexOf('>', open);
    if (!comment && hidden.has(name) && lower[open + 1] !== '/') {
      const end = lower.indexOf(`</${name}`, open);
      close = end < 0 ? -1 : source.indexOf('>', end);
    }
    // Never closed: a comment or script hides the rest, a stray "<" does not.
    if (close < open) {
      if (!comment && !hidden.has(name)) out += source.slice(open);
      at = source.length;
      break;
    }
    if ((name === 'td' || name === 'th') && lower[open + 1] === '/') out += '  ';
    else if (name === 'br' || (breaks.has(name) && lower[open + 1] === '/')) out += '\n';
    at = close + 1;
  }
  out += source.slice(at);
  return out.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{2,8}));/gi, (whole, dec: string, hex: string, name: string) => {
    if (name) return entities[name.toLowerCase()] ?? whole;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  });
}

/** Long tracking links would crowd out the booking. Nothing in an email is ever opened. */
function tidy(text: string) {
  return text
    .replace(/<?https?:\/\/[^\s<>")\]]+>?/gi, '')
    .replace(/\u034f|[\u200b-\u200f\u2060\ufeff\u00ad]/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\r?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
