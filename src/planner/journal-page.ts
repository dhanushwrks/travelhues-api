import { escapeHtml as e } from './plan-share.js';

export type JournalDay = {
  label: string;
  place: string;
  line: string;
  seen: string[];
  photos: { url: string; caption: string }[];
};

export type JournalView = { title: string; dateRange: string; places: string[]; by: string; days: JournalDay[] };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What people see who get the link: only what the traveller chose to show. */
export function journalPage(trip: JournalView) {
  const photos = trip.days.flatMap((day) => day.photos);
  const seen = trip.days.reduce((n, day) => n + day.seen.length, 0);
  const facts = [plural(trip.days.length, 'day'), seen ? plural(seen, 'place') : '', photos.length ? plural(photos.length, 'photo') : ''].filter(Boolean);
  const days = trip.days
    .map((day, i) => ({ day, n: i + 1 }))
    .filter(({ day }) => day.line || day.seen.length || day.photos.length)
    .map(
      ({ day, n }) => `<section><h2>Day ${n}</h2><p class="where">${e([day.label, day.place].filter(Boolean).join(', '))}</p>
${day.line ? `<p class="line">${e(day.line)}</p>` : ''}
${day.photos.length ? `<div class="photos">${day.photos.map((row) => `<figure><img src="${e(row.url)}" alt="${e(row.caption || `Photo from day ${n}`)}" loading="lazy">${row.caption ? `<figcaption>${e(row.caption)}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
${day.seen.length ? `<ul>${day.seen.map((name) => `<li>${e(name)}</li>`).join('')}</ul>` : ''}</section>`,
    )
    .join('');
  return page(
    trip.title,
    `<header><h1>${e(trip.title)}</h1><p>${e(trip.dateRange)}<br>${e(trip.places.join(', '))}</p><p class="facts">${e(facts.join(', '))}. By ${e(trip.by)}</p></header>
${days || '<p>Nothing here yet. Come back soon.</p>'}
<footer>Made with TravelHues</footer>`,
  );
}

export const missingJournalPage = () => page('This journal is not shared', '<header><h1>This journal is not shared</h1><p>The link was turned off or replaced. Ask for a new one.</p></header>');

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,noimageindex"><title>${e(title)}</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f4f7f6;color:#12232a;font:17px/1.55 system-ui,sans-serif}main{max-width:720px;margin:0 auto;padding:40px 20px 72px}h1{font-size:clamp(34px,8vw,52px);line-height:1.08;letter-spacing:-.02em;margin:0 0 12px;overflow-wrap:anywhere}p{margin:0}header{margin-bottom:44px}header p,.where,footer{color:#4a6168}.facts{margin-top:10px}section{margin:0 0 52px}h2{font-size:26px;line-height:1.2;margin:0}.line{font-size:20px;line-height:1.5;margin:14px 0 0;white-space:pre-line;overflow-wrap:anywhere}.photos{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:18px}figure{margin:0}figure:first-child{grid-column:1/-1}img{display:block;width:100%;aspect-ratio:1;object-fit:cover;border-radius:14px;background:#dde8ea}figure:first-child img{aspect-ratio:4/3}figcaption{font-size:14px;color:#4a6168;padding:6px 2px 4px;overflow-wrap:anywhere}ul{list-style:none;display:flex;flex-wrap:wrap;gap:8px;margin:18px 0 0;padding:0}li{background:#d8eee7;color:#1f5a4b;border-radius:99px;padding:5px 13px;font-size:14px;overflow-wrap:anywhere}footer{font-size:14px}</style></head><body><main>${body}</main></body></html>`;
}
