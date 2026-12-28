import { ourName } from './country-names.js';
import { areasFor } from './planner.areas.js';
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
  /** Still works for trips that have it and for people who type it; not offered next to its country. */
  within?: string;
};

const stop = (place: string, nights: number, stay: string, nightly: number): DestinationStop => ({ place, nights, stay, nightly });

export const destinations: Destination[] = [
  {
    name: 'Thailand',
    cover: 'bangkok',
    airports: ['BKK', 'KBV'],
    stops: [stop('Bangkok', 2, 'Riverside hotel', 4900), stop('Krabi', 3, 'Ao Nang beach stay', 5200), stop('Phi Phi', 2, 'Phi Phi bungalow', 5600)],
  },
  {
    name: 'Indonesia',
    cover: 'bali',
    airports: ['DPS', 'DPS'],
    stops: [stop('Ubud', 3, 'Jungle villa', 4200), stop('Gili Trawangan', 2, 'Beach bungalow', 3200), stop('Seminyak', 2, 'Hotel near the beach', 4500)],
  },
  {
    name: 'Malaysia',
    cover: 'malaysia',
    airports: ['KUL', 'KUL'],
    stops: [stop('Kuala Lumpur', 3, 'Hotel near KLCC', 4200), stop('Penang', 2, 'George Town heritage stay', 3400), stop('Langkawi', 3, 'Beach resort', 5200)],
  },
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
    within: 'Indonesia',
    cover: 'bali',
    airports: ['DPS', 'DPS'],
    stops: [stop('Ubud', 3, 'Jungle villa', 4200), stop('Sidemen', 2, 'Rice field cottage', 3100), stop('Amed', 2, 'Beach bungalow', 2600)],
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
  {
    name: 'Nepal',
    cover: 'nepal',
    airports: ['KTM', 'KTM'],
    stops: [stop('Kathmandu', 2, 'Hotel in Thamel', 3000), stop('Pokhara', 3, 'Lakeside hotel', 2800), stop('Chitwan', 2, 'Jungle lodge', 3400)],
  },
  {
    name: 'Bhutan',
    cover: 'bhutan',
    airports: ['PBH', 'PBH'],
    stops: [stop('Thimphu', 2, 'Hotel near the clock tower', 5200), stop('Punakha', 2, 'River valley stay', 5600), stop('Paro', 2, 'Farmhouse stay', 5400)],
  },
  {
    name: 'Maldives',
    cover: 'lagoon',
    airports: ['MLE', 'MLE'],
    stops: [stop('Maafushi', 2, 'Guesthouse near the beach', 6500), stop('Dhigurah', 3, 'Beach hotel', 9500)],
  },
  {
    name: 'Mauritius',
    cover: 'mauritius',
    airports: ['MRU', 'MRU'],
    stops: [stop('Grand Baie', 3, 'Hotel near the bay', 7000), stop('Belle Mare', 2, 'Beach resort', 8500), stop('Flic en Flac', 2, 'Beach apartment', 6500)],
  },
  {
    name: 'Philippines',
    cover: 'krabi',
    airports: ['CEB', 'MNL'],
    stops: [stop('Cebu', 1, 'City hotel', 4200), stop('Bohol', 3, 'Panglao beach stay', 4800), stop('El Nido', 3, 'Beachfront inn', 5500)],
  },
  {
    name: 'Kazakhstan',
    cover: 'kazakhstan',
    airports: ['ALA', 'ALA'],
    stops: [stop('Almaty', 3, 'City centre hotel', 5500), stop('Saty', 1, 'Village guesthouse', 3500), stop('Almaty', 1, 'City centre hotel', 5500)],
  },
  {
    name: 'Fiji',
    cover: 'mauritius',
    airports: ['NAN', 'NAN'],
    stops: [stop('Nadi', 1, 'Hotel near the airport', 6500), stop('Mamanuca Islands', 4, 'Island resort', 14000), stop('Coral Coast', 2, 'Beach resort', 9500)],
  },
  {
    name: 'Hong Kong',
    cover: 'hongkong',
    airports: ['HKG', 'HKG'],
    stops: [stop('Kowloon', 2, 'Hotel in Tsim Sha Tsui', 9500), stop('Hong Kong Island', 2, 'Hotel near the tram', 11000)],
  },
  {
    name: 'Macao',
    cover: 'macao',
    airports: ['MFM', 'MFM'],
    stops: [stop('Macao Peninsula', 2, 'Old town hotel', 8500), stop('Taipa', 1, 'Hotel near the village', 9500)],
  },
  {
    name: 'China',
    cover: 'china',
    airports: ['PEK', 'PVG'],
    stops: [stop('Beijing', 3, 'Hotel near the hutongs', 5500), stop("Xi'an", 2, 'Hotel inside the city wall', 4200), stop('Shanghai', 3, "Hotel near People's Square", 6500)],
  },
  {
    name: 'Georgia',
    cover: 'georgia',
    airports: ['TBS', 'TBS'],
    stops: [stop('Tbilisi', 2, 'Old town guesthouse', 4200), stop('Kazbegi', 2, 'Guesthouse with mountain views', 4500), stop('Sighnaghi', 1, 'Family wine guesthouse', 3500), stop('Tbilisi', 1, 'Old town guesthouse', 4200)],
  },
  {
    name: 'Armenia',
    cover: 'armenia',
    airports: ['EVN', 'EVN'],
    stops: [stop('Yerevan', 2, 'Hotel near Republic Square', 4500), stop('Dilijan', 1, 'Forest guesthouse', 4000), stop('Goris', 1, 'Family guesthouse', 3200), stop('Yerevan', 1, 'Hotel near Republic Square', 4500)],
  },
  {
    name: 'Azerbaijan',
    cover: 'azerbaijan',
    airports: ['GYD', 'GYD'],
    stops: [stop('Baku', 2, 'Hotel near the old city', 5000), stop('Gabala', 2, 'Mountain hotel', 5500), stop('Sheki', 1, 'Old town hotel', 3500), stop('Baku', 1, 'Hotel near the seafront', 5000)],
  },
  {
    name: 'Sri Lanka',
    cover: 'srilanka',
    airports: ['CMB', 'CMB'],
    // From the airport up to the rock, through the hills and down to the coast.
    stops: [stop('Sigiriya', 2, 'Guest house near the rock', 3800), stop('Kandy', 1, 'Hotel above the lake', 4500), stop('Ella', 2, 'Guest house with a valley view', 4000), stop('Galle', 2, 'Small hotel in the fort', 5800)],
  },
];

export function destinationFor(name: string): Destination {
  const found = destinations.find((item) => item.name.toLowerCase() === ourName(name).toLowerCase());
  if (found) return found;
  const place = name.trim() || 'First stop';
  return {
    name: place,
    cover: 'dunes',
    airports: ['the nearest airport', 'the nearest airport'],
    stops: [stop(place, 3, 'Central hotel', 3500), stop(`${place} countryside`, 2, 'Guesthouse', 2400)],
  };
}

/** The country a destination like Bali is in, or ''. */
export const partOf = (name: string) => destinations.find((item) => item.name.toLowerCase() === name.trim().toLowerCase())?.within ?? '';

/** Sample places per stop: [name, sub, kind]. Real search goes through /maps. */
const spots: Record<string, [string, string, ItemKind][]> = {
  Kathmandu: [['Boudhanath stupa', 'Best at dusk, when people walk around it', 'Sight'], ['Pashupatinath temple', 'Hindu temple on the river', 'Sight'], ['Patan Durbar Square', 'Old palace square', 'Sight'], ['Momos in Thamel', 'Dumplings', 'Food']],
  Pokhara: [['Phewa lake by rowing boat', 'Mountain views on a clear morning', 'Sight'], ['Sarangkot sunrise', 'Annapurna views', 'Sight'], ['World Peace Pagoda', 'Walk up or take a taxi', 'Sight'], ['Lakeside dinner', 'Cafés along the water', 'Food']],
  Paro: [['Tiger\'s Nest monastery', 'Steep walk, start early', 'Sight'], ['Rinpung Dzong', 'Fortress monastery', 'Sight'], ['Kyichu Lhakhang', 'One of the oldest temples', 'Sight'], ['Ema datshi lunch', 'Chilli and cheese', 'Food']],
  Beijing: [['Forbidden City', 'Book days ahead, with your passport', 'Sight'], ['Great Wall at Mutianyu', 'Cable car up, about 1 h 30 min away', 'Sight'], ['Temple of Heaven', 'Go early, when people exercise in the park', 'Sight'], ['Hutong lanes and dinner', 'Old lanes, small restaurants', 'Food']],
  "Xi'an": [['Terracotta Army', 'Be there when it opens', 'Sight'], ['City wall by bicycle', 'A loop on top of the wall', 'Sight'], ['Muslim Quarter', 'Halal street food and noodles', 'Food'], ['Giant Wild Goose Pagoda', 'Old Buddhist tower', 'Sight']],
  Shanghai: [['The Bund at night', 'Skyline across the river', 'Sight'], ['Yuyuan Garden', 'Classical garden and old bazaar', 'Sight'], ['Former French Concession walk', 'Leafy streets and cafés', 'Sight'], ['Dumpling dinner', 'Ask for a vegetable filling', 'Food']],
  Chengdu: [['Panda base', 'Go before 8, pandas sleep later', 'Sight'], ["People's Park teahouse", 'Tea under the trees', 'Food'], ['Leshan Giant Buddha', 'Day trip', 'Sight'], ['Hot pot dinner', 'Ask for a pot without chilli', 'Food']],
  Yangshuo: [['Bamboo raft at Xingping', 'Karst peaks on the river', 'Sight'], ['Cycle the Yulong river', 'Flat lanes between rice fields', 'Sight'], ['Xianggong hill sunrise', 'View over the Li river bend', 'Sight'], ['West Street', 'Snacks and cafés', 'Food']],
  Tbilisi: [['Narikala fortress by cable car', 'Views over the old town', 'Sight'], ['Abanotubani sulphur baths', 'Book a private room', 'Sight'], ['Old town walk', 'Balconies, lanes, churches', 'Sight'], ['Khachapuri and khinkali dinner', 'Ask for cheese or mushroom khinkali', 'Food']],
  Kazbegi: [['Gergeti Trinity Church', 'Walk 1.5 to 2 hours up, or a 4x4', 'Sight'], ['Dariali gorge', 'Short drive to the border', 'Sight'], ['Juta valley walk', 'Summer only', 'Sight'], ['Dinner with a mountain view', 'Soup, bread and cheese', 'Food']],
  Yerevan: [['Cascade steps', 'City and Ararat views on a clear day', 'Sight'], ['Garni temple and Geghard monastery', 'Half day trip', 'Sight'], ['Republic Square fountains', 'Best in the evening', 'Sight'], ['Vernissage market', 'Crafts and carpets', 'Sight']],
  Goris: [['Wings of Tatev cable car', 'Closed on Mondays; book a time', 'Sight'], ['Tatev monastery', 'Above the Vorotan gorge', 'Sight'], ['Old Goris caves', 'Short walk above town', 'Sight'], ['Herb bread for lunch', 'Zhingyalov hats, no meat', 'Food']],
  Baku: [['Icherisheher, the old city', 'Maiden Tower and the palace', 'Sight'], ['Gobustan rock art and mud volcanoes', 'Half day trip', 'Sight'], ['Heydar Aliyev Centre', 'White curved building', 'Sight'], ['Seafront walk and Flame Towers', 'After dark', 'Sight']],
  Gabala: [['Tufandag cable car', 'Mountain views', 'Sight'], ['Nohur lake', 'Walks and boats', 'Sight'], ['Seven Beauties waterfall', 'Steps through the forest', 'Sight'], ['Tea with jam', 'Tea house by the trees', 'Food']],
  Sheki: [["Khan's Palace", 'Stained glass; no photos inside', 'Sight'], ['Upper caravanserai', 'Old trading inn', 'Sight'], ['Sheki halva', 'Layered nut sweet', 'Food'], ['Kish village church', 'Short drive', 'Sight']],
  Colombo: [['Galle Face Green at sunset', 'Sea breeze and snack carts', 'Sight'], ['Gangaramaya temple', 'By Beira Lake; cover shoulders and knees', 'Sight'], ['Pettah market', 'Busy lanes, go in the morning', 'Sight'], ['Hoppers for dinner', 'Ask for plain ones without egg', 'Food']],
  Bentota: [['Kande Viharaya temple', 'Large golden Buddha', 'Sight'], ['Brief Garden', 'House and garden of Bevis Bawa', 'Sight'], ['Bentota beach', 'Calmest from December to March', 'Sight'], ['Rice and curry lunch', 'Ask for the vegetable one', 'Food']],
  Sigiriya: [['Sigiriya Lion Rock', 'Be there at 7, before the heat', 'Sight'], ['Dambulla cave temple', 'Five painted caves; cover shoulders and knees', 'Sight'], ['Pidurangala rock', 'Best view of Sigiriya, some climbing at the top', 'Sight'], ['Village rice and curry', 'Many small vegetable curries', 'Food']],
  Anuradhapura: [['Sri Maha Bodhi', 'Sacred fig tree; shoes off', 'Sight'], ['Ruwanwelisaya stupa', 'White stupa, lovely at dusk', 'Sight'], ['Mihintale', 'Hill temple, short drive', 'Sight'], ['Isurumuniya rock temple', 'Carvings by a pond', 'Sight']],
  Kandy: [['Temple of the Tooth', 'Go at prayer time; cover shoulders and knees', 'Sight'], ['Peradeniya botanical gardens', 'Allow half a day', 'Sight'], ['Kandy lake walk', 'Easy walk around the water', 'Sight'], ['Kottu for dinner', 'Ask for vegetable kottu', 'Food']],
  'Nuwara Eliya': [['Pedro tea factory', 'Tour and a cup of tea', 'Sight'], ['Seetha Amman temple', 'Linked to the Ramayana, short drive', 'Sight'], ['Gregory lake', 'Walks and boats', 'Sight'], ['Vegetarian thali lunch', 'Indian food in town', 'Food']],
  Ella: [['Nine Arch Bridge', 'Check the train times that morning', 'Sight'], ["Little Adam's Peak", 'Easy walk, best early', 'Sight'], ['Ravana falls', 'Short drive south', 'Sight'], ['Curry dinner in Ella', 'Pumpkin and green mango curries', 'Food']],
  Galle: [['Galle fort walls at sunset', 'Free walk around the old town', 'Sight'], ['Dutch Reformed church and lanes', 'Old streets, small shops', 'Sight'], ['Unawatuna beach', '15 min by tuk-tuk', 'Sight'], ['Peace Pagoda', 'View over the bay', 'Sight']],
  Mirissa: [['Whale watching boat', 'Mornings, December to March', 'Sight'], ['Coconut Tree Hill', 'Short walk, best at sunset', 'Sight'], ['Turtle Bay', 'Sheltered, for snorkelling on calm days', 'Sight'], ['Roti shop lunch', 'Vegetable and coconut rotis', 'Food']],
  Yala: [['Morning jeep safari', 'Leave about 5; stay in the jeep', 'Sight'], ['Tissa lake walk', 'Birds; keep away from the water, crocodiles', 'Sight'], ['Tissamaharama stupa', 'White dagoba in the paddy fields', 'Sight'], ['Kataragama temple', 'Holy to Hindus, Buddhists and Muslims', 'Sight']],
  Trincomalee: [['Koneswaram temple', 'On the cliff inside Fort Frederick', 'Sight'], ['Uppuveli beach', 'Calm from about May to September', 'Sight'], ['Pigeon Island by boat', 'Snorkelling in the dry months', 'Sight'], ['Kanniya hot wells', 'Seven small wells, dress modestly', 'Sight']],
  'Arugam Bay': [['Main Point', 'For surfers who know the reef', 'Sight'], ['Pottuvil lagoon boat trip', 'Late afternoon, birds and maybe elephants', 'Sight'], ['Kumana park by jeep', 'Half a day, bring water and snacks', 'Sight'], ['Dinner by the beach', 'Many places close from November to March', 'Food']],
  Jaffna: [['Nallur Kandaswamy temple', 'No photos inside; closed at midday', 'Sight'], ['Jaffna fort', 'Sea views at sunset', 'Sight'], ['Nainativu island', 'Short ferry to two temples', 'Sight'], ['Banana leaf lunch', 'Vegetarian rice and curry', 'Food']],
  Almaty: [['Medeu and Shymbulak cable car', 'Mountains above the city', 'Sight'], ['Kok Tobe hill', 'City views', 'Sight'], ['Green Bazaar', 'Dried fruit, cheese, snacks', 'Food'], ['Panfilov Park and Ascension Cathedral', 'Wooden cathedral', 'Sight']],
  Ubud: [['Tegallalang rice terraces', 'Go early, before the crowds', 'Sight'], ['Sacred Monkey Forest', 'Forest temples and monkeys', 'Sight'], ['Campuhan ridge walk', 'Easy walk, best at sunrise', 'Sight'], ['Babi guling or nasi campur lunch', 'Balinese plates', 'Food']],
  Seminyak: [['Petitenget temple', 'Sea temple by the beach', 'Sight'], ['Seminyak beach at sunset', 'Beach', 'Sight'], ['Jalan Kayu Aya cafés', 'Cafés and shops', 'Food'], ['Beach club afternoon', 'Pool and music', 'Food']],
  Canggu: [['Tanah Lot temple at sunset', 'Temple on a sea rock', 'Sight'], ['Echo Beach', 'Surf beach', 'Sight'], ['Batu Bolong cafés', 'Brunch and coffee', 'Food'], ['Canggu rice field shortcut', 'Short ride', 'Sight']],
  Uluwatu: [['Uluwatu temple', 'Cliff temple; watch your sunglasses, the monkeys take them', 'Sight'], ['Padang Padang beach', 'Small beach below the cliffs', 'Sight'], ['Jimbaran seafood dinner', 'Grilled fish on the sand', 'Food'], ['Melasti beach', 'White sand, clear water', 'Sight']],
  'Nusa Penida': [['Kelingking beach viewpoint', 'The famous cliff', 'Sight'], ['Broken Beach and Angel\'s Billabong', 'Rock arch and tide pool', 'Sight'], ['Crystal Bay', 'Snorkelling and sunset', 'Sight'], ['Diamond Beach', 'Steps down a white cliff', 'Sight']],
  Yogyakarta: [['Borobudur temple', 'Book the climb-up ticket ahead', 'Sight'], ['Prambanan temple', 'Hindu temples, lovely at sunset', 'Sight'], ['Taman Sari water castle', 'Royal bathing pools', 'Sight'], ['Gudeg on Jalan Wijilan', 'Sweet jackfruit stew', 'Food']],
  Jakarta: [['Kota Tua old town', 'Dutch-era square', 'Sight'], ['National Monument, Monas', 'City landmark', 'Sight'], ['Istiqlal Mosque', 'Dress to cover arms and legs', 'Sight'], ['Jalan Sabang street food', 'Satay and fried rice', 'Food']],
  'Gili Trawangan': [['Snorkel with turtles', 'From the beach on the east side', 'Sight'], ['Sunset Point swing', 'Sunset', 'Sight'], ['Night market', 'Grilled seafood', 'Food'], ['Cycle around the island', 'About an hour, no cars', 'Sight']],
  'Labuan Bajo': [['Padar island viewpoint', 'Short climb, part of most boat trips', 'Sight'], ['Pink Beach', 'Snorkelling', 'Sight'], ['Rangko cave', 'Swim in a salt-water cave', 'Sight'], ['Kampung Ujung seafood market', 'Grilled fish by the harbour', 'Food']],
  'Kuala Lumpur': [['Petronas Twin Towers', 'Book the skybridge ahead', 'Sight'], ['Batu Caves', '272 steps; cover your knees', 'Sight'], ['Jalan Alor food street', 'Street food at night', 'Food'], ['Merdeka Square and Central Market', 'Old centre walk', 'Sight']],
  Penang: [['George Town street art walk', 'Murals and clan houses', 'Sight'], ['Penang Hill', 'Funicular to the top', 'Sight'], ['Kek Lok Si temple', 'Hillside temple', 'Sight'], ['Gurney Drive hawker centre', 'Char kway teow and laksa', 'Food']],
  Langkawi: [['Langkawi SkyCab and Sky Bridge', 'Cable car; closes in bad weather', 'Sight'], ['Pantai Cenang', 'Main beach', 'Sight'], ['Kilim Geoforest Park', 'Mangroves and caves by boat', 'Sight'], ['Langkawi night market', 'A different town each evening', 'Food']],
  Malacca: [['Jonker Street night market', 'Friday to Sunday evenings', 'Food'], ['Dutch Square and Christ Church', 'Red buildings', 'Sight'], ['A Famosa and St Paul\'s Hill', 'Fort gate and ruins', 'Sight'], ['Melaka river cruise', 'Murals, best at night', 'Sight']],
  'Genting Highlands': [['Genting SkyWorlds', 'Outdoor theme park', 'Sight'], ['Awana SkyWay', 'Cable car', 'Sight'], ['Chin Swee Caves temple', 'Temple with a view; the cable car stops here', 'Sight'], ['First World Plaza food', 'Indoor food court', 'Food']],
  'Cameron Highlands': [['BOH tea estate', 'Tea hills and a café', 'Sight'], ['Mossy Forest', 'Boardwalk in the clouds', 'Sight'], ['Strawberry farm', 'Pick your own', 'Sight'], ['Steamboat dinner in Brinchang', 'Hot pot', 'Food']],
  'Kota Kinabalu': [['Tunku Abdul Rahman marine park', 'Islands 20 minutes away', 'Sight'], ['Kinabalu Park', 'Forest walks below the mountain', 'Sight'], ['Tanjung Aru beach at sunset', 'Sunset', 'Sight'], ['Filipino market seafood', 'Grilled fish by the water', 'Food']],
  'Chiang Mai': [['Wat Phra That Doi Suthep', 'Temple on the mountain', 'Sight'], ['Sunday Walking Street', 'Night market, Sundays', 'Food'], ['Wat Chedi Luang', 'Old city temple', 'Sight'], ['Khao soi lunch in Nimman', 'Northern curry noodles', 'Food']],
  Pai: [['Pai Canyon at sunset', 'Short walk on the ridges', 'Sight'], ['Pai walking street', 'Night market', 'Food'], ['Mo Paeng waterfall', 'Waterfall', 'Sight'], ['Land Split farm stall', 'Farm snacks', 'Food']],
  Phuket: [['Phuket old town', 'Sino-Portuguese shophouses', 'Sight'], ['Big Buddha', 'Hilltop viewpoint', 'Sight'], ['Kata Noi beach', 'Beach', 'Sight'], ['Sunday Lard Yai market', 'Night market, Sundays', 'Food']],
  'Koh Samui': [['Big Buddha temple', 'Temple', 'Sight'], ['Fisherman\'s Village Friday market', 'Night market, Fridays', 'Food'], ['Lamai beach', 'Beach', 'Sight'], ['Ang Thong marine park', 'Day trip by boat', 'Sight']],
  'Koh Lanta': [['Lanta old town', 'Stilt houses on the water', 'Sight'], ['Long Beach sunset', 'Beach', 'Sight'], ['Mu Ko Lanta national park', 'Lighthouse walk', 'Sight'], ['Seafood in Saladan', 'Seafood', 'Food']],
  Ayutthaya: [['Wat Mahathat', 'Buddha head in the tree roots', 'Sight'], ['Wat Chaiwatthanaram', 'Riverside ruins', 'Sight'], ['Boat noodles by the river', 'Noodles', 'Food'], ['Ayutthaya night market', 'Night market', 'Food']],
  Krabi: [['Tiger Cave Temple', 'Temple, 1,260 steps', 'Sight'], ['Ao Nang night market', 'Street food', 'Food'], ['Emerald Pool and hot springs', 'Nature', 'Sight'], ['Railay viewpoint', 'Short climb', 'Sight']],
  Bangkok: [['Wat Pho and the reclining Buddha', 'Temple', 'Sight'], ['Chinatown street food', 'Food street', 'Food'], ['Chao Phraya river boat', 'Boat', 'Sight'], ['Rooftop at sunset', 'Bar', 'Food']],
  'Phi Phi': [['Phi Phi viewpoint', 'Hike, 30 min', 'Sight'], ['Loh Dalum beach', 'Beach', 'Sight'], ['Seafood on the pier', 'Food', 'Food'], ['Long Beach snorkel', 'Beach', 'Sight']],
  Seoul: [['Gyeongbokgung palace', 'Palace', 'Sight'], ['Gwangjang Market', 'Street food', 'Food'], ['Bukchon Hanok Village', 'Old lanes', 'Sight'], ['Ikseon-dong tea house', 'Tea', 'Food'], ['Changdeokgung palace garden', 'Palace', 'Sight'], ['Myeongdong street food', 'Street food', 'Food'], ['N Seoul Tower at dusk', 'Viewpoint', 'Sight'], ['Hongdae in the evening', 'Music and food', 'Food']],
  Kowloon: [['Tsim Sha Tsui harbour walk', 'Harbour view', 'Sight'], ['Temple Street night market', 'Street food', 'Food'], ['Wong Tai Sin Temple', 'Temple', 'Sight'], ['Mong Kok markets', 'Market', 'Food']],
  'Hong Kong Island': [['Victoria Peak by tram', 'Viewpoint', 'Sight'], ['Dim sum in Central', 'Dim sum', 'Food'], ['Man Mo Temple', 'Temple', 'Sight'], ['Star Ferry at dusk', 'Boat', 'Sight']],
  'Macao Peninsula': [["Ruins of St Paul's", 'History', 'Sight'], ['Egg tarts near Senado Square', 'Bakery', 'Food'], ['A-Ma Temple', 'Temple', 'Sight'], ['Guia Fortress', 'Viewpoint', 'Sight']],
  Gyeongju: [['Daereungwon tombs', 'History', 'Sight'], ['Bomun Lake blossoms', 'Walk', 'Sight'], ['Hwangnidan-gil cafés', 'Cafés', 'Food'], ['Donggung Palace at night', 'Palace', 'Sight']],
  Busan: [['Gamcheon Culture Village', 'Hillside lanes', 'Sight'], ['Jagalchi Fish Market', 'Seafood', 'Food'], ['Gwangalli beach at night', 'Beach', 'Sight'], ['Haeundae Blueline Park', 'Coast', 'Sight']],
  Hanoi: [['Hoan Kiem lake at dawn', 'Walk', 'Sight'], ['Old quarter food walk', 'Street food', 'Food'], ['Temple of Literature', 'History', 'Sight'], ['Egg coffee café', 'Coffee', 'Food']],
  'Ha Long Bay': [['Sung Sot cave', 'Cave', 'Sight'], ['Kayak at Luon cave', 'Kayak', 'Sight'], ['Ti Top island view', 'Climb', 'Sight'], ['Sunset on the deck', 'Cruise', 'Food']],
  'Hoi An': [['Ancient town lantern walk', 'Walk', 'Sight'], ['Banh mi at the market', 'Street food', 'Food'], ['An Bang beach', 'Beach', 'Sight'], ['Basket boat in the coconut forest', 'Boat', 'Sight']],
};

const activities: Record<string, string> = {
  Kathmandu: 'Kathmandu temples and old squares tour',
  Pokhara: 'Tandem paragliding from Sarangkot',
  Chitwan: 'Chitwan jungle safari by jeep',
  Paro: "Tiger's Nest day walk with a guide",
  Maafushi: 'Snorkel trip with a sandbank stop',
  Dhigurah: 'Whale shark snorkel trip',
  'Grand Baie': 'Catamaran day trip to the northern islands',
  Bohol: 'Chocolate Hills day tour',
  'El Nido': 'El Nido lagoons boat trip',
  Almaty: 'Charyn Canyon day trip',
  'Mamanuca Islands': 'Island hopping day cruise',
  'Macao Peninsula': 'Macao old town walking tour',
  Ubud: 'Rice terraces and waterfalls day trip',
  Canggu: 'Beginner surf lesson',
  Uluwatu: 'Uluwatu temple and Kecak fire dance',
  'Nusa Penida': 'Nusa Penida west coast day trip',
  Amed: 'Snorkel trip to the Tulamben shipwreck',
  Yogyakarta: 'Borobudur and Prambanan day tour',
  'Mount Bromo': 'Mount Bromo sunrise by jeep',
  Jakarta: 'Jakarta old town walking tour',
  'Gili Trawangan': 'Three Gilis snorkel trip with turtles',
  'Labuan Bajo': 'Komodo island boat trip',
  'Kuala Lumpur': 'Batu Caves half-day tour',
  'Genting Highlands': 'Genting SkyWay cable car and theme park',
  Malacca: 'Malacca heritage day tour',
  Penang: 'George Town street food tour',
  Langkawi: 'Langkawi mangrove boat tour',
  'Cameron Highlands': 'Mossy Forest and tea estate tour',
  'Johor Bahru': 'Legoland Malaysia day ticket',
  'Kota Kinabalu': 'Island hopping and snorkel trip',
  Kuching: 'Semenggoh orangutan half day',

  Beijing: 'Great Wall day trip to Mutianyu',
  "Xi'an": 'Terracotta Army half day',
  Shanghai: 'Zhujiajiao water town half day',
  Yangshuo: 'Li river bamboo raft',
  Zhangjiajie: 'National park day with a guide',
  Chengdu: 'Panda base morning trip',
  Tbilisi: 'Kakheti wine region day trip',
  Kazbegi: 'Gergeti church by 4x4',
  Batumi: 'Mtirala forest and waterfalls half day',
  Yerevan: 'Garni, Geghard and Khor Virap day trip',
  Goris: 'Tatev monastery by cable car',
  Baku: 'Gobustan and mud volcanoes half day',
  Gabala: 'Tufandag cable car and Nohur lake',

  Colombo: 'Tuk-tuk city tour',
  Bentota: 'Madu river boat trip',
  Sigiriya: 'Minneriya or Kaudulla elephant safari',
  Anuradhapura: 'Old city by bicycle',
  Kandy: 'Kandyan dance show',
  'Nuwara Eliya': 'Tea factory and waterfalls half day',
  Ella: 'Tea factory tour and Ella Rock walk',
  Galle: 'Galle fort walk with a guide',
  Mirissa: 'Whale watching morning, December to March',
  Yala: 'Half-day leopard safari',
  Trincomalee: 'Pigeon Island snorkel trip, May to September',
  'Arugam Bay': 'Surf lesson, May to September',
  Jaffna: 'Island day: Nainativu or Delft',

  Seoul: 'Han river evening cruise',
  Gyeongju: 'Bulguksa and Seokguram half day',
  Busan: 'Haeundae yacht at sunset',
  Krabi: 'Hong islands by speedboat',
  'Chiang Mai': 'Ethical elephant sanctuary half day',
  Pai: 'Pai Canyon and hot springs loop',
  Phuket: 'Phang Nga Bay by longtail',
  'Koh Samui': 'Ang Thong marine park boat trip',
  'Koh Lanta': 'Four islands snorkel trip',
  Ayutthaya: 'Ruins by bicycle',
  Bangkok: 'Floating market morning trip',
  'Phi Phi': 'Bamboo island snorkel trip',
  Hanoi: 'Ninh Binh day trip',
  'Ha Long Bay': 'Lan Ha Bay kayak day',
  'Hoi An': 'My Son ruins at sunrise',
};

export function spotsFor(place: string): { name: string; sub: string; kind: ItemKind }[] {
  const list = spots[place] ?? [
    [`${place} old town walk`, 'Walk', 'Sight'],
    [`Local food street in ${place}`, 'Street food', 'Food'],
    [`${place} viewpoint at sunset`, 'Viewpoint', 'Sight'],
    [`${place} morning market`, 'Market', 'Food'],
  ];
  return list.map(([name, sub, kind]) => ({ name, sub, kind }));
}

export function activityFor(place: string) {
  return activities[place] ?? `${place} guided day tour`;
}

/** One suggestion for each place of a country that has one. */
export function activitiesIn(destination: string) {
  return areasFor(destination).filter((row) => activities[row.name]).map((row) => ({ place: row.name, title: activities[row.name] }));
}

export type Idea = { id: string; tab: 'Activities' | 'Food'; kind: ItemKind; title: string; sub: string };

/** Things to do and eat in any place, for the add sheet. No prices: we do not know them. */
export function ideasFor(place: string): Idea[] {
  const key = place.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const idea = (id: string, tab: Idea['tab'], title: string, sub: string): Idea => ({ id: `${key}-${id}`, tab, kind: tab === 'Food' ? 'Food' : 'Activity', title, sub });
  return [
    idea('act-a', 'Activities', activityFor(place), 'Half or full day'),
    idea('act-b', 'Activities', 'Half-day kayak or cycle', 'Half day'),
    idea('act-c', 'Activities', 'Cooking class with a market visit', '3 hours'),
    idea('food-a', 'Food', `${place} street food tasting`, '3 hours'),
    idea('food-b', 'Food', 'Dinner at a local favourite', 'Ask at your stay'),
    idea('food-c', 'Food', 'Breakfast café near your stay', 'Pay there'),
  ];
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
  _sampleSaves: number,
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
    // Only real saves are shown.
    saves: 0,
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
  system('7b1c1b1e-0005-4c0a-9a00-000000000005', 'Kuala Lumpur, Penang and Langkawi', 'Malaysia', ['Kuala Lumpur', 'Penang', 'Langkawi'], 'malaysia', 'Food', 0, days([
    ['Land in Kuala Lumpur', 'KLCC park and the towers lit up'],
    ['Batu Caves and the old centre', 'Caves early, Central Market later'],
    ['A day in Malacca', 'Red square, river and Nyonya lunch'],
    ['Fly to Penang', 'George Town murals and hawker dinner'],
    ['Penang Hill and Kek Lok Si', 'Funicular early, laksa for lunch'],
    ['Fly to Langkawi', 'Pantai Cenang at sunset'],
    ['Mangroves by boat', 'Kilim Geoforest, then the beach'],
    ['Cable car and Sky Bridge', 'Go when it opens, before the clouds'],
    ['Fly home', 'Through Kuala Lumpur'],
  ])),
  system('7b1c1b1e-0006-4c0a-9a00-000000000006', 'Ubud, the Gilis and Seminyak', 'Indonesia', ['Ubud', 'Gili Trawangan', 'Seminyak'], 'bali', 'Beaches', 0, days([
    ['Land in Bali', 'Drive to Ubud, easy dinner'],
    ['Rice terraces and temples', 'Tegallalang early, Monkey Forest later'],
    ['Waterfalls near Ubud', 'Tibumana and Tukad Cepung'],
    ['Fast boat to Gili Trawangan', 'From Padang Bai, sunset on the west side'],
    ['Snorkel with turtles', 'Three Gilis by boat'],
    ['Back to Bali', 'Boat, then Seminyak'],
    ['Uluwatu at sunset', 'Cliff temple and the Kecak dance'],
    ['Fly home', 'Beach breakfast first'],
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

export const stockCovers = ['krabi', 'bangkok', 'bali', 'japan', 'halong', 'lagoon', 'georgia', 'dunes', 'tea', 'korea', 'malaysia', 'nepal', 'bhutan', 'mauritius', 'kazakhstan', 'hongkong', 'macao', 'sakura', 'songkran', 'rhododendron', 'tulips', 'autumn', 'lanterns', 'china', 'armenia', 'azerbaijan', 'srilanka'];
