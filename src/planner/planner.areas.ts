import { overWhat } from './by-sea.js';
import { ourName } from './country-names.js';
import { railBetween, ridesFor } from './local-rides.js';
import type { ItemKind } from './planner.types.js';

/**
 * Parts of a country a traveler can pick, grouped by region, with the nights
 * people usually need, the airport that serves them and where the map opens. Also the usual ways to
 * travel between them. Times are typical, not a timetable: the app says "about"
 * and links to Google Maps for the live answer.
 */
export type Area = { name: string; region: string; sub: string; nights: number; airport: string; lat: number; lng: number };

const area = (region: string, name: string, sub: string, nights: number, airport: string, lat: number, lng: number): Area => ({ name, region, sub, nights, airport, lat, lng });

const bali: Area[] = [
  area('Inland', 'Ubud', 'Jungle, temples, yoga', 3, 'DPS', -8.5069, 115.2625),
  area('Inland', 'Sidemen', 'Rice fields, quiet', 2, 'DPS', -8.466, 115.444),
  area('South coast', 'Canggu', 'Surf and cafés', 3, 'DPS', -8.6478, 115.1385),
  area('South coast', 'Seminyak', 'Beach clubs, dining', 2, 'DPS', -8.6913, 115.1682),
  area('South coast', 'Uluwatu', 'Cliffs and surf', 2, 'DPS', -8.8291, 115.0849),
  area('East and islands', 'Amed', 'Snorkelling, volcano views', 2, 'DPS', -8.336, 115.65),
  area('East and islands', 'Nusa Penida', 'Cliff viewpoints, manta rays', 2, 'DPS', -8.7278, 115.5444),
];

export const areas: Record<string, Area[]> = {
  Thailand: [
    area('Bangkok and around', 'Bangkok', 'Temples, food, markets', 2, 'BKK', 13.7563, 100.5018),
    area('Bangkok and around', 'Ayutthaya', 'Old capital ruins', 1, 'BKK', 14.3532, 100.5689),
    area('Bangkok and around', 'Kanchanaburi', 'River Kwai, waterfalls', 2, 'BKK', 14.0228, 99.5328),
    area('North', 'Chiang Mai', 'Old city, mountains, cafés', 3, 'CNX', 18.7883, 98.9853),
    area('North', 'Pai', 'Valley town, canyon, hot springs', 2, 'CNX', 19.3582, 98.4405),
    area('Andaman side', 'Krabi', 'Ao Nang, Railay, island trips', 3, 'KBV', 8.04, 98.82),
    area('Andaman side', 'Phi Phi', 'Cliffs, snorkelling, small island', 2, 'KBV', 7.7407, 98.7784),
    area('Andaman side', 'Phuket', 'Beaches and the old town', 3, 'HKT', 7.8804, 98.35),
    area('Andaman side', 'Koh Lanta', 'Slow, long beaches', 3, 'KBV', 7.595, 99.05),
    area('Gulf side', 'Koh Samui', 'Beaches, easy with family', 3, 'USM', 9.512, 100.0136),
    area('Gulf side', 'Koh Phangan', 'Quiet bays and party beach', 3, 'USM', 9.7319, 100.0136),
    area('Gulf side', 'Koh Tao', 'Learn to dive', 2, 'USM', 10.0956, 99.8404),
  ],
  Vietnam: [
    area('North', 'Hanoi', 'Old quarter, street food', 2, 'HAN', 21.0285, 105.8542),
    area('North', 'Ha Long Bay', 'Overnight cruise', 1, 'HAN', 20.9101, 107.1839),
    area('North', 'Sapa', 'Rice terraces, trekking', 2, 'HAN', 22.3364, 103.8438),
    area('North', 'Ninh Binh', 'Boats through karst caves', 1, 'HAN', 20.2506, 105.9745),
    area('Centre', 'Hoi An', 'Lantern town, tailors, beach', 3, 'DAD', 15.8801, 108.338),
    area('Centre', 'Da Nang', 'City beach, bridges', 2, 'DAD', 16.0544, 108.2022),
    area('Centre', 'Hue', 'Imperial city', 1, 'HUI', 16.4637, 107.5909),
    area('South', 'Ho Chi Minh City', 'Markets, history, nightlife', 2, 'SGN', 10.7769, 106.7009),
    area('South', 'Phu Quoc', 'Island beaches', 3, 'PQC', 10.227, 103.964),
  ],
  Japan: [
    area('Tokyo and around', 'Tokyo', 'Neighbourhoods, food, shopping', 3, 'NRT', 35.6812, 139.7671),
    area('Tokyo and around', 'Hakone', 'Hot springs, Mount Fuji views', 1, 'NRT', 35.2324, 139.1069),
    area('Tokyo and around', 'Nikko', 'Shrines in the forest', 1, 'NRT', 36.7199, 139.6982),
    area('Kansai', 'Kyoto', 'Temples, gardens, old lanes', 3, 'KIX', 35.0116, 135.7681),
    area('Kansai', 'Osaka', 'Street food and nightlife', 2, 'KIX', 34.6937, 135.5023),
    area('Kansai', 'Nara', 'Deer park, great Buddha', 1, 'KIX', 34.6851, 135.8048),
    area('Further out', 'Hiroshima', 'Peace park, Miyajima', 1, 'HIJ', 34.3853, 132.4553),
    area('Further out', 'Sapporo', 'Snow, beer, seafood', 3, 'CTS', 43.0618, 141.3545),
  ],
  Bali: bali,
  // Bali is one island here, so its parts share a region.
  Indonesia: [
    ...bali.map((row) => ({ ...row, region: 'Bali' })),
    area('Java', 'Yogyakarta', 'Borobudur, Prambanan, batik', 3, 'YIA', -7.7956, 110.3695),
    area('Java', 'Mount Bromo', 'Volcano sunrise', 1, 'SUB', -7.9425, 112.953),
    area('Java', 'Jakarta', 'Big city, old town, food', 1, 'CGK', -6.2088, 106.8456),
    area('Lombok and the Gilis', 'Gili Trawangan', 'Snorkelling with turtles, no cars', 2, 'LOP', -8.351, 116.038),
    area('Lombok and the Gilis', 'Kuta Lombok', 'Empty beaches, surf', 2, 'LOP', -8.8917, 116.2792),
    area('Flores', 'Labuan Bajo', 'Komodo dragons, boat trips', 3, 'LBJ', -8.4964, 119.8877),
  ],
  Malaysia: [
    area('Kuala Lumpur and around', 'Kuala Lumpur', 'Petronas Towers, Batu Caves, food', 3, 'KUL', 3.139, 101.6869),
    area('Kuala Lumpur and around', 'Genting Highlands', 'Cable car, theme parks, cool air', 1, 'KUL', 3.4236, 101.7932),
    area('Kuala Lumpur and around', 'Malacca', 'Old port town, Jonker Street', 1, 'KUL', 2.1896, 102.2501),
    area('North', 'Penang', 'George Town, street art, hawker food', 3, 'PEN', 5.4141, 100.3288),
    area('North', 'Langkawi', 'Beaches, cable car, easy with family', 3, 'LGK', 6.35, 99.8),
    area('North', 'Cameron Highlands', 'Tea hills, strawberry farms', 2, 'KUL', 4.4718, 101.3767),
    area('North', 'Ipoh', 'Cave temples, white coffee', 1, 'KUL', 4.5975, 101.0901),
    area('South', 'Johor Bahru', 'Legoland, next to Singapore', 1, 'JHB', 1.4927, 103.7414),
    area('East coast', 'Perhentian Islands', 'Snorkelling; most stays close November to February', 3, 'KBR', 5.903, 102.74),
    area('Borneo', 'Kota Kinabalu', 'Islands, Mount Kinabalu', 3, 'BKI', 5.9804, 116.0735),
    area('Borneo', 'Kuching', 'Orangutans, riverside city', 2, 'KCH', 1.5535, 110.3593),
  ],
  Andaman: [
    area('South Andaman', 'Port Blair', 'Cellular Jail, arrival town', 1, 'IXZ', 11.6234, 92.7265),
    area('Islands', 'Havelock', 'Radhanagar beach, diving', 3, 'IXZ', 12.01, 92.985),
    area('Islands', 'Neil island', 'Small, slow, cycling', 2, 'IXZ', 11.833, 93.052),
  ],
  Kerala: [
    area('Coast', 'Kochi', 'Fort Kochi, fishing nets', 2, 'COK', 9.9658, 76.2421),
    area('Coast', 'Alleppey', 'Backwaters, houseboats', 1, 'COK', 9.4981, 76.3388),
    area('Coast', 'Varkala', 'Cliff-top beach', 2, 'TRV', 8.7379, 76.7163),
    area('Hills', 'Munnar', 'Tea estates', 2, 'COK', 10.0889, 77.0595),
    area('Hills', 'Thekkady', 'Periyar lake, spice gardens', 1, 'COK', 9.6031, 77.1615),
    area('Hills', 'Wayanad', 'Forest, waterfalls', 2, 'CCJ', 11.6854, 76.132),
  ],
  Korea: [
    area('North', 'Seoul', 'Palaces, markets, nightlife', 3, 'ICN', 37.5665, 126.978),
    area('North', 'Sokcho', 'Seoraksan mountains, coast', 2, 'ICN', 38.207, 128.5918),
    area('South', 'Busan', 'Beaches, fish market', 2, 'PUS', 35.1796, 129.0756),
    area('South', 'Gyeongju', 'Royal tombs, temples', 1, 'PUS', 35.8562, 129.2247),
    area('South', 'Jeju', 'Volcanic island', 3, 'CJU', 33.4, 126.55),
  ],
  Nepal: [
    area('Kathmandu valley', 'Kathmandu', 'Temples, old squares, momos', 2, 'KTM', 27.7172, 85.324),
    area('Kathmandu valley', 'Nagarkot', 'Himalaya sunrise', 1, 'KTM', 27.7153, 85.5207),
    area('West', 'Pokhara', 'Lake, Annapurna views, paragliding', 3, 'PKR', 28.2096, 83.9856),
    area('South', 'Chitwan', 'Jungle safaris, rhinos', 2, 'BHR', 27.5787, 84.4937),
    area('South', 'Lumbini', 'Birthplace of the Buddha', 1, 'BWA', 27.484, 83.276),
  ],
  Bhutan: [
    area('West', 'Paro', 'Tiger\'s Nest, airport town', 2, 'PBH', 27.4287, 89.4164),
    area('West', 'Thimphu', 'Small capital, markets', 2, 'PBH', 27.4728, 89.639),
    area('West', 'Haa', 'Quiet valley', 1, 'PBH', 27.3868, 89.2807),
    area('Centre', 'Punakha', 'River fortress, warmer valley', 2, 'PBH', 27.5921, 89.8797),
    area('Centre', 'Phobjikha', 'Wide valley, winter cranes', 1, 'PBH', 27.459, 90.18),
  ],
  Maldives: [
    area('Near Malé', 'Malé', 'Capital, arrival city', 1, 'MLE', 4.1755, 73.5093),
    area('Near Malé', 'Maafushi', 'Guesthouses, boat trips', 3, 'MLE', 3.9402, 73.4893),
    area('Near Malé', 'Thulusdhoo', 'Surf, quiet beach', 2, 'MLE', 4.3742, 73.6511),
    area('Further out', 'Dhigurah', 'Whale sharks, long beach', 3, 'MLE', 3.53, 72.925),
    area('Further out', 'Ukulhas', 'Clean, calm island', 2, 'MLE', 4.215, 72.864),
  ],
  Mauritius: [
    area('North', 'Grand Baie', 'Beaches, boats, dinners', 3, 'MRU', -20.0089, 57.5812),
    area('North', 'Port Louis', 'Market, waterfront', 1, 'MRU', -20.1609, 57.5012),
    area('East', 'Belle Mare', 'Long white beach', 2, 'MRU', -20.192, 57.772),
    area('West', 'Flic en Flac', 'Sunsets, dolphins', 2, 'MRU', -20.2747, 57.3633),
    area('West', 'Le Morne', 'Mountain, kitesurfing', 2, 'MRU', -20.45, 57.32),
  ],
  Philippines: [
    area('Luzon', 'Manila', 'Old walls, bay sunsets', 1, 'MNL', 14.5995, 120.9842),
    area('Palawan', 'El Nido', 'Lagoons, limestone cliffs', 3, 'ENI', 11.1949, 119.4013),
    area('Palawan', 'Coron', 'Shipwreck dives, lakes', 3, 'USU', 11.9986, 120.2043),
    area('Visayas', 'Cebu', 'Waterfalls, arrival city', 2, 'CEB', 10.3157, 123.8854),
    area('Visayas', 'Bohol', 'Chocolate Hills, Panglao beach', 3, 'TAG', 9.578, 123.744),
    area('Visayas', 'Boracay', 'White Beach', 3, 'MPH', 11.9674, 121.9248),
    area('Mindanao', 'Siargao', 'Surf, palm roads', 3, 'IAO', 9.8482, 126.0458),
  ],
  Kazakhstan: [
    area('Almaty and around', 'Almaty', 'Mountains, cafés, bazaars', 3, 'ALA', 43.238, 76.945),
    area('Almaty and around', 'Shymbulak', 'Ski slopes, cable car', 1, 'ALA', 43.1283, 77.0808),
    area('Almaty and around', 'Saty', 'Kolsai and Kaindy lakes', 1, 'ALA', 43.055, 78.408),
    area('North', 'Astana', 'Modern capital', 2, 'NQZ', 51.1694, 71.4491),
    area('South', 'Turkistan', 'Blue-domed mausoleum', 1, 'HSA', 43.2973, 68.2517),
  ],
  Fiji: [
    area('Viti Levu', 'Nadi', 'Arrival town, temple, markets', 1, 'NAN', -17.7765, 177.4356),
    area('Viti Levu', 'Coral Coast', 'Reef beaches, villages', 3, 'NAN', -18.15, 177.5),
    area('Viti Levu', 'Suva', 'Capital, museum', 1, 'SUV', -18.1416, 178.4419),
    area('Islands', 'Mamanuca Islands', 'Close islands, snorkelling', 3, 'NAN', -17.67, 177.1),
    area('Islands', 'Yasawa Islands', 'Remote beaches', 3, 'NAN', -16.93, 177.35),
  ],
  'Hong Kong': [
    area('Harbour', 'Kowloon', 'Markets, neon streets, harbour lights', 2, 'HKG', 22.2988, 114.1722),
    area('Harbour', 'Hong Kong Island', 'Peak views, trams, dim sum', 2, 'HKG', 22.2793, 114.1628),
    area('Islands', 'Lantau', 'Big Buddha, Disneyland, beaches', 1, 'HKG', 22.2665, 113.9418),
  ],
  Macao: [
    area('Macao', 'Macao Peninsula', 'Old town, Ruins of St Paul', 2, 'MFM', 22.1987, 113.5439),
    area('Islands', 'Taipa', 'Village lanes, big resorts', 1, 'MFM', 22.156, 113.558),
    area('Islands', 'Coloane', 'Egg tarts, quiet coast', 1, 'MFM', 22.118, 113.556),
  ],
  China: [
    area('North', 'Beijing', 'Great Wall, Forbidden City, old lanes', 3, 'PEK', 39.9042, 116.4074),
    area('North', "Xi'an", 'Terracotta Army, city wall', 2, 'XIY', 34.3416, 108.9398),
    area('East', 'Shanghai', 'Skyline, old streets, shopping', 3, 'PVG', 31.2304, 121.4737),
    area('East', 'Suzhou', 'Gardens and canals', 1, 'PVG', 31.2989, 120.5853),
    area('East', 'Hangzhou', 'West Lake, tea hills', 1, 'HGH', 30.2741, 120.1551),
    area('South', 'Guilin', 'Limestone hills, river', 1, 'KWL', 25.2736, 110.29),
    area('South', 'Yangshuo', 'Bamboo rafts, cycling, karst peaks', 2, 'KWL', 24.7785, 110.4966),
    area('South', 'Zhangjiajie', 'Stone pillars, glass bridge', 2, 'DYG', 29.117, 110.479),
    area('South', 'Guangzhou', 'Food, river, big markets', 1, 'CAN', 23.1291, 113.2644),
    area('Southwest', 'Chengdu', 'Pandas, teahouses, spicy food', 2, 'TFU', 30.5728, 104.0668),
    area('Southwest', 'Lijiang', 'Old town, snow mountain', 2, 'LJG', 26.8721, 100.2299),
  ],
  Georgia: [
    area('Tbilisi and the east', 'Tbilisi', 'Old town, baths, cafés', 3, 'TBS', 41.6938, 44.8015),
    area('Tbilisi and the east', 'Sighnaghi', 'Hilltop wine town', 1, 'TBS', 41.6186, 45.9217),
    area('Tbilisi and the east', 'Telavi', 'Wineries, monasteries', 1, 'TBS', 41.9198, 45.4731),
    area('Mountains', 'Kazbegi', 'Gergeti church, high peaks', 2, 'TBS', 42.657, 44.643),
    area('Mountains', 'Gudauri', 'Skiing, paragliding', 1, 'TBS', 42.478, 44.476),
    area('Mountains', 'Mestia', 'Stone towers, treks', 2, 'KUT', 43.045, 42.729),
    area('West and coast', 'Kutaisi', 'Monasteries, caves near by', 1, 'KUT', 42.2679, 42.6946),
    area('West and coast', 'Batumi', 'Black Sea city, beach', 2, 'BUS', 41.6168, 41.6367),
    area('West and coast', 'Borjomi', 'Spa town, forest walks', 1, 'TBS', 41.8389, 43.3794),
  ],
  Armenia: [
    area('Yerevan and around', 'Yerevan', 'Pink stone city, museums, Garni trips', 3, 'EVN', 40.1772, 44.5035),
    area('Lake and forest', 'Sevan', 'High lake, monastery', 1, 'EVN', 40.5473, 44.9486),
    area('Lake and forest', 'Dilijan', 'Forest town, monasteries', 1, 'EVN', 40.7417, 44.8636),
    area('North and south', 'Gyumri', 'Old town, cafés, workshops', 1, 'EVN', 40.7894, 43.8475),
    area('North and south', 'Goris', 'Base for Tatev cable car', 1, 'EVN', 39.5111, 46.3389),
  ],
  Azerbaijan: [
    area('Baku and the coast', 'Baku', 'Old city, seafront, Flame Towers', 3, 'GYD', 40.4093, 49.8671),
    area('Baku and the coast', 'Lankaran', 'Green south, tea, forests', 1, 'GYD', 38.7536, 48.8511),
    area('Mountains', 'Gabala', 'Cable car, lakes, forest', 2, 'GYD', 40.9814, 47.8458),
    area('Mountains', 'Sheki', "Khan's Palace, silk road inn", 1, 'GYD', 41.1975, 47.1706),
    area('Mountains', 'Quba', 'Hill villages, orchards', 1, 'GYD', 41.3611, 48.5126),
    area('Mountains', 'Shahdag', 'Ski slopes, mountain resort', 1, 'GYD', 41.32, 48.14),
    area('West', 'Ganja', 'Second city, poet Nizami', 1, 'GYD', 40.6828, 46.3606),
  ],
  'Sri Lanka': [
    area('Colombo and the west', 'Colombo', 'Seafront, temples, markets', 1, 'CMB', 6.9271, 79.8612),
    area('Colombo and the west', 'Bentota', 'Easy beach, river, turtles', 2, 'CMB', 6.421, 80.001),
    area('Old cities', 'Sigiriya', 'Lion Rock, Dambulla caves, elephants', 2, 'CMB', 7.957, 80.7603),
    area('Old cities', 'Anuradhapura', 'Sacred tree, giant stupas', 1, 'CMB', 8.3114, 80.4037),
    area('Hill country', 'Kandy', 'Temple of the Tooth, lake, gardens', 2, 'CMB', 7.2906, 80.6337),
    area('Hill country', 'Nuwara Eliya', 'Tea estates, cool air', 1, 'CMB', 6.9497, 80.7891),
    area('Hill country', 'Ella', 'Nine Arch Bridge, easy walks', 2, 'CMB', 6.8667, 81.0466),
    area('South coast', 'Galle', 'Dutch fort, Unawatuna beach', 2, 'CMB', 6.0329, 80.2168),
    area('South coast', 'Mirissa', 'Whales, surf, December to March', 2, 'CMB', 5.9483, 80.4716),
    area('South coast', 'Yala', 'Leopard safari, stay in Tissamaharama', 1, 'CMB', 6.279, 81.2877),
    area('East coast', 'Trincomalee', 'Beaches, cliff temple, May to September', 3, 'CMB', 8.5874, 81.2152),
    area('East coast', 'Arugam Bay', 'Surf, lagoons, May to September', 3, 'CMB', 6.8404, 81.8368),
    area('North', 'Jaffna', 'Tamil food, temples, islands', 2, 'JAF', 9.6615, 80.0255),
  ],
};

export function areasFor(destination: string): Area[] {
  const wanted = ourName(destination).toLowerCase();
  const key = Object.keys(areas).find((name) => name.toLowerCase() === wanted);
  return key ? areas[key] : [];
}

/** Whole islands, for who has not chosen a town yet. `before`: its first town in the list. */
const wholeIslands: Record<string, { before: string; area: Area }[]> = {
  Indonesia: [
    { before: 'Ubud', area: area('Bali', 'Bali', 'The whole island, choose a town later', 5, 'DPS', -8.42, 115.18) },
    { before: 'Gili Trawangan', area: area('Lombok and the Gilis', 'Lombok', 'The whole island, choose a town later', 3, 'LOP', -8.65, 116.32) },
  ],
};

export const islandNamed = (place: string, country: string) => {
  const name = place.trim().toLowerCase();
  return wholeIslands[ourName(country)]?.find((row) => row.area.name.toLowerCase() === name)?.area;
};

/** What to pick from: the towns, with a whole island right before its own. Plans we suggest use the towns only. */
export function areasToPick(destination: string): Area[] {
  const islands = wholeIslands[ourName(destination)] ?? [];
  return areasFor(destination).flatMap((row) => [...islands.filter((it) => it.before === row.name).map((it) => it.area), row]);
}

/** With a country we hold places for, only its own: Kochi is a town in Japan too. */
export function areaNamed(place: string, country = ''): Area | undefined {
  const name = place.trim().toLowerCase();
  const own = areasFor(country);
  return (own.length ? own : Object.values(areas).flat()).find((row) => row.name.toLowerCase() === name);
}

export type CommuteOption = {
  mode: string;
  kind: ItemKind;
  title: string;
  sub: string;
  url: string;
  /** For the whole car: "₹65 to ₹80", worked out from `costFrom`. Missing where nobody sets the fare; `tip` says what to do then. */
  cost?: string;
  costFrom?: string;
  tip?: string;
};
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
  'Amed|Ubud': [['Private car', 'Commute', 'About 2 h 30 min']],
  'Canggu|Ubud': [['Private car', 'Commute', 'About 1 h 30 min, longer in traffic']],
  'Seminyak|Ubud': [['Private car', 'Commute', 'About 1 h 30 min, longer in traffic']],
  'Ubud|Uluwatu': [['Private car', 'Commute', 'About 2 h, longer in traffic']],
  'Canggu|Seminyak': [['Private car', 'Commute', 'About 30 to 45 min']],
  'Canggu|Uluwatu': [['Private car', 'Commute', 'About 1 h 30 min']],
  'Seminyak|Uluwatu': [['Private car', 'Commute', 'About 1 h']],
  'Nusa Penida|Ubud': [['Car to Sanur, then fast boat', 'Ferry', 'About 2 h in all']],
  'Nusa Penida|Seminyak': [['Car to Sanur, then fast boat', 'Ferry', 'About 1 h 30 min to 2 h in all']],
  'Canggu|Nusa Penida': [['Car to Sanur, then fast boat', 'Ferry', 'About 2 h in all']],
  'Gili Trawangan|Ubud': [['Car to Padang Bai, then fast boat', 'Ferry', 'About 4 h in all, depends on the sea']],
  'Gili Trawangan|Seminyak': [['Fast boat, then car', 'Ferry', 'About 5 h in all, depends on the sea']],
  'Amed|Gili Trawangan': [['Fast boat', 'Ferry', 'About 1 h to 1 h 30 min, depends on the sea']],
  'Gili Trawangan|Kuta Lombok': [['Boat, then car', 'Commute', 'About 2 h 30 min in all']],
  'Labuan Bajo|Ubud': [['Flight from Bali airport', 'Flight', 'About 1 h 10 min in the air']],
  'Labuan Bajo|Seminyak': [['Flight from Bali airport', 'Flight', 'About 1 h 10 min in the air']],
  'Ubud|Yogyakarta': [['Flight from Bali airport', 'Flight', 'About 1 h 30 min in the air']],
  'Jakarta|Yogyakarta': [['Flight', 'Flight', 'About 1 h 15 min in the air'], ['Train', 'Train', 'About 6 h 30 min to 8 h']],
  'Genting Highlands|Kuala Lumpur': [['Bus, then cable car', 'Commute', 'About 1 h 30 min to 2 h'], ['Private car', 'Commute', 'About 1 h']],
  'Kuala Lumpur|Malacca': [['Bus', 'Commute', 'About 2 h'], ['Private car', 'Commute', 'About 2 h']],
  'Ipoh|Kuala Lumpur': [['ETS train', 'Train', 'About 2 h 30 min'], ['Bus', 'Commute', 'About 3 h']],
  'Cameron Highlands|Kuala Lumpur': [['Bus', 'Commute', 'About 4 to 5 h, a winding road'], ['Private car', 'Commute', 'About 3 h 30 min']],
  'Cameron Highlands|Penang': [['Bus', 'Commute', 'About 4 to 5 h']],
  'Cameron Highlands|Ipoh': [['Bus', 'Commute', 'About 2 h']],
  'Kuala Lumpur|Penang': [['Flight', 'Flight', 'About 1 h in the air'], ['ETS train to Butterworth, then ferry', 'Train', 'About 5 h in all'], ['Bus', 'Commute', 'About 5 h']],
  'Kuala Lumpur|Langkawi': [['Flight', 'Flight', 'About 1 h 5 min in the air']],
  'Langkawi|Penang': [['Flight', 'Flight', 'About 40 min in the air']],
  'Ipoh|Penang': [['ETS train to Butterworth, then ferry', 'Train', 'About 2 h 30 min in all'], ['Bus', 'Commute', 'About 2 h 30 min']],
  'Johor Bahru|Kuala Lumpur': [['Flight', 'Flight', 'About 1 h in the air'], ['Bus', 'Commute', 'About 4 to 5 h']],
  'Kuala Lumpur|Perhentian Islands': [['Flight to Kota Bharu, then car and boat', 'Flight', 'Most of a day']],
  'Kota Kinabalu|Kuala Lumpur': [['Flight', 'Flight', 'About 2 h 40 min in the air']],
  'Kuala Lumpur|Kuching': [['Flight', 'Flight', 'About 1 h 45 min in the air']],
  'Kota Kinabalu|Kuching': [['Flight', 'Flight', 'About 1 h 25 min in the air']],
  'Hong Kong Island|Kowloon': [['Metro', 'Commute', 'About 10 min under the harbour'], ['Star Ferry', 'Ferry', 'About 10 min across the harbour']],
  'Hong Kong Island|Lantau': [['Metro', 'Commute', 'About 45 min to Tung Chung']],
  'Kowloon|Lantau': [['Metro', 'Commute', 'About 40 min to Tung Chung']],
  'Macao Peninsula|Taipa': [['Bus or taxi', 'Commute', 'About 15 min over the bridge']],
  "Beijing|Xi'an": [['High-speed train', 'Train', 'About 4 h 30 min to 6 h'], ['Flight', 'Flight', 'About 2 h 15 min in the air']],
  'Beijing|Shanghai': [['High-speed train', 'Train', 'About 4 h 30 min'], ['Flight', 'Flight', 'About 2 h 15 min in the air']],
  "Shanghai|Xi'an": [['Flight', 'Flight', 'About 2 h 30 min in the air'], ['High-speed train', 'Train', 'About 6 to 8 h']],
  'Shanghai|Suzhou': [['High-speed train', 'Train', 'About 30 min']],
  'Hangzhou|Shanghai': [['High-speed train', 'Train', 'About 1 h']],
  "Chengdu|Xi'an": [['High-speed train', 'Train', 'About 3 h 30 min to 4 h']],
  'Guilin|Yangshuo': [['Bus or private car', 'Commute', 'About 1 h to 1 h 30 min'], ['River boat', 'Ferry', 'About 4 h']],
  'Kazbegi|Tbilisi': [['Private car', 'Commute', 'About 3 h, snow can close the pass'], ['Minibus', 'Commute', 'About 3 h, leaves when full']],
  'Gudauri|Tbilisi': [['Private car', 'Commute', 'About 2 h to 2 h 30 min']],
  'Gudauri|Kazbegi': [['Private car', 'Commute', 'About 45 min, snow can close the pass']],
  'Sighnaghi|Tbilisi': [['Private car or minibus', 'Commute', 'About 2 h']],
  'Tbilisi|Telavi': [['Private car or minibus', 'Commute', 'About 2 h']],
  'Sighnaghi|Telavi': [['Private car', 'Commute', 'About 1 h 15 min']],
  'Batumi|Tbilisi': [['Train', 'Train', 'About 5 h, book ahead in summer'], ['Private car', 'Commute', 'About 5 h']],
  'Kutaisi|Tbilisi': [['Private car or minibus', 'Commute', 'About 3 to 4 h']],
  'Batumi|Kutaisi': [['Private car or minibus', 'Commute', 'About 2 h 30 min']],
  'Kutaisi|Mestia': [['Private car or minibus', 'Commute', 'About 5 to 6 h on mountain roads']],
  'Mestia|Tbilisi': [['Minibus or private car', 'Commute', 'About 8 to 9 h'], ['Small plane', 'Flight', 'A few days a week, only in good weather']],
  'Borjomi|Tbilisi': [['Private car or minibus', 'Commute', 'About 2 h 30 min']],
  'Sevan|Yerevan': [['Private car or minibus', 'Commute', 'About 1 h']],
  'Dilijan|Yerevan': [['Private car or minibus', 'Commute', 'About 1 h 45 min']],
  'Dilijan|Sevan': [['Private car', 'Commute', 'About 45 min']],
  'Goris|Yerevan': [['Private car', 'Commute', 'About 4 h']],
  'Gyumri|Yerevan': [['Minibus or private car', 'Commute', 'About 2 h to 2 h 30 min'], ['Train', 'Train', 'About 2 h on the weekend express, 3 h on others']],
  'Baku|Gabala': [['Private car', 'Commute', 'About 3 h'], ['Minibus', 'Commute', 'About 3 h']],
  'Gabala|Sheki': [['Private car', 'Commute', 'About 1 h']],
  'Baku|Sheki': [['Private car', 'Commute', 'About 4 h'], ['Bus', 'Commute', 'About 6 h']],
  'Baku|Quba': [['Private car', 'Commute', 'About 2 h 30 min'], ['Bus', 'Commute', 'About 3 to 4 h']],
  'Baku|Shahdag': [['Private car', 'Commute', 'About 3 h 15 min']],
  'Quba|Shahdag': [['Private car', 'Commute', 'About 1 h']],
  'Baku|Ganja': [['Private car', 'Commute', 'About 4 h 30 min'], ['Train', 'Train', 'Check the day train and the night train']],
  'Baku|Lankaran': [['Private car', 'Commute', 'About 3 h 15 min']],
  // Sri Lanka, 28 December 2026: storm damage keeps the line closed on both sides of Kandy. Put the trains back when it opens.
  'Colombo|Kandy': [['Private car', 'Commute', 'About 3 h to 3 h 30 min'], ['Bus', 'Commute', 'About 3 h 15 min. No trains for now: the line is under repair']],
  'Colombo|Sigiriya': [['Private car', 'Commute', 'About 4 h'], ['Bus to Dambulla, then a tuk-tuk', 'Commute', 'About 5 h']],
  'Kandy|Sigiriya': [['Private car', 'Commute', 'About 2 h 30 min'], ['Bus to Dambulla, then a tuk-tuk', 'Commute', 'About 3 h']],
  'Kandy|Nuwara Eliya': [['Private car', 'Commute', 'About 2 h 30 min, past tea estates'], ['Bus', 'Commute', 'About 2 h 30 min to 3 h']],
  'Ella|Nuwara Eliya': [['Train from Nanu Oya', 'Train', 'About 3 h through tea country. Nanu Oya station is 8 km from town'], ['Private car', 'Commute', 'About 2 h']],
  'Ella|Kandy': [['Car to Nanu Oya, then the train', 'Train', 'About 3 h by road and 3 h by train. The line from Kandy itself is under repair'], ['Private car', 'Commute', 'About 4 h 30 min to 5 h']],
  'Colombo|Nuwara Eliya': [['Private car', 'Commute', 'About 5 to 6 h'], ['Bus', 'Commute', 'About 6 h']],
  'Colombo|Ella': [['Private car', 'Commute', 'About 5 to 6 h']],
  'Colombo|Galle': [['Train', 'Train', 'About 2 to 3 h, along the sea'], ['Private car or highway bus', 'Commute', 'About 2 h']],
  'Bentota|Colombo': [['Train to Aluthgama', 'Train', 'About 1 h 30 min to 2 h, 2 km from Bentota'], ['Private car or bus', 'Commute', 'About 2 h']],
  'Bentota|Galle': [['Private car', 'Commute', 'About 1 h 15 min'], ['Train from Aluthgama', 'Train', 'About 1 h to 1 h 30 min']],
  'Colombo|Mirissa': [['Private car', 'Commute', 'About 2 h 30 min on the highway'], ['Train to Weligama, then a tuk-tuk', 'Train', 'About 3 to 4 h']],
  'Galle|Mirissa': [['Tuk-tuk or private car', 'Commute', 'About 1 h along the coast'], ['Bus', 'Commute', 'About 1 h 15 min']],
  'Mirissa|Yala': [['Private car', 'Commute', 'About 2 h 30 min to 3 h']],
  'Galle|Yala': [['Private car', 'Commute', 'About 3 h'], ['Bus', 'Commute', 'About 4 to 5 h']],
  'Ella|Yala': [['Private car', 'Commute', 'About 2 h to 2 h 30 min']],
  'Ella|Galle': [['Private car', 'Commute', 'About 4 h'], ['Bus', 'Commute', 'About 6 h']],
  'Ella|Mirissa': [['Private car', 'Commute', 'About 4 h'], ['Bus', 'Commute', 'About 5 to 6 h']],
  'Arugam Bay|Ella': [['Private car', 'Commute', 'About 3 h'], ['Bus, with a change', 'Commute', 'About 4 to 5 h']],
  'Arugam Bay|Colombo': [['Private car', 'Commute', 'About 7 to 8 h'], ['Night bus', 'Commute', 'About 6 to 10 h']],
  'Arugam Bay|Trincomalee': [['Private car', 'Commute', 'About 5 to 6 h']],
  'Sigiriya|Trincomalee': [['Private car', 'Commute', 'About 2 h'], ['Bus, with a change', 'Commute', 'About 3 h 30 min']],
  'Anuradhapura|Sigiriya': [['Private car', 'Commute', 'About 1 h 45 min']],
  'Anuradhapura|Trincomalee': [['Private car', 'Commute', 'About 2 h 15 min'], ['Bus', 'Commute', 'About 3 h 30 min']],
  'Anuradhapura|Kandy': [['Private car', 'Commute', 'About 3 h 30 min'], ['Bus', 'Commute', 'About 3 to 4 h']],
  'Anuradhapura|Jaffna': [['Train', 'Train', 'About 4 h'], ['Private car', 'Commute', 'About 3 h 30 min to 4 h']],
  'Anuradhapura|Colombo': [['Train', 'Train', 'About 4 h 30 min'], ['Private car or bus', 'Commute', 'About 4 to 5 h']],
  'Colombo|Jaffna': [['Train', 'Train', 'About 8 h, one by day and one by night'], ['Night bus', 'Commute', 'About 7 to 8 h']],
  'Jaffna|Trincomalee': [['Private car', 'Commute', 'About 4 h 30 min'], ['Bus', 'Commute', 'About 8 h']],
  'Colombo|Trincomalee': [['Train', 'Train', 'About 7 to 8 h, one by day and one by night'], ['Private car', 'Commute', 'About 6 h']],
};

/** Between two countries, whatever the towns. */
const borders: Record<string, Way[]> = {
  'Hong Kong|Macao': [['Ferry', 'Ferry', 'About 1 h on the water, bring your passport'], ['Bridge bus', 'Commute', 'About 40 min over the bridge, plus both borders']],
  'Armenia|Georgia': [['Private car or minibus', 'Commute', 'About 5 to 6 h between Yerevan and Tbilisi, with the border'], ['Night train', 'Train', 'About 10 h 30 min, not every night outside summer']],
  // Closed on land: with Armenia for years, and Azerbaijan lets nobody in by land from Georgia either.
  'Azerbaijan|Georgia': [['Flight', 'Flight', 'About 1 h 15 min in the air. The land border is closed to visitors']],
  'Armenia|Azerbaijan': [['Flight through Tbilisi', 'Flight', 'Two flights, most of a day. The border between them is closed']],
  // An island. The ferry from Nagapattinam to Jaffna stops for months at a time, and no official page says it runs now.
  'Kerala|Sri Lanka': [['Flight', 'Flight', 'About 1 h in the air to Colombo']],
  'Maldives|Sri Lanka': [['Flight', 'Flight', 'About 1 h 30 min in the air']],
  'Malaysia|Singapore': [['Flight', 'Flight', 'About 1 h from Kuala Lumpur'], ['Bus', 'Commute', 'About 6 h from Kuala Lumpur with the border']],
};

type Point = { name: string; lat: number | null; lng: number | null };

export function directionsUrl(from: string, to: string, mode?: 'walking' | 'transit' | 'driving') {
  // Without a start, Google Maps begins where the phone is.
  const query = new URLSearchParams({ api: '1', ...(from ? { origin: from } : {}), destination: to, ...(mode ? { travelmode: mode } : {}) });
  return `https://www.google.com/maps/dir/?${query}`;
}

/** Ways to get from one place to the next, in the same country or the one after it. */
export function movesBetween(from: string, to: string, country = '', next = country): CommuteOption[] {
  const full = (name: string, land: string) => (land && land !== name ? `${name}, ${land}` : name);
  const abroad = !!country && !!next && country !== next;
  const known = legs[[from, to].sort().join('|')] ?? (abroad ? borders[[country, next].sort().join('|')] : undefined);
  const ways: Way[] = known ?? (abroad ? [
    ['Flight', 'Flight', 'Compare times before you book'],
    ['Train, bus or ferry', 'Commute', 'Check the way and the border on Google Maps'],
  ] : [
    ['Train or bus', 'Train', 'Check times on Google Maps'],
    ['Private car', 'Commute', 'Check the drive on Google Maps'],
    ['Flight', 'Flight', 'Worth a look for long distances'],
  ]);
  return ways.map(([mode, kind, about]) => ({
    mode,
    kind,
    title: `${from} to ${to}: ${mode.charAt(0).toLowerCase()}${mode.slice(1)}`,
    sub: about,
    url: directionsUrl(full(from, country), full(to, next)),
  }));
}

/** Kilometres by street between two places, or null when one is not on the map. */
export function streetKm(from: Point, to: Point) {
  if (from.lat === null || from.lng === null || to.lat === null || to.lng === null) return null;
  const rad = Math.PI / 180;
  const a =
    Math.sin(((to.lat - from.lat) * rad) / 2) ** 2 +
    Math.cos(from.lat * rad) * Math.cos(to.lat * rad) * Math.sin(((to.lng - from.lng) * rad) / 2) ** 2;
  // Streets are longer than the straight line.
  return 2 * 6371 * Math.asin(Math.sqrt(a)) * 1.3;
}

const between = (from: Point, to: Point, km: number) => overWhat({ lat: from.lat!, lng: from.lng! }, { lat: to.lat!, lng: to.lng! }, km);

/** The usual minutes between two places: on foot when it is close, else by road, or by boat with a wait at the pier. */
export function streetMinutes(from: Point, to: Point) {
  const km = streetKm(from, to);
  if (km === null) return null;
  if (between(from, to, km) === 'boat') return Math.round(30 + (km / 25) * 60);
  return Math.max(2, Math.round((km / speedFor(km)) * 60));
}
const speedFor = (km: number) => (km <= 1.5 ? 4.5 : km < 15 ? 20 : 45);

/**
 * Ways between two pinned places on a day, estimated from the distance. The
 * first is what most people would do; with their own `car` along that is driving.
 */
export function hopBetween(from: Point, to: Point, country = 'Thailand', car = false): CommuteOption[] {
  const km = streetKm(from, to);
  if (km === null) return [];
  const minutes = (speed: number) => Math.max(2, Math.round((km / speed) * 60));
  const say = (n: number) => (n < 60 ? `about ${n} min` : `about ${Math.floor(n / 60)} h${n % 60 ? ` ${n % 60} min` : ''}`);
  const far = `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
  const origin = `${from.lat},${from.lng}`;
  const end = `${to.lat},${to.lng}`;
  const option = (mode: string, sub: string, travel: 'walking' | 'transit' | 'driving', more: Partial<CommuteOption> = {}): CommuteOption => ({
    mode,
    kind: 'Commute',
    title: `${mode} to ${to.name}`.slice(0, 160),
    sub,
    url: directionsUrl(origin, end, travel),
    ...Object.fromEntries(Object.entries(more).filter(([, value]) => value)),
  });
  const over = between(from, to, km);
  // Farther than this over water is a flight, and that is an item of its own.
  if (over === 'boat') return km > 200 ? [] : [option('Boat', `${far}, check the times and the last one back`, 'transit', { kind: 'Ferry' })];
  const walk = option('Walk', `${far}, ${say(minutes(4.5))}`, 'walking');
  if (over === 'foot') return [walk];
  const here = { lat: from.lat!, lng: from.lng! };
  const there = { lat: to.lat!, lng: to.lng! };
  const byRoad = `${far}, ${say(minutes(km < 15 ? 20 : 45))} without traffic`;
  const { taxi, tuk } = ridesFor(here, there, km, country);
  const rail = railBetween(here, there, km, country);
  const drive = option('Drive', byRoad, 'driving', { tip: car ? '' : 'Your own car or a hired one' });
  const rides = [option('Taxi', byRoad, 'driving', taxi), ...(tuk ? [option('Tuk tuk', byRoad, 'driving', tuk)] : [])];
  // China lets nobody drive on a foreign licence.
  const onWheels = car ? [drive, ...rides] : country === 'China' ? rides : [...rides, drive];
  return [
    ...(km <= 1.5 ? [walk, ...onWheels] : onWheels),
    ...(rail ? [option(rail, `${far}, check stations and times on Google Maps`, 'transit')] : []),
    // Where a train has its own line, what is left is the bus.
    ...(km > 1 ? [option(rail ? 'Bus' : 'Public transport', `${far}, check times on Google Maps`, 'transit')] : []),
    ...(km > 1.5 && km <= 3 ? [walk] : []),
  ];
}
