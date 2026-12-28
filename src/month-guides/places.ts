/**
 * Places the weekly guides choose from: those with a Wikivoyage article long
 * enough to write from (looked at one by one in December 2026). `name` is one of
 * `areas`, so "Plan a trip here" knows it.
 */
export type GuideLand = {
  /** Our name for it, as in `destinations`. */
  name: string;
  /** Its Wikivoyage article, for what holds in the whole country. */
  page: string;
  /** Its page of the UK's travel advice. */
  advice: string;
  /** Google's public holiday calendar. */
  holidays: string;
  /** Cover drawings when no photo loads. */
  cover: string;
};

/** `towns`: articles that hold the sights of an island whose own article only points to them. */
export type GuidePlace = { land: string; name: string; page: string; lat: number; lng: number; beach: boolean; towns: string[] };

export const lands: GuideLand[] = [
  { name: 'Thailand', page: 'Thailand', advice: 'thailand', holidays: 'en.th', cover: 'bangkok' },
  { name: 'Vietnam', page: 'Vietnam', advice: 'vietnam', holidays: 'en.vietnamese', cover: 'halong' },
  { name: 'Japan', page: 'Japan', advice: 'japan', holidays: 'en.japanese', cover: 'japan' },
  { name: 'Indonesia', page: 'Indonesia', advice: 'indonesia', holidays: 'en.indonesian', cover: 'bali' },
  { name: 'Malaysia', page: 'Malaysia', advice: 'malaysia', holidays: 'en.malaysia', cover: 'malaysia' },
  { name: 'Andaman', page: 'India', advice: 'india', holidays: '', cover: 'lagoon' },
  { name: 'Kerala', page: 'India', advice: 'india', holidays: '', cover: 'tea' },
  { name: 'Korea', page: 'South Korea', advice: 'south-korea', holidays: 'en.south_korea', cover: 'korea' },
  { name: 'Nepal', page: 'Nepal', advice: 'nepal', holidays: '', cover: 'nepal' },
  { name: 'Bhutan', page: 'Bhutan', advice: 'bhutan', holidays: 'en.bt', cover: 'bhutan' },
  { name: 'Philippines', page: 'Philippines', advice: 'philippines', holidays: 'en.philippines', cover: 'lagoon' },
  { name: 'Kazakhstan', page: 'Kazakhstan', advice: 'kazakhstan', holidays: 'en.kz', cover: 'kazakhstan' },
  { name: 'China', page: 'China', advice: 'china', holidays: 'en.china', cover: 'china' },
  { name: 'Georgia', page: 'Georgia (country)', advice: 'georgia', holidays: 'en.ge', cover: 'georgia' },
  { name: 'Armenia', page: 'Armenia', advice: 'armenia', holidays: 'en.am', cover: 'armenia' },
  { name: 'Azerbaijan', page: 'Azerbaijan', advice: 'azerbaijan', holidays: 'en.az', cover: 'azerbaijan' },
  { name: 'Sri Lanka', page: 'Sri Lanka', advice: 'sri-lanka', holidays: 'en.lk', cover: 'srilanka' },
];

const at = (land: string, name: string, page: string, lat: number, lng: number): GuidePlace => ({ land, name, page, lat, lng, beach: false, towns: [] });
/** People go for the sea. */
const sea = (land: string, name: string, page: string, lat: number, lng: number, ...towns: string[]): GuidePlace => ({ ...at(land, name, page, lat, lng), beach: true, towns });

export const guidePlaces: GuidePlace[] = [
  at('Thailand', 'Bangkok', 'Bangkok', 13.7563, 100.5018),
  at('Thailand', 'Ayutthaya', 'Ayutthaya', 14.3532, 100.5689),
  at('Thailand', 'Kanchanaburi', 'Kanchanaburi', 14.0228, 99.5328),
  at('Thailand', 'Chiang Mai', 'Chiang Mai', 18.7883, 98.9853),
  at('Thailand', 'Pai', 'Pai', 19.3582, 98.4405),
  sea('Thailand', 'Krabi', 'Ao Nang', 8.04, 98.82, 'Rai Leh'),
  sea('Thailand', 'Phi Phi', 'Ko Phi Phi', 7.7407, 98.7784),
  sea('Thailand', 'Phuket', 'Phuket', 7.8804, 98.35, 'Phuket Town', 'Patong', 'Kata', 'Karon'),
  sea('Thailand', 'Koh Lanta', 'Ko Lanta', 7.595, 99.05),
  sea('Thailand', 'Koh Samui', 'Ko Samui', 9.512, 100.0136, 'Chaweng', 'Lamai', 'Bophut'),
  sea('Thailand', 'Koh Phangan', 'Ko Pha-ngan', 9.7319, 100.0136, 'Haad Rin', 'Thong Sala', 'Chalok Lam'),
  sea('Thailand', 'Koh Tao', 'Ko Tao', 10.0956, 99.8404),
  at('Vietnam', 'Hanoi', 'Hanoi', 21.0285, 105.8542),
  at('Vietnam', 'Sapa', 'Sa Pa', 22.3364, 103.8438),
  at('Vietnam', 'Ninh Binh', 'Ninh Binh', 20.2506, 105.9745),
  at('Vietnam', 'Hoi An', 'Hoi An', 15.8801, 108.338),
  sea('Vietnam', 'Da Nang', 'Da Nang', 16.0544, 108.2022),
  at('Vietnam', 'Hue', 'Hue', 16.4637, 107.5909),
  at('Vietnam', 'Ho Chi Minh City', 'Ho Chi Minh City', 10.7769, 106.7009),
  sea('Vietnam', 'Phu Quoc', 'Phu Quoc', 10.227, 103.964),
  at('Japan', 'Tokyo', 'Tokyo', 35.6812, 139.7671),
  at('Japan', 'Hakone', 'Hakone', 35.2324, 139.1069),
  at('Japan', 'Kyoto', 'Kyoto', 35.0116, 135.7681),
  at('Japan', 'Osaka', 'Osaka', 34.6937, 135.5023),
  at('Japan', 'Nara', 'Nara', 34.6851, 135.8048),
  at('Japan', 'Hiroshima', 'Hiroshima', 34.3853, 132.4553),
  at('Japan', 'Sapporo', 'Sapporo', 43.0618, 141.3545),
  at('Indonesia', 'Ubud', 'Ubud', -8.5069, 115.2625),
  sea('Indonesia', 'Seminyak', 'Seminyak', -8.6913, 115.1682),
  sea('Indonesia', 'Amed', 'Amed', -8.336, 115.65),
  sea('Indonesia', 'Nusa Penida', 'Nusa Penida', -8.7278, 115.5444),
  at('Indonesia', 'Yogyakarta', 'Yogyakarta', -7.7956, 110.3695),
  sea('Indonesia', 'Labuan Bajo', 'Labuan Bajo', -8.4964, 119.8877),
  at('Malaysia', 'Kuala Lumpur', 'Kuala Lumpur', 3.139, 101.6869),
  at('Malaysia', 'Penang', 'George Town (Malaysia)', 5.4141, 100.3288),
  sea('Malaysia', 'Langkawi', 'Langkawi', 6.35, 99.8),
  at('Malaysia', 'Malacca', 'Malacca', 2.1896, 102.2501),
  at('Malaysia', 'Cameron Highlands', 'Cameron Highlands', 4.4721, 101.3801),
  sea('Malaysia', 'Perhentian Islands', 'Perhentian Islands', 5.9039, 102.7547),
  sea('Andaman', 'Havelock', 'Havelock Island', 12.0, 92.95),
  sea('Andaman', 'Port Blair', 'Port Blair', 11.6234, 92.7265),
  at('Kerala', 'Kochi', 'Kochi', 9.9312, 76.2673),
  at('Kerala', 'Munnar', 'Munnar', 10.0889, 77.0595),
  at('Kerala', 'Alleppey', 'Alappuzha', 9.4981, 76.3388),
  sea('Kerala', 'Varkala', 'Varkala', 8.7379, 76.7163),
  at('Korea', 'Seoul', 'Seoul', 37.5665, 126.978),
  at('Korea', 'Busan', 'Busan', 35.1796, 129.0756),
  sea('Korea', 'Jeju', 'Jeju', 33.4996, 126.5312),
  at('Korea', 'Gyeongju', 'Gyeongju', 35.8562, 129.2247),
  at('Nepal', 'Kathmandu', 'Kathmandu', 27.7172, 85.324),
  at('Nepal', 'Pokhara', 'Pokhara', 28.2096, 83.9856),
  at('Bhutan', 'Paro', 'Paro', 27.4287, 89.4164),
  at('Bhutan', 'Thimphu', 'Thimphu', 27.4712, 89.6339),
  sea('Philippines', 'El Nido', 'El Nido', 11.1956, 119.4075),
  sea('Philippines', 'Coron', 'Coron', 11.9986, 120.2043),
  sea('Philippines', 'Boracay', 'Boracay', 11.9674, 121.9248),
  at('Kazakhstan', 'Almaty', 'Almaty', 43.2389, 76.8897),
  at('Kazakhstan', 'Astana', 'Astana', 51.1694, 71.4491),
  at('China', 'Beijing', 'Beijing', 39.9042, 116.4074),
  at('China', "Xi'an", "Xi'an", 34.3416, 108.9398),
  at('China', 'Shanghai', 'Shanghai', 31.2304, 121.4737),
  at('China', 'Suzhou', 'Suzhou', 31.2989, 120.5853),
  at('China', 'Hangzhou', 'Hangzhou', 30.2741, 120.1551),
  at('China', 'Guilin', 'Guilin', 25.2736, 110.29),
  at('China', 'Yangshuo', 'Yangshuo', 24.7785, 110.4966),
  at('China', 'Zhangjiajie', 'Zhangjiajie', 29.117, 110.479),
  at('China', 'Guangzhou', 'Guangzhou', 23.1291, 113.2644),
  at('China', 'Chengdu', 'Chengdu', 30.5728, 104.0668),
  at('China', 'Lijiang', 'Lijiang', 26.8721, 100.2299),
  at('Georgia', 'Tbilisi', 'Tbilisi', 41.6938, 44.8015),
  at('Georgia', 'Sighnaghi', 'Sighnaghi', 41.6186, 45.9217),
  at('Georgia', 'Telavi', 'Telavi', 41.9198, 45.4731),
  at('Georgia', 'Kazbegi', 'Kazbegi', 42.657, 44.643),
  at('Georgia', 'Mestia', 'Mestia', 43.045, 42.729),
  at('Georgia', 'Kutaisi', 'Kutaisi', 42.2679, 42.6946),
  at('Georgia', 'Batumi', 'Batumi', 41.6168, 41.6367),
  at('Georgia', 'Borjomi', 'Borjomi', 41.8389, 43.3794),
  at('Armenia', 'Yerevan', 'Yerevan', 40.1772, 44.5035),
  at('Armenia', 'Dilijan', 'Dilijan', 40.7417, 44.8636),
  at('Armenia', 'Gyumri', 'Gyumri', 40.7894, 43.8475),
  at('Armenia', 'Goris', 'Goris', 39.5111, 46.3389),
  at('Azerbaijan', 'Baku', 'Baku', 40.4093, 49.8671),
  at('Azerbaijan', 'Lankaran', 'Lankaran', 38.7536, 48.8511),
  at('Azerbaijan', 'Sheki', 'Sheki', 41.1975, 47.1706),
  at('Azerbaijan', 'Quba', 'Quba', 41.3611, 48.5126),
  at('Azerbaijan', 'Ganja', 'Ganja', 40.6828, 46.3606),
  // Bentota and Yala have short articles only. Nuwara Eliya is left out because NASA's square lies 1,200 m below the town and reads far too warm.
  at('Sri Lanka', 'Colombo', 'Colombo', 6.9271, 79.8612),
  at('Sri Lanka', 'Kandy', 'Kandy', 7.2906, 80.6337),
  at('Sri Lanka', 'Sigiriya', 'Sigiriya', 7.957, 80.7603),
  at('Sri Lanka', 'Anuradhapura', 'Anuradhapura', 8.3114, 80.4037),
  at('Sri Lanka', 'Ella', 'Ella', 6.8667, 81.0466),
  at('Sri Lanka', 'Galle', 'Galle', 6.0329, 80.2168),
  // The coasts and the north have dry months of their own, so their weather decides, not the best months of the country.
  sea('Sri Lanka', 'Mirissa', 'Mirissa', 5.9483, 80.4716),
  sea('Sri Lanka', 'Trincomalee', 'Trincomalee', 8.5874, 81.2152),
  sea('Sri Lanka', 'Arugam Bay', 'Arugam Bay', 6.8404, 81.8368),
  sea('Sri Lanka', 'Jaffna', 'Jaffna', 9.6615, 80.0255),
];

/**
 * A page for a whole island, for all of its parts that have none of their own.
 * The weekly guides do not choose from these.
 */
export type GuideIsland = GuidePlace & { parts: string[] };
export const islands: GuideIsland[] = [
  { ...sea('Indonesia', 'Bali', 'Bali', -8.42, 115.18, 'Ubud', 'Bukit Peninsula'), parts: ['Ubud', 'Sidemen', 'Canggu', 'Seminyak', 'Uluwatu', 'Amed', 'Nusa Penida'] },
  { ...sea('Indonesia', 'Lombok', 'Lombok', -8.65, 116.32, 'Kuta (Lombok)', 'Senggigi', 'Gili Islands', 'Mount Rinjani'), parts: ['Gili Trawangan', 'Kuta Lombok'] },
];

export const landOf = (name: string) => lands.find((row) => row.name === name)!;
