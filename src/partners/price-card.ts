/**
 * GetYourGuide's own card for one tour, with today's price and its next dates.
 * It is their official widget on a small page of ours, so the price always
 * comes from them and the booking counts for our account.
 */

/** Our own suggestions and the tour each one is. Checked on 2026-12-22. */
const tours: Record<string, number> = {
  'floating market morning trip': 1027531,
  'ethical elephant sanctuary half day': 911878,
  'hong islands by speedboat': 843710,
  'phang nga bay by longtail': 522257,
  'four islands snorkel trip': 547362,
  'bamboo island snorkel trip': 1199227,
  'ang thong marine park boat trip': 520519,
  'ruins by bicycle': 509669,
  'pai canyon and hot springs loop': 1558741,
};

const known = new Set(Object.values(tours));

const partnerId = () => (process.env.GETYOURGUIDE_PARTNER_ID ?? '').trim();

/** Where the app finds the card for an activity, or '' when there is none. */
export function priceCardFor(title: string): string {
  const tour = tours[title.trim().toLowerCase()];
  return tour && partnerId() ? `/partners/price-card/${tour}` : '';
}

/** The page the app shows inside its own sheet. '' for a tour we did not choose. */
export function priceCardPage(tour: string): string {
  const id = partnerId();
  if (!known.has(Number(tour)) || !/^[A-Za-z0-9]{1,20}$/.test(id)) return '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Price on GetYourGuide</title>
<style>html,body{margin:0;background:#fff;font-family:Sora,system-ui,sans-serif}</style>
</head>
<body>
<div id="card" data-gyg-widget="availability" data-gyg-tour-id="${Number(tour)}" data-gyg-partner-id="${id}" data-gyg-variant="horizontal" data-gyg-currency="INR" data-gyg-locale-code="en-US" data-gyg-cmp="th-price-card"></div>
<script>
// Tells the app how tall the card is, once GetYourGuide has filled it in.
const card = document.getElementById('card');
let last = 0;
const tell = () => {
  const height = card.querySelector('iframe') ? Math.ceil(card.getBoundingClientRect().height) : 0;
  if (height > 60 && height !== last && window.PriceCard) window.PriceCard.postMessage(String((last = height)));
};
new ResizeObserver(tell).observe(card);
</script>
<script async src="https://widget.getyourguide.com/dist/pa.umd.production.min.js"></script>
</body>
</html>`;
}
