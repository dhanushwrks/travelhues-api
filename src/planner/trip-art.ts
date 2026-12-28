/**
 * Place drawings in the public `trip-art` bucket, made and uploaded by
 * travelhues-app/scripts/upload-trip-art.mjs. Add a place here once its
 * picture is in the bucket. The words are how travelers and Google name it.
 */
const drawings: Record<string, string[]> = {
  alleppey: ['alleppey', 'alappuzha'],
  ayutthaya: ['ayutthaya'],
  bangkok: ['bangkok'],
  cappadocia: ['cappadocia', 'goreme', 'uchisar', 'urgup'],
  'chiang-mai': ['chiang mai'],
  dubai: ['dubai'],
  hanoi: ['hanoi'],
  'hoi-an': ['hoi an'],
  istanbul: ['istanbul'],
  kochi: ['kochi', 'cochin'],
  'koh-lanta': ['koh lanta', 'ko lanta'],
  krabi: ['krabi', 'ao nang', 'railay'],
  kyoto: ['kyoto'],
  munnar: ['munnar'],
  pai: ['pai'],
  phuket: ['phuket'],
  singapore: ['singapore'],
  tokyo: ['tokyo'],
  ubud: ['ubud'],
  uluwatu: ['uluwatu'],
};

/** Lower case, no accents, whole words between single spaces: "Hội An" becomes " hoi an ". */
const words = (text: string) =>
  ` ${text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

function drawingOf(place: string) {
  const name = words(place);
  return Object.keys(drawings).find((key) => drawings[key].some((word) => name.includes(` ${word} `)));
}

/**
 * The cover of a new trip: the drawing of the place with the most nights, the
 * earlier one when two are equal. Places without a drawing are passed over;
 * with none left, the destination's own cover stays.
 */
export function coverFor(route: { place: string; nights: number }[], otherwise: string) {
  const base = process.env.SUPABASE_URL;
  if (!base) return otherwise;
  let best: { key: string; nights: number } | undefined;
  for (const { place, nights } of route) {
    const key = drawingOf(place);
    if (key && (!best || nights > best.nights)) best = { key, nights };
  }
  return best ? `${base.replace(/\/$/, '')}/storage/v1/object/public/trip-art/${best.key}.webp` : otherwise;
}
