import type { ItemKind, TemplateDay, TripTemplate } from './planner.types.js';

/**
 * Built-in planner data: destination presets, TravelHues starter trips,
 * sample places and sample partner offers. Partner names are placeholders
 * ("Stay partner A") until real affiliate accounts are wired; the app labels
 * them as sample partner offers.
 *
 * Cover keys match the stock illustrations bundled in the app
 * (assets/stock/<key>.svg).
 */

export type DestinationStop = { place: string; nights: number; stay: string; nightly: number };
export type Destination = {
  name: string;
  cover: string;
  airports: [string, string];
  stops: DestinationStop[];
};

const stop = (place: string, nights: number, stay: string, nightly: number): DestinationStop => ({ place, nights, stay, nightly });

export const destinations: Destination[] = [
  {
    name: 'Vietnam',
    cover: 'halong',
    airports: ['HAN', 'DAD'],
    stops: [stop('Hanoi', 2, 'Old quarter boutique hotel', 2850), stop('Ha Long Bay', 1, 'Bay cruise, cabin for two', 7400), stop('Hoi An', 3, 'Riverside homestay', 2200)],
  },
  {
    name: 'Japan',
    cover: 'japan',
    airports: ['NRT', 'KIX'],
    stops: [stop('Tokyo', 3, 'Shinjuku hotel', 7800), stop('Kyoto', 3, 'Machiya guesthouse', 8900), stop('Osaka', 1, 'Namba hotel', 6200)],
  },
  {
    name: 'Bali',
    cover: 'bali',
    airports: ['DPS', 'DPS'],
    stops: [stop('Ubud', 3, 'Jungle villa', 4200), stop('Sidemen', 2, 'Rice field cottage', 3100), stop('Amed', 2, 'Beach bungalow', 2600)],
  },
  {
    name: 'Thailand',
    cover: 'bangkok',
    airports: ['BKK', 'KBV'],
    stops: [stop('Bangkok', 2, 'Riverside hotel', 4900), stop('Krabi', 3, 'Ao Nang beach stay', 5200), stop('Phi Phi', 2, 'Phi Phi bungalow', 5600)],
  },
  {
    name: 'Andaman',
    cover: 'lagoon',
    airports: ['IXZ', 'IXZ'],
    stops: [stop('Port Blair', 1, 'Harbour view hotel', 3400), stop('Havelock', 3, 'Beach hut resort', 5200), stop('Neil island', 2, 'Garden cottage', 2900)],
  },
  {
    name: 'Kerala',
    cover: 'tea',
    airports: ['COK', 'COK'],
    stops: [stop('Kochi', 2, 'Fort Kochi heritage stay', 3600), stop('Munnar', 2, 'Tea estate bungalow', 4100), stop('Alleppey', 1, 'Houseboat for two', 8200)],
  },
  {
    name: 'Korea',
    cover: 'korea',
    airports: ['ICN', 'ICN'],
    stops: [stop('Seoul', 3, 'Hotel near Myeongdong', 5800), stop('Busan', 2, 'Hotel near Haeundae', 5800), stop('Seoul', 1, 'Hotel near Seoul Station', 5800)],
  },
];

export function destinationFor(name: string): Destination {
  const found = destinations.find((item) => item.name.toLowerCase() === name.trim().toLowerCase());
  if (found) return found;
  const place = name.trim() || 'First stop';
  return {
    name: place,
    cover: 'dunes',
    airports: ['the nearest airport', 'the nearest airport'],
    stops: [stop(place, 3, 'Central hotel', 3500), stop(`${place} countryside`, 2, 'Guesthouse', 2400)],
  };
}

/** Sample places per stop: [name, sub, kind]. Real search goes through /maps. */
const spots: Record<string, [string, string, ItemKind][]> = {
  Krabi: [['Tiger Cave Temple', 'Temple, 1,260 steps · ★ 4.7', 'Sight'], ['Ao Nang night market', 'Street food · ★ 4.5', 'Food'], ['Emerald Pool and hot springs', 'Nature · ★ 4.6', 'Sight'], ['Railay viewpoint', 'Short climb · ★ 4.8', 'Sight']],
  Bangkok: [['Wat Pho and the reclining Buddha', 'Temple · ★ 4.8', 'Sight'], ['Chinatown street food', 'Food street · ★ 4.7', 'Food'], ['Chao Phraya river boat', 'Boat · ★ 4.6', 'Sight'], ['Rooftop at sunset', 'Bar · ★ 4.5', 'Food']],
  'Phi Phi': [['Phi Phi viewpoint', 'Hike, 30 min · ★ 4.7', 'Sight'], ['Loh Dalum beach', 'Beach · ★ 4.6', 'Sight'], ['Seafood on the pier', 'Food · ★ 4.4', 'Food'], ['Long Beach snorkel', 'Beach · ★ 4.6', 'Sight']],
  Seoul: [['Gyeongbokgung palace', 'Palace · ★ 4.7', 'Sight'], ['Gwangjang Market', 'Street food · ★ 4.6', 'Food'], ['Bukchon Hanok Village', 'Old lanes · ★ 4.5', 'Sight'], ['Ikseon-dong tea house', 'Tea · ★ 4.6', 'Food']],
  Gyeongju: [['Daereungwon tombs', 'History · ★ 4.6', 'Sight'], ['Bomun Lake blossoms', 'Walk · ★ 4.7', 'Sight'], ['Hwangnidan-gil cafés', 'Cafés · ★ 4.5', 'Food'], ['Donggung Palace at night', 'Palace · ★ 4.7', 'Sight']],
  Busan: [['Gamcheon Culture Village', 'Hillside lanes · ★ 4.5', 'Sight'], ['Jagalchi Fish Market', 'Seafood · ★ 4.5', 'Food'], ['Gwangalli beach at night', 'Beach · ★ 4.7', 'Sight'], ['Haeundae Blueline Park', 'Coast · ★ 4.6', 'Sight']],
  Hanoi: [['Hoan Kiem lake at dawn', 'Walk · ★ 4.7', 'Sight'], ['Old quarter food walk', 'Street food · ★ 4.8', 'Food'], ['Temple of Literature', 'History · ★ 4.6', 'Sight'], ['Egg coffee café', 'Coffee · ★ 4.6', 'Food']],
  'Ha Long Bay': [['Sung Sot cave', 'Cave · ★ 4.6', 'Sight'], ['Kayak at Luon cave', 'Kayak · ★ 4.7', 'Sight'], ['Ti Top island view', 'Climb · ★ 4.5', 'Sight'], ['Sunset on the deck', 'Cruise · ★ 4.8', 'Food']],
  'Hoi An': [['Ancient town lantern walk', 'Walk · ★ 4.8', 'Sight'], ['Banh mi at the market', 'Street food · ★ 4.7', 'Food'], ['An Bang beach', 'Beach · ★ 4.5', 'Sight'], ['Basket boat in the coconut forest', 'Boat · ★ 4.6', 'Sight']],
};

const activities: Record<string, string> = {
  Seoul: 'Han river evening cruise',
  Gyeongju: 'Bulguksa and Seokguram half day',
  Busan: 'Haeundae yacht at sunset',
  Krabi: 'Hong islands by speedboat',
  Bangkok: 'Floating market morning trip',
  'Phi Phi': 'Bamboo island snorkel trip',
  Hanoi: 'Ninh Binh day trip',
  'Ha Long Bay': 'Lan Ha Bay kayak day',
  'Hoi An': 'My Son ruins at sunrise',
};

export function spotsFor(place: string): { name: string; sub: string; kind: ItemKind }[] {
  const list = spots[place] ?? [
    [`${place} old town walk`, 'Walk · ★ 4.6', 'Sight'],
    [`Local food street in ${place}`, 'Street food · ★ 4.7', 'Food'],
    [`${place} viewpoint at sunset`, 'Viewpoint · ★ 4.8', 'Sight'],
    [`${place} morning market`, 'Market · ★ 4.5', 'Food'],
  ];
  return list.map(([name, sub, kind]) => ({ name, sub, kind }));
}

export function activityFor(place: string) {
  return activities[place] ?? `${place} guided day tour`;
}

export type PartnerOffer = {
  id: string;
  kind: ItemKind;
  tab: 'Stays' | 'Activities' | 'Food' | 'Commute';
  title: string;
  sub: string;
  partner: string;
  saving: string;
  pricePaise: number;
};

/** Sample offers for the add sheet and the "near your stay" picks. */
export function offersFor(place: string, stay: string, travellers: number): PartnerOffer[] {
  const n = Math.max(1, travellers);
  const stayShort = stay.split(',')[0] || 'your stay';
  const key = place.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const offer = (
    id: string,
    tab: PartnerOffer['tab'],
    kind: ItemKind,
    title: string,
    partner: string,
    sub: string,
    saving: string,
    rupees: number,
  ): PartnerOffer => ({ id: `${key}-${id}`, tab, kind, title, partner, sub, saving, pricePaise: rupees * 100 });
  return [
    offer('stay-a', 'Stays', 'Stay', `Boutique hotel in ${place}`, 'Stay partner A', '₹3,400 a night', '18% below usual', 3400),
    offer('stay-b', 'Stays', 'Stay', 'Homestay with breakfast', 'Stay partner B', '₹2,100 a night · free cancellation', 'Free cancellation', 2100),
    offer('stay-c', 'Stays', 'Stay', `View room, ${place}`, 'Stay partner C', '₹5,800 a night', 'Member price', 5800),
    offer('act-a', 'Activities', 'Activity', activityFor(place), 'Activity partner A', `Pick-up from ${stayShort}`, '12% less than at the counter', 2450 * n),
    offer('act-b', 'Activities', 'Activity', 'Half-day kayak or cycle', 'Activity partner B', 'Small group', 'Small group', 1800 * n),
    offer('act-c', 'Activities', 'Activity', 'Cooking class with a market visit', 'Activity partner A', '3 hours', 'Dinner included', 2600 * n),
    offer('food-a', 'Food', 'Food', `${place} street food tasting`, 'Food tour partner B', '3 hours', 'Member price', 1600 * n),
    offer('food-b', 'Food', 'Food', 'Dinner at a local favourite', 'Table booking', 'Free to book', 'Free', 0),
    offer('food-c', 'Food', 'Food', 'Breakfast café near your stay', '', `6 min walk from ${stayShort}`, 'Pay there', 0),
    offer('go-a', 'Commute', 'Commute', 'Airport transfer to your stay', 'Transfer partner A', 'Fixed price', 'Fixed price, no haggling', 1200),
    offer('go-b', 'Commute', 'Commute', 'Driver for the day', 'Transfer partner A', `From ${stayShort}`, 'Fixed price', 2200),
    offer('go-c', 'Commute', 'Commute', 'Scooter for the day', 'Rental partner B', '₹350 a day', 'Helmet included', 350),
  ];
}

/** Three partner quotes for one bookable item. */
export function quotesFor(kind: ItemKind, pricePaise: number) {
  const label =
    ({ Train: 'Rail', Flight: 'Flight', Stay: 'Stay', Activity: 'Activity', Ferry: 'Ferry', Commute: 'Transfer', Food: 'Food tour' } as Record<string, string>)[kind] ??
    'Travel';
  const rows: [string, number, string][] =
    kind === 'Stay'
      ? [['A', 0, 'Member price, free cancellation'], ['B', -0.06, 'Lowest price, pay now'], ['C', 0.05, 'Breakfast included']]
      : [['A', 0, 'Free cancellation until 48 h before'], ['B', -0.04, 'Pay now, no changes'], ['C', 0.03, 'Includes breakfast or seat choice']];
  return rows.map(([letter, delta, note]) => ({
    partner: `${label} partner ${letter}`,
    note,
    price: Math.round((pricePaise * (1 + delta)) / 1000) * 10,
  }));
}

function days(rows: [string, string][]): TemplateDay[] {
  return rows.map(([title, sub]) => ({ title, sub, place: '', stay: '', items: [] }));
}

const epoch = '2026-12-01T00:00:00.000Z';

function system(
  id: string,
  title: string,
  country: string,
  places: string[],
  cover: string,
  mood: TripTemplate['mood'],
  saves: number,
  dayPlan: TemplateDay[],
): TripTemplate {
  return {
    id,
    creatorId: null,
    slug: id,
    title,
    country,
    places,
    cover,
    mood,
    who: '',
    styles: [],
    pricePaise: 0,
    freeDays: dayPlan.length,
    stops: [],
    dayPlan,
    reels: [],
    addOns: [],
    status: 'live',
    views: 0,
    buyers: 0,
    rating: null,
    saves,
    createdAt: epoch,
    updatedAt: epoch,
  };
}

/** Free starter trips made by the TravelHues team. Ids are stable uuids. */
export const systemTemplates: TripTemplate[] = [
  system('7b1c1b1e-0001-4c0a-9a00-000000000001', 'Bangkok, Krabi and the Phi Phi islands', 'Thailand', ['Bangkok', 'Krabi', 'Phi Phi'], 'bangkok', 'Beaches', 2100, days([
    ['Land in Bangkok', 'River boat and dinner at a night market'],
    ['Old city temples', 'Grand Palace early, then Wat Arun'],
    ['Fly to Krabi', 'Ao Nang beach and sunset'],
    ['4-island boat trip', 'Longtail from Ao Nang pier'],
    ['Railay and the lagoon', 'Phra Nang beach, viewpoint trail'],
    ['Ferry to Phi Phi', 'Viewpoint hike at sunset'],
    ['Maya Bay by boat', 'Snorkel stops, back by 3'],
    ['Fly home', 'Ferry to Krabi, then the airport'],
  ])),
  system('7b1c1b1e-0002-4c0a-9a00-000000000002', 'Hanoi food streets and Ha Long Bay', 'Vietnam', ['Hanoi', 'Ha Long', 'Ninh Binh'], 'halong', 'Food', 1400, days([
    ['Land in Hanoi', 'Old quarter walk and bun cha'],
    ['Hanoi food streets', 'Egg coffee, pho and the night market'],
    ['Ha Long Bay cruise', 'Board by noon, kayak at sunset'],
    ['Back via Ninh Binh', 'Boat through the caves'],
    ['Free day in Hanoi', 'Temple of Literature and the lake'],
    ['Fly home', 'Morning checkout'],
  ])),
  system('7b1c1b1e-0003-4c0a-9a00-000000000003', 'Jaisalmer dunes long weekend', 'Rajasthan', ['Jaisalmer', 'Sam dunes'], 'dunes', 'Culture', 960, days([
    ['Arrive in Jaisalmer', 'The fort at golden hour'],
    ['Sam dunes', 'Camel ride and a desert camp night'],
    ['Havelis and home', 'Patwon ki haveli, then the station'],
  ])),
  system('7b1c1b1e-0004-4c0a-9a00-000000000004', 'Munnar tea hills and Kochi', 'Kerala', ['Kochi', 'Munnar'], 'tea', 'Mountains', 1800, days([
    ['Land in Kochi', 'Fort Kochi walk and the nets at sunset'],
    ['Drive to Munnar', 'Waterfalls on the way up'],
    ['Tea estates', 'Factory visit and a ridge walk'],
    ['Eravikulam park', 'Early entry, then spice gardens'],
    ['Back to Kochi and home', 'Afternoon flight'],
  ])),
];

export const stockCovers = ['krabi', 'bangkok', 'bali', 'japan', 'halong', 'lagoon', 'georgia', 'dunes', 'tea', 'korea'];
