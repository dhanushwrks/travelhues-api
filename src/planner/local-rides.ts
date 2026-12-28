/**
 * What a taxi or a tuk tuk costs about, where there are tuk tuks, and where a
 * train is worth a look. Only fares a government, or a taxi company for its own
 * cars, has set, each with the page it was read on. Where there are none we say
 * so and give no number.
 *
 * Read on 2026-12-28. Fares change every year or two: when one does, change it
 * here with its page, and the list in wiki/concepts/trip-planner.md.
 */
type At = { lat: number; lng: number };
type Spot = [lat: number, lng: number, km: number];

/** `flat`: what it costs up to so many km, step by step. `per`: for each km after that, up to a distance. */
type Fare = { flat: [km: number, price: number][]; per: [km: number, price: number][] };
const fare = (km: number, price: number, each: number | [number, number][]): Fare => ({ flat: [[km, price]], per: typeof each === 'number' ? [[Infinity, each]] : each });

/** Between `low` and `high`, with `room` on top for traffic, waiting and a longer way round. */
type Tariff = { low: Fare; high?: Fare; room?: number; /** Whose fares: "from the official fares in Goa". */ from: string; page: string };
type Rides = { taxi?: Tariff; tuk?: Tariff };

export type RideCost = {
  /** "₹65 to ₹80", or '' where nobody sets the fare. */
  cost: string;
  /** Whose fares it is worked out from. */
  costFrom: string;
  /** What to do where there is no number. */
  tip: string;
};

const flatKm = (a: At, b: At) => Math.hypot((b.lng - a.lng) * 111.32 * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180), (b.lat - a.lat) * 110.57);
const near = (at: At, [lat, lng, km]: Spot) => flatKm(at, { lat, lng }) <= km;

// --- India: fares are set by each state, some by each district ---------------

const karnatakaTaxi: Tariff = { low: fare(4, 100, 24), high: fare(4, 130, 32), room: 1.1, from: 'the official fares in Karnataka', page: 'https://www.thenewsminute.com/karnataka/karnataka-cab-fares-to-go-up-as-govt-revises-rates-disallows-surge-pricing' };
/** From the lowest official fare we know to the highest one. */
const elsewhere = 'official fares in other parts of India';
const indianAuto: Tariff = { low: fare(1.5, 30, 11), high: fare(1.8, 50, 25), room: 1, from: elsewhere, page: '' };
const indianTaxi: Tariff = { low: fare(1.5, 40, 17), high: fare(4, 130, 32), room: 1, from: elsewhere, page: '' };

const states = {
  karnataka: { taxi: karnatakaTaxi, tuk: indianAuto },
  bengaluru: { taxi: karnatakaTaxi, tuk: { low: fare(2, 36, 18), from: 'the official fares in Bengaluru', page: 'https://theprint.in/india/minimum-auto-fare-in-bengaluru-hiked-to-rs-36-for-first-2-kms-from-aug-1/2690204' } },
  dakshinaKannada: { taxi: karnatakaTaxi, tuk: { low: fare(1.5, 40, 23), from: 'the official fares in Dakshina Kannada', page: 'https://newskarnataka.com/mangaluru/dakshina-kannada-auto-fares-revised-new-rates-from-november-1/05102026/' } },
  mumbai: {
    taxi: { low: fare(1.5, 33, 21.9), room: 1.3, from: 'the official fares around Mumbai', page: 'https://www.outlookbusiness.com/news/taxi-auto-rickshaw-fares-hiked-in-mumbai-region' },
    tuk: { low: fare(1.5, 27, 18.22), room: 1.3, from: 'the official fares around Mumbai', page: 'https://www.outlookbusiness.com/news/taxi-auto-rickshaw-fares-hiked-in-mumbai-region' },
  },
  pune: { taxi: indianTaxi, tuk: { low: fare(1.5, 30, 20), from: 'the official fares in Pune', page: 'https://www.freepressjournal.in/pune/25-night-surcharge-on-autos-from-midnight-to-5-am-in-pune-3-for-luggage' } },
  delhi: {
    taxi: { low: fare(1.5, 40, 17), high: fare(1.5, 40, 20), room: 1.3, from: 'the official fares in Delhi', page: 'https://theprint.in/india/delhi-government-raises-auto-taxi-fares-rs-11-per-km-for-autos-rs-20-for-ac-taxis-beyond-initial-charges/1309382' },
    tuk: { low: fare(1.5, 30, 11), room: 1.3, from: 'the official fares in Delhi', page: 'https://theprint.in/india/delhi-government-raises-auto-taxi-fares-rs-11-per-km-for-autos-rs-20-for-ac-taxis-beyond-initial-charges/1309382' },
  },
  // `high` is what the state may switch to from 1 January 2027.
  kerala: {
    taxi: { low: fare(5, 200, 18), high: fare(5, 300, 26), room: 1, from: 'the official fares in Kerala', page: 'https://www.onmanorama.com/news/kerala/2026/12/24/auto-rickshaw-taxi-fare-hike-keralam.html' },
    tuk: { low: fare(1.5, 30, 15), high: fare(1.5, 40, 20), room: 1, from: 'the official fares in Kerala', page: 'https://www.onmanorama.com/news/kerala/2026/12/24/auto-rickshaw-taxi-fare-hike-keralam.html' },
  },
  tamilNadu: { taxi: indianTaxi, tuk: { low: fare(1.8, 50, 25), from: 'the official fares in Tamil Nadu', page: 'https://www.livechennai.com/detailnews.asp?newsid=84323' } },
  telangana: { taxi: indianTaxi, tuk: { low: fare(1.6, 30, 14), room: 1.3, from: 'the official fares in Telangana', page: 'https://www.uniindia.com/south-india/transport-telangana-auto-fares/200699' } },
  goa: { taxi: { low: { flat: [[3, 300], [8, 430]], per: [[Infinity, 26]] }, high: { flat: [[3, 400], [8, 560]], per: [[Infinity, 32]] }, room: 1, from: 'the official fares in Goa', page: 'https://daijiworld.com/news/newsDisplay?newsID=1326782' } },
  // No official fare found: the driver says it.
  andaman: {},
  other: { taxi: indianTaxi, tuk: indianAuto },
} satisfies Record<string, Rides>;
type State = keyof typeof states;

/** Towns to tell a state by: the nearest one counts. Border towns are here so that the state next to them does not win. */
const towns: [State, number, number][] = [
  ['dakshinaKannada', 12.87, 74.84], ['dakshinaKannada', 13.07, 74.99], ['dakshinaKannada', 12.76, 75.2], ['dakshinaKannada', 12.98, 75.33], ['dakshinaKannada', 12.66, 75.6], ['dakshinaKannada', 12.56, 75.39],
  ['karnataka', 13.34, 74.75], ['karnataka', 13.63, 74.69], ['karnataka', 14.54, 74.32], ['karnataka', 14.81, 74.13], ['karnataka', 13.32, 75.77], ['karnataka', 12.42, 75.74], ['karnataka', 13.01, 76.1], ['karnataka', 12.3, 76.64], ['karnataka', 11.92, 76.94], ['karnataka', 13.93, 75.57], ['karnataka', 14.23, 74.81],
  ['karnataka', 15.36, 75.12], ['karnataka', 15.85, 74.5], ['karnataka', 15.33, 76.46], ['karnataka', 15.14, 76.92], ['karnataka', 16.83, 75.71], ['karnataka', 17.33, 76.83], ['karnataka', 17.91, 77.52], ['karnataka', 16.21, 77.36], ['karnataka', 14.46, 75.92], ['karnataka', 13.34, 77.1], ['karnataka', 13.14, 78.13], ['karnataka', 13.43, 77.73],
  ['bengaluru', 12.97, 77.59], ['bengaluru', 13.1, 77.6], ['bengaluru', 12.85, 77.66], ['bengaluru', 13.2, 77.7],
  ['mumbai', 19.08, 72.88], ['mumbai', 18.94, 72.83], ['mumbai', 19.22, 72.98], ['mumbai', 19.03, 73.03], ['mumbai', 19.39, 72.83], ['mumbai', 18.99, 73.12], ['mumbai', 19.24, 73.13],
  ['pune', 18.52, 73.86], ['pune', 18.63, 73.8], ['other', 18.75, 73.41], ['other', 17.92, 73.66], ['other', 18.64, 72.87], ['other', 16.7, 74.24], ['other', 16.05, 73.47], ['other', 15.9, 73.82], ['other', 20, 73.79], ['other', 17.66, 75.91],
  ['delhi', 28.63, 77.22], ['delhi', 28.55, 77.2], ['delhi', 28.7, 77.12], ['delhi', 28.6, 77.05], ['other', 28.46, 77.03], ['other', 28.54, 77.39], ['other', 28.67, 77.45], ['other', 28.41, 77.31],
  ['kerala', 12.5, 74.99], ['kerala', 12.68, 74.91], ['kerala', 11.87, 75.37], ['kerala', 11.25, 75.78], ['kerala', 11.61, 76.08], ['kerala', 11.8, 76], ['kerala', 11.07, 76.07], ['kerala', 10.79, 76.65], ['kerala', 10.53, 76.21], ['kerala', 9.97, 76.28], ['kerala', 10.09, 77.06], ['kerala', 9.6, 77.16], ['kerala', 9.49, 76.33], ['kerala', 9.62, 76.43], ['kerala', 9.59, 76.52], ['kerala', 8.89, 76.6], ['kerala', 8.73, 76.72], ['kerala', 8.52, 76.94], ['kerala', 8.4, 76.98], ['kerala', 9, 77],
  ['tamilNadu', 13.08, 80.27], ['tamilNadu', 12.62, 80.19], ['tamilNadu', 12.84, 79.7], ['tamilNadu', 12.92, 79.13], ['tamilNadu', 12.74, 77.83], ['tamilNadu', 12.23, 79.07], ['tamilNadu', 11.66, 78.15], ['tamilNadu', 11.02, 76.96], ['tamilNadu', 11.41, 76.7], ['tamilNadu', 11.34, 77.72], ['tamilNadu', 10.24, 77.49], ['tamilNadu', 10.33, 76.95], ['tamilNadu', 10.79, 78.7], ['tamilNadu', 10.79, 79.14], ['tamilNadu', 9.93, 78.12], ['tamilNadu', 10.01, 77.48], ['tamilNadu', 9.29, 79.31], ['tamilNadu', 8.76, 78.13], ['tamilNadu', 8.71, 77.76], ['tamilNadu', 8.96, 77.32], ['tamilNadu', 8.08, 77.54], ['tamilNadu', 11.75, 79.76], ['other', 11.93, 79.83],
  ['telangana', 17.39, 78.49], ['telangana', 17.45, 78.38], ['telangana', 17.97, 79.59], ['telangana', 18.67, 78.09], ['telangana', 17.25, 80.15], ['telangana', 16.74, 77.99], ['other', 16.51, 80.63], ['other', 15.83, 78.04], ['other', 14.68, 77.6], ['other', 13.63, 79.42], ['other', 13.22, 79.1], ['other', 14.45, 79.99],
  ['goa', 15.5, 73.83], ['goa', 15.6, 73.75], ['goa', 15.27, 73.96], ['goa', 15.01, 74.02], ['goa', 15.69, 73.7], ['goa', 15.4, 74.01], ['goa', 15.34, 74.2],
  ['andaman', 11.67, 92.74], ['andaman', 12.03, 92.99], ['andaman', 11.83, 93.03], ['andaman', 12.9, 92.9],
];
function townNear(at: At): State | '' {
  let best: State | '' = '';
  let least = 90;
  for (const [state, lat, lng] of towns) {
    const km = flatKm(at, { lat, lng });
    if (km < least) [best, least] = [state, km];
  }
  return best;
}

/** Hill towns where autos do not run, and the old part of Mumbai where they are not let in. */
const noAutos: Spot[] = [[34.16, 77.58, 40], [31.1, 77.17, 10], [27.04, 88.26, 10], [27.33, 88.61, 15], [18.95, 72.82, 9]];

// --- Abroad ------------------------------------------------------------------

const tokyo = fare(1, 500, 100 / 0.232);
const kyoto = fare(0.9, 500, 100 / 0.255);
const osaka = fare(1.2, 600, 100 / 0.231);
const beijing = fare(3, 13, 2.3);
const shanghai = fare(3, 14, 2.7);
const bangkokSteps: [number, number][] = [[10, 6.5], [20, 7], [40, 8], [60, 8.5], [80, 9], [Infinity, 10.5]];

/** The first one whose spot they are in counts; one without a spot is for the whole country. */
const abroad: Record<string, (Rides & { at?: Spot })[]> = {
  Thailand: [{ at: [13.75, 100.53, 45], taxi: { low: fare(1, 35, bangkokSteps), high: fare(1, 40, bangkokSteps), room: 1.4, from: 'the official meter fares in Bangkok', page: 'https://thailand.go.th/issue-focus-detail/001_08_001' } }],
  'Sri Lanka': [{ tuk: { low: fare(1, 110, 90), room: 1.4, from: 'the official fares around Colombo', page: 'https://www.ft.lk/financial-services/Bus-and-three-wheeler-fares-up/42-789997' } }],
  Malaysia: [{ taxi: { low: fare(1, 3, 1.25), room: 1.5, from: 'the official meter fares in Malaysia', page: 'https://www.thestar.com.my/news/nation/2015/03/19/taxis-express-bus-fares-to-go-up' } }],
  Indonesia: [{ at: [-6.2, 106.83, 35], taxi: { low: fare(0.5, 9000, [[10, 6000], [30, 5200], [Infinity, 5000]]), room: 1.4, from: "Bluebird's own fares in Jakarta", page: 'https://www.fortuneidn.com/news/tarif-taksi-bluebird-reguler-dan-listrik-naik-di-2024-segini-jadinya-00-my5jv-jv50tg' } }],
  Vietnam: [{ taxi: { low: fare(0.5, 11000, [[30, 14500], [Infinity, 11600]]), high: fare(0.5, 12000, 17600), room: 1.1, from: 'the fares of the big taxi companies', page: 'https://www.vietnamtourism.com/en/taxis-in-vietnam-mai-linh-vinasun-xanh-sm-and-how-to-spot-a-fake-taxi' } }],
  Japan: [
    { at: [35.68, 139.75, 25], taxi: { low: tokyo, room: 1.25, from: 'the official fares in Tokyo', page: 'https://go.goinc.jp/en/search/tokyo' } },
    { at: [35.01, 135.76, 15], taxi: { low: kyoto, room: 1.25, from: 'the official fares in Kyoto', page: 'https://wwwtb.mlit.go.jp/kinki/content/000342413.pdf' } },
    { at: [34.68, 135.5, 20], taxi: { low: osaka, room: 1.25, from: 'the official fares in Osaka', page: 'https://wwwtb.mlit.go.jp/kinki/content/000353887.pdf' } },
    { taxi: { low: kyoto, high: osaka, room: 1.25, from: 'the official fares in Kyoto and Osaka', page: '' } },
  ],
  Korea: [
    { at: [37.55, 126.98, 25], taxi: { low: fare(1.6, 4800, 100 / 0.131), room: 1.3, from: 'the official fares in Seoul', page: 'https://news.seoul.go.kr/traffic/archives/1659' } },
    { taxi: { low: fare(2, 4300, 100 / 0.15), high: fare(2, 4800, 100 / 0.13), room: 1.2, from: 'the official fares in Korea', page: 'https://english.visitkorea.or.kr/svc/contents/contentsView.do?vcontsId=140661' } },
  ],
  'Hong Kong': [{ taxi: { low: { flat: [[2, 25.5]], per: [[8, 9.5], [Infinity, 7]] }, high: { flat: [[2, 29]], per: [[9, 10.5], [Infinity, 7]] }, room: 1.15, from: 'the official fares in Hong Kong', page: 'https://www.td.gov.hk/filemanager/en/content_276/TaxiFareTable20260510.pdf' } }],
  Macao: [{ taxi: { low: fare(1.6, 21, 2 / 0.22), from: 'the official fares in Macao', page: 'https://www.dsat.gov.mo/hzmb/bus_mac_city.aspx?lang=en' } }],
  China: [
    { at: [31.23, 121.47, 45], taxi: { low: shanghai, high: fare(3, 16, 2.7), from: 'the official fares in Shanghai', page: 'https://english.shanghai.gov.cn/en-Transportation/20250919/5dd5b4725b7344cab776d3ddcbce224d.html' } },
    { at: [39.9, 116.4, 45], taxi: { low: beijing, room: 1.3, from: 'the official fares in Beijing', page: 'https://english.beijing.gov.cn/livinginbeijing/Transportationlive/202005/t20200513_1895911.html' } },
    { taxi: { low: beijing, high: shanghai, from: 'the official fares in Beijing and Shanghai', page: '' } },
  ],
  Philippines: [{ taxi: { low: fare(0.5, 50, 13.5), room: 1.5, from: 'the official meter fares in the Philippines', page: 'https://www.sunstar.com.ph/manila/ltfrb-announces-puv-fare-hikes-for-land-transport' } }],
  Nepal: [{ at: [27.7, 85.33, 20], taxi: { low: fare(0.2, 58, 60), room: 1.4, from: 'the official meter fares in Kathmandu', page: 'https://english.ratopati.com/story/58471' } }],
  Fiji: [{ taxi: { low: fare(0.1, 2, 1), room: 1.3, from: 'the official meter fares in Fiji', page: 'https://fijisun.com.fj/living/transport/interim-taxi-fare-increase-to-end-on-september-30' } }],
};
const withTuks = new Set(['Thailand', 'Sri Lanka']);

/** An app that shows the price first, from local-apps.ts. */
const rideApp: Record<string, string> = { Thailand: 'Grab', Indonesia: 'Grab', Vietnam: 'Grab', Malaysia: 'Grab', Philippines: 'Grab', Kazakhstan: 'Yandex Go', Armenia: 'Yandex Go', Georgia: 'Bolt', Azerbaijan: 'Bolt', 'Sri Lanka': 'PickMe', Mauritius: 'Yugo' };

/** Money: how it is written, and rupees for one, from open.er-api.com on 2026-12-28. Close enough for an estimate. */
const money: Record<string, [sign: string, rupees: number]> = {
  Thailand: ['฿', 2.731], 'Sri Lanka': ['Rs ', 0.2785], Japan: ['¥', 0.5735], Korea: ['₩', 0.0697], 'Hong Kong': ['HK$', 11.85], Macao: ['MOP ', 11.5], China: ['¥', 13.91], Malaysia: ['RM ', 22.33], Vietnam: ['₫', 0.00358], Indonesia: ['Rp ', 0.00504], Philippines: ['₱', 1.45], Nepal: ['Rs ', 0.625], Fiji: ['FJ$', 40.14],
};

const step = (n: number) => (n < 20 ? 1 : n < 200 ? 5 : n < 1000 ? 10 : n < 10_000 ? 50 : 1000);
const round = (n: number, up: boolean) => Math[up ? 'ceil' : 'round'](n / step(n)) * step(n);
function range(sign: string, low: number, high: number) {
  const [a, b] = [round(low, false), round(high, true)].map((n) => `${sign}${n.toLocaleString('en-US')}`);
  return a === b ? a : `${a} to ${b}`;
}

function priceOf({ flat, per }: Fare, km: number) {
  const step = flat.find(([upTo]) => km <= upTo);
  if (step) return step[1];
  let [at, total] = flat.at(-1)!;
  for (const [upTo, each] of per) {
    if (km <= at) break;
    total += (Math.min(km, upTo) - at) * each;
    at = Math.min(km, upTo);
  }
  return total;
}

function costOf(tariff: Tariff, km: number, sign: string, rupees: number) {
  const low = priceOf(tariff.low, km);
  const high = priceOf(tariff.high ?? tariff.low, km) * (tariff.room ?? 1.2);
  const local = range(sign, low, high);
  return rupees === 1 ? local : `${local}, around ${range('₹', low * rupees, high * rupees)}`;
}

/** The country as this file knows it. A trip in India can carry the name of a state or a town instead. */
const landOf = (country: string, at: At) => (['India', 'Kerala', 'Andaman'].includes(country) || (country !== 'Sri Lanka' && townNear(at)) ? 'India' : country === 'Bali' ? 'Indonesia' : country);

/** What we know about rides from one point to another. A tuk tuk is for the way around town. */
export function ridesFor(from: At, to: At, km: number, country: string): { taxi: RideCost; tuk: RideCost | null } {
  const land = landOf(country, from);
  const india = land === 'India';
  const rides: Rides = india ? states[townNear(from) || 'other'] : (abroad[land]?.find((row) => !row.at || (near(from, row.at) && near(to, row.at))) ?? {});
  const [sign, rupees] = india ? ['₹', 1] : (money[land] ?? ['', 0]);
  const app = rideApp[land];
  const say = (tariff: Tariff | undefined, tip: string): RideCost => (tariff ? { cost: costOf(tariff, km, sign, rupees), costFrom: tariff.from, tip: '' } : { cost: '', costFrom: '', tip });
  const tuks = km <= 15 && (india ? !noAutos.some((spot) => near(from, spot) || near(to, spot)) : withTuks.has(land));
  return {
    taxi: say(rides.taxi, app ? `See the price in ${app} first` : 'Ask the price before you get in'),
    tuk: tuks ? say(rides.tuk, 'Agree on the price before you get in') : null,
  };
}

// --- Trains ------------------------------------------------------------------

/** Cities with a metro or city trains, about as far as the lines go. */
const metros: Spot[] = [
  // India
  [28.61, 77.21, 35], [19.08, 72.92, 35], [12.97, 77.59, 20], [13.05, 80.24, 25], [17.41, 78.47, 18], [22.57, 88.36, 25], [18.53, 73.85, 12], [9.99, 76.31, 12], [23.05, 72.58, 14], [26.9, 75.79, 8], [26.85, 80.95, 12], [21.14, 79.08, 10], [27.18, 78.01, 6],
  // Southeast Asia
  [13.75, 100.53, 25], [3.1, 101.67, 25], [-6.2, 106.83, 25], [21.02, 105.81, 9], [10.8, 106.74, 11], [14.58, 121.01, 15],
  // Japan and Korea
  [35.68, 139.72, 45], [34.68, 135.5, 25], [35.01, 135.76, 12], [34.69, 135.2, 12], [34.68, 135.82, 8], [35.17, 136.9, 15], [43.06, 141.35, 12], [33.59, 130.4, 12], [34.39, 132.45, 10], [37.52, 126.95, 35], [35.16, 129.05, 18], [35.87, 128.6, 12],
  // China, Hong Kong and Macao
  [22.36, 114.14, 22], [22.15, 113.56, 4], [39.92, 116.4, 28], [31.22, 121.46, 30], [34.27, 108.95, 18], [23.12, 113.3, 28], [30.65, 104.07, 25], [30.26, 120.17, 20], [22.56, 114.04, 22], [29.56, 106.53, 18],
  // The Caucasus, Kazakhstan and Mauritius
  [43.24, 76.92, 8], [41.72, 44.78, 9], [40.18, 44.51, 7], [40.4, 49.88, 11], [-20.24, 57.49, 10],
];

const railways = new Set(['India', 'Thailand', 'Malaysia', 'Indonesia', 'Vietnam', 'Japan', 'Korea', 'China', 'Sri Lanka', 'Kazakhstan', 'Georgia', 'Armenia', 'Azerbaijan']);
/** Parts of those countries that no railway reaches. */
const noRails: Spot[] = [
  // India: Ladakh and Kashmir's far side, Kullu and Manali, Munnar and Idukki, Sikkim, Wayanad and Coorg
  [34.2, 77.6, 160], [32.1, 77.2, 60], [9.95, 77.05, 40], [27.4, 88.6, 35], [11.7, 76.05, 35], [12.42, 75.74, 30],
  // Thailand: Phuket, Phang Nga and Krabi, Pai and Mae Hong Son, Chiang Rai
  [8, 98.6, 75], [19.3, 98.2, 55], [19.95, 99.85, 70],
  // Vietnam: Ha Giang, the Mekong delta. Malaysia: Cameron Highlands
  [22.9, 105.1, 90], [10, 105.7, 90], [4.47, 101.38, 25],
];
const offRails = (at: At, country: string) =>
  noRails.some((spot) => near(at, spot)) ||
  // Borneo, Indonesia outside Java, Okinawa and Jeju.
  (country === 'Malaysia' && at.lng > 105) ||
  (country === 'Indonesia' && !(at.lat < -5.8 && at.lat > -8.8 && at.lng > 105 && at.lng < 114.5)) ||
  (country === 'Japan' && at.lat < 29) ||
  (country === 'Korea' && at.lat < 34);

/** "Metro or train" inside a city that has one, "Train" for a day out of town, '' where there is none to take. */
export function railBetween(from: At, to: At, km: number, country: string): '' | 'Train' | 'Metro or train' {
  if (km >= 2 && metros.some((spot) => near(from, spot) && near(to, spot))) return 'Metro or train';
  const land = landOf(country, from);
  return km >= 25 && railways.has(land) && !offRails(from, land) && !offRails(to, land) ? 'Train' : '';
}

/** Every fare we hold, for the test that checks them. */
export const allTariffs = [...Object.values(states as Record<string, Rides>), ...Object.values(abroad).flat()].flatMap((row) => [row.taxi, row.tuk]).filter((row): row is Tariff => !!row);
