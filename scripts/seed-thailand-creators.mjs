#!/usr/bin/env node
/**
 * Thailand launch seed: creator test accounts and their free Thailand trips
 * (trip_templates). Safe to run again: accounts are found by email, trips
 * have stable ids and are upserted.
 *
 * These are test creators, not real people (see travelhues-app/seed/tcc-test-accounts.md).
 * Passwords are random and not saved; reset one from the Supabase dashboard
 * to sign in as that creator.
 *
 * Usage, from the repo root on the API box (reads .env):
 *   node --env-file=.env scripts/seed-thailand-creators.mjs
 * then reload the API so it reads the new rows:
 *   pm2 reload travelhues-api --update-env
 */
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error('Set SUPABASE_URL and SUPABASE_SECRET_KEY (run with --env-file=.env).');
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const creators = [
  {
    email: 'arun.patel@seed.travelhues.app',
    existing: true,
    username: 'arun-patel',
  },
  {
    email: 'ploy.suwan@seed.travelhues.app',
    username: 'ploy-suwan',
    displayName: 'Ploy Suwan',
    headline: 'Islands, ferries and Bangkok street food',
    bio: 'Grew up between Bangkok and Krabi. I plan trips the way I would for a friend visiting home: fewer stops, the right ferry, and where to eat after.',
    country: 'TH',
    hobbies: ['Food', 'Beaches', 'Snorkelling'],
  },
  {
    email: 'rohan.iyer@seed.travelhues.app',
    username: 'rohan-iyer',
    displayName: 'Rohan Iyer',
    headline: 'Thailand with kids, parents and a budget',
    bio: 'Bengaluru dad who has done Thailand four times with family. Vegetarian food that works, short transfers, and days that end before the kids do.',
    country: 'IN',
    hobbies: ['Family travel', 'Food', 'Culture'],
  },
];

const stop = (place, nights, stayName, nightly) => ({ place, nights, stayName, stayPick: 'a', affiliateUrl: '', nightlyPaise: nightly * 100 });
const day = (title, sub, place, stay, items) => ({ title, sub, place, stay, items: items.map(([name, itemSub, kind]) => ({ name, sub: itemSub, kind })) });

/** Stable ids so a re-run updates rather than duplicates. */
const trips = [
  {
    id: '7b1c1b1e-1001-4c0a-9a00-000000001001',
    creator: 'arun-patel',
    slug: 'chiang-mai-and-pai-slow-north',
    title: 'Chiang Mai and Pai, the slow north',
    places: ['Chiang Mai', 'Pai'],
    cover: 'bangkok',
    mood: 'Culture',
    who: 'Couple',
    styles: ['Slow', 'Temples', 'Cafés'],
    stops: [stop('Chiang Mai', 4, 'Old city guesthouse', 2400), stop('Pai', 2, 'Riverside bungalow', 1900)],
    days: [
      day('Land in Chiang Mai', 'Old city walk and khao soi', 'Chiang Mai', 'Old city guesthouse', [
        ['Wat Chedi Luang', 'The ruined chedi in the old city', 'Place'],
        ['Khao soi for dinner', 'Northern curry noodles', 'Food'],
        ['Cover your shoulders', 'Temples ask for covered shoulders and knees; carry a scarf', 'Tip'],
      ]),
      day('Doi Suthep morning', 'The mountain temple before the heat', 'Chiang Mai', 'Old city guesthouse', [
        ['Wat Phra That Doi Suthep', 'Go early; 300-odd steps or the funicular', 'Place'],
        ['Nimman cafés', 'Coffee grown in the hills around the city', 'Food'],
        ['Red songthaews', 'Shared red trucks: agree the fare before you get in', 'Tip'],
      ]),
      day('Elephants, the ethical way', 'A sanctuary that does not offer rides', 'Chiang Mai', 'Old city guesthouse', [
        ['Elephant sanctuary half day', 'Pick one with no riding and no shows', 'Activity'],
        ['Warorot market', 'Sai ua sausage and northern snacks', 'Food'],
      ]),
      day('Temples and the night market', 'Wat Phra Singh, then the walking street', 'Chiang Mai', 'Old city guesthouse', [
        ['Wat Phra Singh', 'Lanna temple in the old city', 'Place'],
        ['Sunday Walking Street', 'On Sundays; on other nights try the Night Bazaar', 'Food'],
      ]),
      day('Up the hill to Pai', 'Minivan, about three hours of curves', 'Pai', 'Riverside bungalow', [
        ['Minivan to Pai', 'Book a morning seat; take a motion sickness tablet', 'Tip'],
        ['Pai walking street', 'Evening market on the main road', 'Food'],
      ]),
      day('Pai canyon and the falls', 'Waterfall swim, canyon at sunset', 'Pai', 'Riverside bungalow', [
        ['Mo Paeng waterfall', 'Natural rock slide in the dry season', 'Place'],
        ['Pai Canyon at sunset', 'Narrow ridges: wear shoes with grip', 'Place'],
      ]),
      day('Back to Chiang Mai and home', 'Morning minivan to the airport', 'Chiang Mai', '', [
        ['Leave time for the drive', 'Take a van that reaches Chiang Mai at least four hours before your flight', 'Tip'],
      ]),
    ],
  },
  {
    id: '7b1c1b1e-1002-4c0a-9a00-000000001002',
    creator: 'ploy-suwan',
    slug: 'krabi-and-koh-lanta-no-rush',
    title: 'Krabi and Koh Lanta, no rush',
    places: ['Krabi', 'Koh Lanta'],
    cover: 'krabi',
    mood: 'Beaches',
    who: 'Couple',
    styles: ['Beaches', 'Snorkelling', 'Slow'],
    stops: [stop('Krabi', 3, 'Ao Nang beach stay', 3800), stop('Koh Lanta', 3, 'Long Beach bungalow', 3200)],
    days: [
      day('Land in Krabi', 'Ao Nang and the sunset', 'Krabi', 'Ao Nang beach stay', [
        ['Ao Nang beach at sunset', 'Walk the beach road to the west end', 'Place'],
        ['Ao Nang night market', 'Grilled seafood and roti', 'Food'],
      ]),
      day('Railay by longtail', 'Beaches you can only reach by boat', 'Krabi', 'Ao Nang beach stay', [
        ['Longtail to Railay', 'From Ao Nang beach; boats leave when full', 'Tip'],
        ['Phra Nang beach', 'Limestone cliffs and the cave shrine', 'Place'],
        ['Railay viewpoint', 'Steep and muddy: go only in dry weather', 'Place'],
      ]),
      day('Four islands by boat', 'Snorkel day out of Ao Nang', 'Krabi', 'Ao Nang beach stay', [
        ['Four islands boat trip', 'Book the day before; pay the park fee on board', 'Activity'],
        ['Reef-safe sunscreen', 'Bring your own; the boats do not supply it', 'Buy'],
      ]),
      day('Over to Koh Lanta', 'Van and car ferry, about three hours', 'Koh Lanta', 'Long Beach bungalow', [
        ['Van with ferry to Lanta', 'Hotel pickup in Ao Nang; book it a day ahead', 'Tip'],
        ['Long Beach sunset', 'Quiet beach bars, early nights', 'Place'],
      ]),
      day('Lanta old town', 'Stilt houses and the national park', 'Koh Lanta', 'Long Beach bungalow', [
        ['Lanta old town', 'Wooden stilt houses on the east coast', 'Place'],
        ['Mu Ko Lanta national park', 'Lighthouse walk at the southern tip', 'Place'],
        ['Seafood in Saladan', 'Pick your fish by weight', 'Food'],
      ]),
      day('Snorkel day', 'Islands south of Lanta', 'Koh Lanta', 'Long Beach bungalow', [
        ['Four islands snorkel from Lanta', 'Emerald Cave swim if the tide allows', 'Activity'],
      ]),
      day('Fly home from Krabi', 'Ferry and van back to the airport', 'Krabi', '', [
        ['Leave early', 'Lanta to Krabi airport is about two and a half hours', 'Tip'],
      ]),
    ],
  },
  {
    id: '7b1c1b1e-1003-4c0a-9a00-000000001003',
    creator: 'ploy-suwan',
    slug: 'bangkok-food-three-nights',
    title: 'Bangkok food in three nights',
    places: ['Bangkok'],
    cover: 'bangkok',
    mood: 'Food',
    who: 'Friends',
    styles: ['Food', 'Markets', 'Night'],
    stops: [stop('Bangkok', 3, 'Riverside hotel', 4200)],
    days: [
      day('Chinatown at night', 'Yaowarat after dark', 'Bangkok', 'Riverside hotel', [
        ['Yaowarat Road', 'Stalls open from about 6 pm; go hungry', 'Food'],
        ['Chao Phraya Express boat', 'The orange-flag boat is the cheap way along the river', 'Tip'],
      ]),
      day('Old town and the river', 'Temples in the morning, food all day', 'Bangkok', 'Riverside hotel', [
        ['Wat Pho', 'The reclining Buddha; open from 8 am', 'Place'],
        ['Tha Tien boat noodles', 'Small bowls, order three', 'Food'],
        ['Wat Arun at sunset', 'Cross by the ferry from Tha Tien', 'Place'],
      ]),
      day('Markets and malls', 'Or Tor Kor, then Chatuchak on weekends', 'Bangkok', 'Riverside hotel', [
        ['Or Tor Kor market', 'Fruit and curries, very clean', 'Food'],
        ['Chatuchak weekend market', 'Saturdays and Sundays only', 'Place'],
        ['Use the BTS and MRT', 'Trains beat traffic; tap a card or buy tokens', 'Tip'],
      ]),
      day('Fly home', 'One last breakfast', 'Bangkok', '', [
        ['Airport Rail Link', 'Phaya Thai to Suvarnabhumi in about 30 minutes', 'Tip'],
      ]),
    ],
  },
  {
    id: '7b1c1b1e-1004-4c0a-9a00-000000001004',
    creator: 'rohan-iyer',
    slug: 'bangkok-and-phuket-with-family',
    title: 'Bangkok and Phuket with family',
    places: ['Bangkok', 'Phuket'],
    cover: 'lagoon',
    mood: 'Beaches',
    who: 'Family',
    styles: ['Family', 'Vegetarian friendly', 'Easy pace'],
    stops: [stop('Bangkok', 3, 'Family room near the BTS', 5200), stop('Phuket', 4, 'Kata beach resort', 6400)],
    days: [
      day('Land in Bangkok', 'Settle in, an early dinner', 'Bangkok', 'Family room near the BTS', [
        ['Rest after the flight', 'Most flights from India land early; book early check-in', 'Tip'],
        ['Vegetarian dinner', 'Look for the yellow "jay" flags for vegetarian food', 'Food'],
      ]),
      day('Grand Palace and Wat Pho', 'Before the heat, back for a nap', 'Bangkok', 'Family room near the BTS', [
        ['Grand Palace', 'Long trousers and covered shoulders for everyone', 'Place'],
        ['Wat Pho', 'Shady, and the kids like the giant Buddha', 'Place'],
      ]),
      day('A day for the kids', 'Aquarium and the river', 'Bangkok', 'Family room near the BTS', [
        ['SEA LIFE Bangkok Ocean World', 'Under Siam Paragon; good on a hot afternoon', 'Activity'],
        ['Dinner cruise on the river', 'Book a sitting that ends by 9 pm', 'Activity'],
      ]),
      day('Fly to Phuket', 'Short flight, pool afternoon', 'Phuket', 'Kata beach resort', [
        ['Book a hotel transfer', 'Airport to Kata is about an hour', 'Tip'],
        ['Kata beach', 'Gentle water in the dry season (November to April)', 'Place'],
      ]),
      day('Old town and the Big Buddha', 'Colourful lanes, a hilltop view', 'Phuket', 'Kata beach resort', [
        ['Phuket old town', 'Sino-Portuguese shophouses on Thalang Road', 'Place'],
        ['Big Buddha', 'Covered shoulders; good views over Chalong', 'Place'],
      ]),
      day('Islands by boat', 'Phang Nga Bay on a big boat', 'Phuket', 'Kata beach resort', [
        ['Phang Nga Bay day trip', 'Choose a larger boat with life jackets for children', 'Activity'],
      ]),
      day('Slow beach day', 'Pool, beach, an early night', 'Phuket', 'Kata beach resort', [
        ['Kata Noi beach', 'Quieter end of Kata', 'Place'],
        ['Watch the flags', 'Red flags mean no swimming; currents are strong in the monsoon', 'Tip'],
      ]),
      day('Fly home', 'Leave three hours for the airport', 'Phuket', '', [
        ['Pack the TDAC copy', 'Keep your arrival card email for the next trip too: each entry needs a new one', 'Tip'],
      ]),
    ],
  },
  {
    id: '7b1c1b1e-1005-4c0a-9a00-000000001005',
    creator: 'rohan-iyer',
    slug: 'bangkok-and-ayutthaya-long-weekend',
    title: 'Bangkok and Ayutthaya long weekend',
    places: ['Bangkok', 'Ayutthaya'],
    cover: 'bangkok',
    mood: 'Culture',
    who: 'Friends',
    styles: ['Budget', 'History', 'Short trip'],
    stops: [stop('Bangkok', 3, 'Budget hotel near Hua Lamphong', 2600)],
    days: [
      day('Land in Bangkok', 'Khao San or Chinatown for dinner', 'Bangkok', 'Budget hotel near Hua Lamphong', [
        ['Airport Rail Link', 'Cheapest way in from Suvarnabhumi', 'Tip'],
        ['Chinatown dinner', 'Yaowarat Road after 6 pm', 'Food'],
      ]),
      day('Day trip to Ayutthaya', 'The old capital by train', 'Ayutthaya', 'Budget hotel near Hua Lamphong', [
        ['Train to Ayutthaya', 'About 90 minutes from Krung Thep Aphiwat station', 'Tip'],
        ['Wat Mahathat', 'The Buddha head in the tree roots', 'Place'],
        ['Rent bicycles', 'The ruins are spread out; bikes are cheap at the station', 'Activity'],
      ]),
      day('Temples and the river', 'Wat Pho, Wat Arun, rooftop at night', 'Bangkok', 'Budget hotel near Hua Lamphong', [
        ['Wat Pho', 'Open from 8 am', 'Place'],
        ['Wat Arun', 'Ferry across from Tha Tien', 'Place'],
      ]),
      day('Fly home', 'Morning market, then the airport', 'Bangkok', '', [
        ['Leave three hours', 'Traffic to the airport can be slow in the morning', 'Tip'],
      ]),
    ],
  },
];

async function findUser(email) {
  for (let page = 1; page < 50; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((user) => user.email?.toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
  return null;
}

async function ensureCreator(creator) {
  let user = await findUser(creator.email);
  if (!user) {
    if (creator.existing) throw new Error(`${creator.email} should already exist`);
    const { data, error } = await db.auth.admin.createUser({
      email: creator.email,
      password: randomBytes(24).toString('base64url'),
      email_confirm: true,
      app_metadata: { role: 'tcc' },
      user_metadata: { username: creator.username, display_name: creator.displayName },
    });
    if (error) throw error;
    user = data.user;
    console.log(`created ${creator.email}`);
  }
  if (!creator.existing) {
    const { error } = await db.from('profiles').upsert({
      id: user.id,
      role: 'tcc',
      email: creator.email,
      username: creator.username,
      display_name: creator.displayName,
      headline: creator.headline,
      bio: creator.bio,
      country: creator.country,
      hobbies: creator.hobbies,
      hidden: false,
      disabled: false,
    });
    if (error) throw error;
  }
  return user.id;
}

const ids = {};
for (const creator of creators) ids[creator.username] = await ensureCreator(creator);

const now = new Date().toISOString();
const rows = trips.map((trip) => {
  const nights = trip.stops.reduce((sum, row) => sum + row.nights, 0);
  if (trip.days.length !== nights + 1) throw new Error(`${trip.slug}: ${trip.days.length} days for ${nights} nights`);
  return {
    id: trip.id,
    creator_id: ids[trip.creator],
    slug: trip.slug,
    title: trip.title,
    country: 'Thailand',
    places: trip.places,
    cover: trip.cover,
    mood: trip.mood,
    who: trip.who,
    styles: trip.styles,
    // Free until real payments are switched on.
    price_paise: 0,
    free_days: trip.days.length,
    stops: trip.stops,
    day_plan: trip.days,
    reels: [],
    add_ons: [],
    status: 'live',
    updated_at: now,
  };
});
const { error } = await db.from('trip_templates').upsert(rows, { onConflict: 'id' });
if (error) throw error;
console.log(`upserted ${rows.length} Thailand trips for ${Object.keys(ids).join(', ')}`);
