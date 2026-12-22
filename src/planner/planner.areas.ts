import type { ItemKind } from './planner.types.js';

/**
 * Parts of a country a traveler can pick, grouped by region, with the nights
 * people usually need and the airport that serves them. Also the usual ways to
 * travel between them. Times are typical, not a timetable: the app says "about"
 * and links to Google Maps for the live answer.
 */
export type Area = { name: string; region: string; sub: string; nights: number; airport: string };

const area = (region: string, name: string, sub: string, nights: number, airport: string): Area => ({ name, region, sub, nights, airport });

export const areas: Record<string, Area[]> = {
  Thailand: [
    area('Bangkok and around', 'Bangkok', 'Temples, food, markets', 2, 'BKK'),
    area('Bangkok and around', 'Ayutthaya', 'Old capital ruins', 1, 'BKK'),
    area('Bangkok and around', 'Kanchanaburi', 'River Kwai, waterfalls', 2, 'BKK'),
    area('North', 'Chiang Mai', 'Old city, mountains, cafés', 3, 'CNX'),
    area('North', 'Pai', 'Valley town, canyon, hot springs', 2, 'CNX'),
    area('Andaman side', 'Krabi', 'Ao Nang, Railay, island trips', 3, 'KBV'),
    area('Andaman side', 'Phi Phi', 'Cliffs, snorkelling, small island', 2, 'KBV'),
    area('Andaman side', 'Phuket', 'Beaches and the old town', 3, 'HKT'),
    area('Andaman side', 'Koh Lanta', 'Slow, long beaches', 3, 'KBV'),
    area('Gulf side', 'Koh Samui', 'Beaches, easy with family', 3, 'USM'),
    area('Gulf side', 'Koh Phangan', 'Quiet bays and party beach', 3, 'USM'),
    area('Gulf side', 'Koh Tao', 'Learn to dive', 2, 'USM'),
  ],
  Vietnam: [
    area('North', 'Hanoi', 'Old quarter, street food', 2, 'HAN'),
    area('North', 'Ha Long Bay', 'Overnight cruise', 1, 'HAN'),
    area('North', 'Sapa', 'Rice terraces, trekking', 2, 'HAN'),
    area('North', 'Ninh Binh', 'Boats through karst caves', 1, 'HAN'),
    area('Centre', 'Hoi An', 'Lantern town, tailors, beach', 3, 'DAD'),
    area('Centre', 'Da Nang', 'City beach, bridges', 2, 'DAD'),
    area('Centre', 'Hue', 'Imperial city', 1, 'HUI'),
    area('South', 'Ho Chi Minh City', 'Markets, history, nightlife', 2, 'SGN'),
    area('South', 'Phu Quoc', 'Island beaches', 3, 'PQC'),
  ],
  Japan: [
    area('Tokyo and around', 'Tokyo', 'Neighbourhoods, food, shopping', 3, 'NRT'),
    area('Tokyo and around', 'Hakone', 'Hot springs, Mount Fuji views', 1, 'NRT'),
    area('Tokyo and around', 'Nikko', 'Shrines in the forest', 1, 'NRT'),
    area('Kansai', 'Kyoto', 'Temples, gardens, old lanes', 3, 'KIX'),
    area('Kansai', 'Osaka', 'Street food and nightlife', 2, 'KIX'),
    area('Kansai', 'Nara', 'Deer park, great Buddha', 1, 'KIX'),
    area('Further out', 'Hiroshima', 'Peace park, Miyajima', 1, 'HIJ'),
    area('Further out', 'Sapporo', 'Snow, beer, seafood', 3, 'CTS'),
  ],
  Bali: [
    area('Inland', 'Ubud', 'Jungle, temples, yoga', 3, 'DPS'),
    area('Inland', 'Sidemen', 'Rice fields, quiet', 2, 'DPS'),
    area('South coast', 'Canggu', 'Surf and cafés', 3, 'DPS'),
    area('South coast', 'Seminyak', 'Beach clubs, dining', 2, 'DPS'),
    area('South coast', 'Uluwatu', 'Cliffs and surf', 2, 'DPS'),
    area('East and islands', 'Amed', 'Snorkelling, volcano views', 2, 'DPS'),
    area('East and islands', 'Nusa Penida', 'Cliff viewpoints, manta rays', 2, 'DPS'),
  ],
  Andaman: [
    area('South Andaman', 'Port Blair', 'Cellular Jail, arrival town', 1, 'IXZ'),
    area('Islands', 'Havelock', 'Radhanagar beach, diving', 3, 'IXZ'),
    area('Islands', 'Neil island', 'Small, slow, cycling', 2, 'IXZ'),
  ],
  Kerala: [
    area('Coast', 'Kochi', 'Fort Kochi, fishing nets', 2, 'COK'),
    area('Coast', 'Alleppey', 'Backwaters, houseboats', 1, 'COK'),
    area('Coast', 'Varkala', 'Cliff-top beach', 2, 'TRV'),
    area('Hills', 'Munnar', 'Tea estates', 2, 'COK'),
    area('Hills', 'Thekkady', 'Periyar lake, spice gardens', 1, 'COK'),
    area('Hills', 'Wayanad', 'Forest, waterfalls', 2, 'CCJ'),
  ],
  Korea: [
    area('North', 'Seoul', 'Palaces, markets, nightlife', 3, 'ICN'),
    area('North', 'Sokcho', 'Seoraksan mountains, coast', 2, 'ICN'),
    area('South', 'Busan', 'Beaches, fish market', 2, 'PUS'),
    area('South', 'Gyeongju', 'Royal tombs, temples', 1, 'PUS'),
    area('South', 'Jeju', 'Volcanic island', 3, 'CJU'),
  ],
};

export function areasFor(destination: string): Area[] {
  const key = Object.keys(areas).find((name) => name.toLowerCase() === destination.trim().toLowerCase());
  return key ? areas[key] : [];
}

export function areaNamed(place: string): Area | undefined {
  const name = place.trim().toLowerCase();
  return Object.values(areas).flat().find((row) => row.name.toLowerCase() === name);
}

export type CommuteOption = { mode: string; kind: ItemKind; title: string; sub: string; url: string };
type Way = [mode: string, kind: ItemKind, about: string];

const legs: Record<string, Way[]> = {
  'Bangkok|Chiang Mai': [['Flight', 'Flight', 'About 1 h 15 min in the air'], ['Night train', 'Train', 'About 11 to 13 h, sleeper berths'], ['Bus', 'Commute', 'About 10 h']],
  'Bangkok|Krabi': [['Flight', 'Flight', 'About 1 h 20 min in the air'], ['Night bus', 'Commute', 'About 12 h']],
  'Bangkok|Phuket': [['Flight', 'Flight', 'About 1 h 25 min in the air'], ['Night bus', 'Commute', 'About 12 to 13 h']],
  'Bangkok|Koh Samui': [['Flight', 'Flight', 'About 1 h in the air'], ['Train or bus, then ferry', 'Ferry', 'Most of a day or overnight']],
  'Ayutthaya|Bangkok': [['Train', 'Train', 'About 1 to 2 h'], ['Private car', 'Commute', 'About 1 h 30 min']],
  'Bangkok|Kanchanaburi': [['Train', 'Train', 'About 3 h, twice a day'], ['Minivan', 'Commute', 'About 2 h 30 min']],
  'Chiang Mai|Pai': [['Minivan', 'Commute', 'About 3 h, a very winding road'], ['Scooter', 'Commute', 'About 3 to 4 h, experienced riders only']],
  'Krabi|Phi Phi': [['Ferry', 'Ferry', 'About 1 h 30 min to 2 h'], ['Speedboat', 'Ferry', 'About 45 min to 1 h']],
  'Phi Phi|Phuket': [['Ferry', 'Ferry', 'About 1 to 2 h'], ['Speedboat', 'Ferry', 'About 1 h']],
  'Krabi|Phuket': [['Minivan or bus', 'Commute', 'About 3 h'], ['Private car', 'Commute', 'About 2 h 30 min']],
  'Koh Lanta|Krabi': [['Minivan with car ferry', 'Commute', 'About 2 to 3 h'], ['Ferry, dry season', 'Ferry', 'About 2 h']],
  'Koh Lanta|Phi Phi': [['Ferry, dry season', 'Ferry', 'About 1 h']],
  'Koh Phangan|Koh Samui': [['Ferry', 'Ferry', 'About 30 to 45 min']],
  'Koh Phangan|Koh Tao': [['Ferry', 'Ferry', 'About 1 h to 1 h 30 min']],
  'Koh Samui|Koh Tao': [['Ferry', 'Ferry', 'About 1 h 30 min to 2 h']],
  'Koh Samui|Krabi': [['Bus and ferry', 'Ferry', 'About 5 to 6 h']],
  'Ha Long Bay|Hanoi': [['Shuttle bus', 'Commute', 'About 2 h 30 min to 3 h']],
  'Hanoi|Sapa': [['Night train to Lao Cai, then van', 'Train', 'About 9 h'], ['Sleeper bus', 'Commute', 'About 6 h']],
  'Hanoi|Ninh Binh': [['Train', 'Train', 'About 2 h 15 min'], ['Limousine van', 'Commute', 'About 2 h']],
  'Hanoi|Hoi An': [['Flight to Da Nang, then car', 'Flight', 'About 1 h 20 min in the air, then 45 min']],
  'Da Nang|Hoi An': [['Car', 'Commute', 'About 45 min']],
  'Kyoto|Tokyo': [['Shinkansen', 'Train', 'About 2 h 15 min']],
  'Kyoto|Osaka': [['Train', 'Train', 'About 30 min']],
  'Osaka|Tokyo': [['Shinkansen', 'Train', 'About 2 h 30 min']],
  'Busan|Seoul': [['KTX train', 'Train', 'About 2 h 45 min']],
  'Kochi|Munnar': [['Private car', 'Commute', 'About 4 h'], ['Bus', 'Commute', 'About 5 h']],
  'Alleppey|Kochi': [['Train', 'Train', 'About 1 h 15 min'], ['Private car', 'Commute', 'About 1 h 30 min']],
  'Alleppey|Munnar': [['Private car', 'Commute', 'About 5 h']],
  'Havelock|Port Blair': [['Ferry', 'Ferry', 'About 1 h 30 min to 2 h 30 min']],
  'Havelock|Neil island': [['Ferry', 'Ferry', 'About 1 h']],
  'Neil island|Port Blair': [['Ferry', 'Ferry', 'About 1 h 30 min to 2 h']],
  'Sidemen|Ubud': [['Private car', 'Commute', 'About 1 h 30 min']],
  'Amed|Sidemen': [['Private car', 'Commute', 'About 1 h 30 min']],
};

type Point = { name: string; lat: number | null; lng: number | null };

export function directionsUrl(from: string, to: string, mode?: 'walking' | 'transit' | 'driving') {
  const query = new URLSearchParams({ api: '1', origin: from, destination: to, ...(mode ? { travelmode: mode } : {}) });
  return `https://www.google.com/maps/dir/?${query}`;
}

/** Ways to get from one part of the country to the next. */
export function movesBetween(from: string, to: string, country = ''): CommuteOption[] {
  const full = (name: string) => (country && country !== name ? `${name}, ${country}` : name);
  const known = legs[[from, to].sort().join('|')];
  const ways: Way[] = known ?? [
    ['Train or bus', 'Train', 'Check times on Google Maps'],
    ['Private car', 'Commute', 'Check the drive on Google Maps'],
    ['Flight', 'Flight', 'Worth a look for long distances'],
  ];
  return ways.map(([mode, kind, about]) => ({
    mode,
    kind,
    title: `${from} to ${to}: ${mode.charAt(0).toLowerCase()}${mode.slice(1)}`,
    sub: about,
    url: directionsUrl(full(from), full(to)),
  }));
}

/** Ways between two pinned places on a day, estimated from the distance. */
export function hopBetween(from: Point, to: Point): CommuteOption[] {
  if (from.lat === null || from.lng === null || to.lat === null || to.lng === null) return [];
  const rad = Math.PI / 180;
  const a =
    Math.sin(((to.lat - from.lat) * rad) / 2) ** 2 +
    Math.cos(from.lat * rad) * Math.cos(to.lat * rad) * Math.sin(((to.lng - from.lng) * rad) / 2) ** 2;
  // Streets are longer than the straight line.
  const km = 2 * 6371 * Math.asin(Math.sqrt(a)) * 1.3;
  const minutes = (speed: number) => Math.max(2, Math.round((km / speed) * 60));
  const say = (n: number) => (n < 60 ? `about ${n} min` : `about ${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`);
  const far = `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
  const origin = `${from.lat},${from.lng}`;
  const end = `${to.lat},${to.lng}`;
  const option = (mode: string, sub: string, travel: 'walking' | 'transit' | 'driving'): CommuteOption => ({
    mode,
    kind: 'Commute',
    title: `${mode} to ${to.name}`.slice(0, 160),
    sub,
    url: directionsUrl(origin, end, travel),
  });
  return [
    ...(km <= 3 ? [option('Walk', `${far}, ${say(minutes(4.5))}`, 'walking')] : []),
    option('Taxi or tuk-tuk', `${far}, ${say(minutes(km < 15 ? 20 : 45))} without traffic`, 'driving'),
    ...(km > 1 ? [option('Public transport', `${far}, check times on Google Maps`, 'transit')] : []),
  ];
}
