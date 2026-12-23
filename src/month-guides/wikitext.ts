import type { GuidePoint } from './month-guides.types.js';

export type Listing = { kind: GuidePoint['kind']; name: string; lat: number | null; lng: number | null; wikidata: string };

const listingKinds: Record<string, GuidePoint['kind']> = { see: 'see', do: 'do', eat: 'eat', drink: 'eat' };

/** The text between a template's braces, nested ones and all. */
function* templates(wikitext: string) {
  for (const open of wikitext.matchAll(/\{\{\s*(see|do|eat|drink|listing|marker)\s*(?=[|\n])/gi)) {
    let depth = 0;
    for (let i = open.index; i < wikitext.length && i < open.index + 6000; i += 1) {
      if (wikitext.startsWith('{{', i)) {
        depth += 1;
        i += 1;
      } else if (wikitext.startsWith('}}', i)) {
        depth -= 1;
        i += 1;
        if (depth === 0) {
          yield { name: open[1].toLowerCase(), body: wikitext.slice(open.index, i + 1) };
          break;
        }
      }
    }
  }
}

/** A template's `key=value` parts. Pipes inside links and other templates do not split it. */
function fields(body: string) {
  const found = new Map<string, string>();
  const keep = (part: string) => {
    const at = part.indexOf('=');
    if (at > 0) found.set(part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim());
  };
  let depth = 0;
  let from = 0;
  const inside = body.slice(2, -2);
  for (let i = 0; i < inside.length; i += 1) {
    const pair = inside.slice(i, i + 2);
    if (pair === '{{' || pair === '[[') depth += 1;
    else if (pair === '}}' || pair === ']]') depth -= 1;
    else {
      if (inside[i] === '|' && depth === 0) {
        keep(inside.slice(from, i));
        from = i + 1;
      }
      continue;
    }
    i += 1;
  }
  keep(inside.slice(from));
  return (key: string) => found.get(key) ?? '';
}

const degrees = (text: string) => (/^-?\d{1,3}(\.\d+)?$/.test(text) ? Number(text) : null);

/** Sights, things to do and places to eat, with where they are when the page says. */
export function listings(wikitext: string): Listing[] {
  const seen = new Set<string>();
  return [...templates(wikitext)].flatMap(({ name, body }) => {
    const field = fields(body);
    const kind = listingKinds[name] ?? listingKinds[field('type').toLowerCase()];
    const title = plain(field('name'));
    if (!kind || !title || title.length > 80 || seen.has(title.toLowerCase())) return [];
    seen.add(title.toLowerCase());
    const lat = degrees(field('lat'));
    const lng = degrees(field('long'));
    const pinned = lat !== null && lng !== null;
    return [{ kind, name: title, lat: pinned ? lat : null, lng: pinned ? lng : null, wikidata: /^Q\d+$/.exec(field('wikidata'))?.[0] ?? '' }];
  });
}

/** Wiki markup as plain sentences. Listings keep their name and what is said about them. */
export function plain(wikitext: string): string {
  let text = wikitext.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>|<ref[\s\S]*?<\/ref>|<gallery[\s\S]*?<\/gallery>/gi, '');
  text = text.replace(/\[\[(?:File|Image):(?:[^[\]]|\[\[[^\]]*\]\])*\]\]/gi, '');
  for (const { body } of [...templates(text)]) {
    const field = fields(body);
    const said = ['name', 'content', 'hours', 'price'].map((key) => field(key).replace(/\.$/, '')).filter(Boolean);
    text = text.replace(body, () => said.join('. '));
  }
  // Innermost first, a few layers deep.
  for (let i = 0; i < 4; i += 1) text = text.replace(/\{\{([^{}]*)\}\}/g, (_, inside: string) => (/^\s*(THB|INR|USD|JPY|VND|MYR|IDR|KRW|NPR|PHP|[A-Z]{3})\s*\|/.test(inside) ? inside.split('|').slice(0, 2).join(' ') : ''));
  return text
    .replace(/\{\|[\s\S]*?\|\}/g, '')
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/\[(?:https?:)?\/\/\S+\s+([^\]]+)\]/g, '$1')
    .replace(/\[?(?:https?:)?\/\/\S+\]?/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/'{2,}/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/^[=\s]*([^=\n]+?)\s*=+\s*$/gm, '$1:')
    .replace(/^[*#:;]+\s*/gm, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** One top section of a page, by its heading. */
export function section(wikitext: string, ...headings: string[]): string {
  const parts = wikitext.split(/^==(?!=)\s*(.+?)\s*==\s*$/m);
  return headings
    .map((heading) => {
      const at = parts.findIndex((part, i) => i % 2 === 1 && part.toLowerCase() === heading.toLowerCase());
      return at < 0 ? '' : parts[at + 1];
    })
    .join('\n');
}
