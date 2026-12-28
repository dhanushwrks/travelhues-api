/**
 * Who to call when something goes wrong, per country. Never from the AI, and
 * nothing here is guessed: the emergency numbers are from the UK government's
 * travel advice, the missions from their own sites or, where those could not be
 * read, from the list of India's Ministry of External Affairs. A country we
 * hold no numbers for says so.
 *
 * Check it again when the date is half a year old, and change `checkedOn` then.
 */
export type HelpNumber = { label: string; number: string; note?: string };
/** An embassy or consulate of India. `lat`, `lng`: the city it is in, to show the nearest first. */
export type Mission = { name: string; phones: HelpNumber[]; address: string; mapUrl: string; lat: number; lng: number };
export type CountryHelp = { country: string; countryName: string; numbers: HelpNumber[]; missions: Mission[]; checkedOn: string; sources: { label: string; url: string }[] };

export const helpCheckedOn = '2026-12-24';
const missionList = { label: 'Ministry of External Affairs: emergency numbers of Indian missions', url: 'https://www.mea.gov.in/emergency-no-missionspost' };

const all = (number: string): HelpNumber[] => [{ label: 'Ambulance, fire and police', number }];
const three = (ambulance: string, fire: string, police: string): HelpNumber[] => [
  { label: 'Ambulance', number: ambulance },
  { label: 'Police', number: police },
  { label: 'Fire', number: fire },
];
const tourist = (number: string, note?: string): HelpNumber => ({ label: 'Tourist police', number, ...(note ? { note } : {}) });

/** `advice`: the name of the country in the address of its page on gov.uk. */
const byCountry: Record<string, { advice: string; numbers: HelpNumber[] }> = {
  TH: { advice: 'thailand', numbers: [...three('1669', '199', '191'), tourist('1155')] },
  ID: { advice: 'indonesia', numbers: three('118', '112', '110') },
  MY: { advice: 'malaysia', numbers: [{ label: 'Ambulance and police', number: '999' }, { label: 'Ambulance from a mobile', number: '112' }, { label: 'Fire', number: '994' }] },
  VN: { advice: 'vietnam', numbers: [...three('115', '114', '113').map((row) => ({ ...row, note: 'Vietnamese only. Ask someone near you to speak' })), { label: 'Search and rescue', number: '112' }] },
  JP: { advice: 'japan', numbers: [{ label: 'Ambulance and fire', number: '119' }, { label: 'Police', number: '110' }] },
  KR: { advice: 'south-korea', numbers: [{ label: 'Ambulance and fire', number: '119' }, { label: 'Police', number: '112' }, { label: 'Travel hotline, in English', number: '1330', note: 'Can interpret on a call, 7:00 to midnight' }] },
  NP: { advice: 'nepal', numbers: [...three('102', '101', '100'), tourist('1144', 'Good English')] },
  BT: { advice: 'bhutan', numbers: three('112', '110', '113') },
  MV: { advice: 'maldives', numbers: three('102', '118', '119') },
  MU: { advice: 'mauritius', numbers: [...three('114', '115', '112'), { label: 'Any emergency, tourist police too', number: '999' }] },
  PH: { advice: 'philippines', numbers: all('911') },
  KZ: { advice: 'kazakhstan', numbers: [...three('103', '101', '102'), { label: 'Rescue service', number: '112' }] },
  FJ: { advice: 'fiji', numbers: [...all('911'), { label: 'Fire', number: '910' }] },
  HK: { advice: 'hong-kong', numbers: all('999') },
  MO: { advice: 'macao', numbers: all('999') },
  IN: { advice: 'india', numbers: [...all('112'), { label: 'Tourist helpline', number: '1363', note: 'Day and night, in 12 languages' }] },
  SG: { advice: 'singapore', numbers: [{ label: 'Ambulance and fire', number: '995' }, { label: 'Police', number: '999' }] },
  AE: { advice: 'united-arab-emirates', numbers: three('998', '997', '999') },
  LK: { advice: 'sri-lanka', numbers: [{ label: 'Ambulance', number: '1990' }, { label: 'Police', number: '119' }, { label: 'Fire and rescue', number: '111' }, tourist('0112421052')] },
  US: { advice: 'usa', numbers: all('911') },
  CA: { advice: 'canada', numbers: all('911') },
  AU: { advice: 'australia', numbers: all('000') },
  NZ: { advice: 'new-zealand', numbers: all('111') },
  QA: { advice: 'qatar', numbers: all('999') },
  OM: { advice: 'oman', numbers: all('9999') },
  BH: { advice: 'bahrain', numbers: all('999') },
  SA: { advice: 'saudi-arabia', numbers: [...all('911'), { label: 'Without a Saudi SIM', number: '112' }] },
  EG: { advice: 'egypt', numbers: [...three('123', '180', '122'), tourist('126')] },
  TR: { advice: 'turkey', numbers: all('112') },
  KH: { advice: 'cambodia', numbers: three('119', '118', '117') },
  LA: { advice: 'laos', numbers: three('1195', '1190', '1191') },
  GE: { advice: 'georgia', numbers: all('112') },
  AZ: { advice: 'azerbaijan', numbers: three('103', '101', '102') },
  UZ: { advice: 'uzbekistan', numbers: [...all('112'), ...three('103', '101', '102')] },
  AM: { advice: 'armenia', numbers: [{ label: 'Any emergency', number: '911' }] },
  KE: { advice: 'kenya', numbers: all('999') },
  TZ: { advice: 'tanzania', numbers: all('112') },
  ZA: { advice: 'south-africa', numbers: [{ label: 'Any emergency, from a mobile', number: '112' }, { label: 'Ambulance and fire', number: '10177' }, { label: 'Police', number: '10111' }] },
  CN: { advice: 'china', numbers: three('120', '119', '110') },
  TW: { advice: 'taiwan', numbers: [{ label: 'Ambulance and fire', number: '119' }, { label: 'Police', number: '110' }] },
  RU: { advice: 'russia', numbers: all('112') },
};

const emergency = (number: string, note?: string): HelpNumber => ({ label: 'Emergency', number, ...(note ? { note } : {}) });
const office = (number: string): HelpNumber => ({ label: 'Office hours', number });
const mission = (name: string, address: string, lat: number, lng: number, ...phones: HelpNumber[]): Mission => ({
  name,
  address,
  lat,
  lng,
  phones,
  mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([name, address].filter(Boolean).join(', '))}`,
});

/** `site`: where the number was read. Without one it is from the ministry's list. */
const missions: Record<string, { site?: { label: string; url: string }; rows: Mission[] }> = {
  TH: {
    site: { label: 'Embassy of India, Bangkok', url: 'https://embassyofindiabangkok.gov.in/' },
    rows: [
      mission('Embassy of India, Bangkok', '46 Prasarnmitr, Sukhumvit Soi 23, Bangkok 10110', 13.75, 100.5, emergency('+66618819218', 'Day and night')),
      mission('Consulate General of India, Chiang Mai', '', 18.79, 98.98, emergency('+66812876117'), { label: 'Second number', number: '+66932693346' }),
    ],
  },
  ID: {
    rows: [
      mission('Embassy of India, Jakarta', 'Gama Tower, Jl. HR Rasuna Said Kav. C22, South Jakarta 12940', -6.2, 106.82, emergency('+62816774883'), office('+62215256094')),
      mission('Consulate General of India, Bali', 'Jalan Raya Puputan 163, Renon, Denpasar 80235', -8.67, 115.22, emergency('+628158889107')),
    ],
  },
  MY: {
    site: { label: 'High Commission of India, Kuala Lumpur', url: 'https://www.hcikl.gov.in/' },
    rows: [mission('High Commission of India, Kuala Lumpur', 'Level 1, Wisma HRIH Lotus, 442 Jalan Pahang, Setapak, 53000 Kuala Lumpur', 3.14, 101.69, emergency('+60126020360', 'They ask for a short WhatsApp message first'), office('+60340240990'))],
  },
  VN: {
    site: { label: 'Embassy of India, Hanoi', url: 'https://www.indembassyhanoi.gov.in/page/contact-us/' },
    rows: [
      mission('Embassy of India, Hanoi', '58-60 Tran Hung Dao Street, Cua Nam Ward, Hanoi', 21.03, 105.85, emergency('+84913089165', 'Lost passport, illness or a death'), office('+842436330536')),
      mission('Consulate General of India, Ho Chi Minh City', '', 10.78, 106.7, emergency('+84917180776'), office('+842837442400')),
    ],
  },
  JP: {
    site: { label: 'Embassy of India, Tokyo', url: 'https://www.indembassy-tokyo.gov.in/' },
    rows: [
      mission('Embassy of India, Tokyo', '2-2-11 Kudan-Minami, Chiyoda-ku, Tokyo 102-0074', 35.68, 139.76, emergency('+818033015242', 'Day and night, calls and WhatsApp'), office('+81332622397')),
      mission('Consulate General of India, Osaka-Kobe', '10th Floor, HF Sakaisuji Honmachi Building, 1-9-26 Kyutaromachi, Chuo-ku, Osaka 541-0056', 34.69, 135.5, emergency('+818088052207'), office('+81662617299')),
    ],
  },
  KR: {
    site: { label: 'Embassy of India, Seoul', url: 'https://www.indembassyseoul.gov.in/pages/NjE,' },
    rows: [mission('Embassy of India, Seoul', '101 Dokseodang-ro, Yongsan-gu, Seoul 04419', 37.57, 126.98, emergency('+821093564188', 'After office hours and on holidays'), office('+8227924257'))],
  },
  NP: { rows: [mission('Embassy of India, Kathmandu', '336 Kapurdhara Marg, Kathmandu 44600', 27.72, 85.32, emergency('+9779851155007'), { label: 'Second number', number: '+9779851107021' })] },
  BT: {
    site: { label: 'Embassy of India, Thimphu', url: 'https://www.indembthimphu.gov.in/' },
    rows: [
      mission('Embassy of India, Thimphu', 'Jungshina, Thimphu', 27.47, 89.64, emergency('+97517128429', 'Day and night'), { label: 'Second number', number: '+9752322162' }),
      mission('Consulate General of India, Phuentsholing', '', 26.86, 89.39, emergency('+97517161137'), office('+9755252635')),
    ],
  },
  MV: { rows: [mission("High Commission of India, Male'", 'Lot 11499, Hithigas Magu, Goalhi 4, Hulhumale Phase 1', 4.21, 73.54, emergency('+9607361452'), office('+9604004176'))] },
  MU: { rows: [mission('High Commission of India, Port Louis', 'Plot 65-C, Ebene Cybercity', -20.24, 57.49, emergency('+23052510582'), { label: 'Second number', number: '+23059448209' })] },
  PH: {
    site: { label: 'Embassy of India, Manila', url: 'https://www.eoimanila.gov.in/contact-us' },
    rows: [mission('Embassy of India, Manila', '2190 Paraiso Street, Dasmarinas Village, Makati, Metro Manila', 14.56, 121.03, emergency('+639477836524'), { label: 'Second number', number: '+639171086301' }, office('+63288430101'))],
  },
  KZ: {
    site: { label: 'Embassy of India, Astana', url: 'https://www.indembastana.gov.in/page/contact-us/' },
    rows: [
      mission('Embassy of India, Astana', '9th Floor, BC Presidential Plaza, 62A Kosmonavtov Street, Astana', 51.13, 71.43, emergency('+77012207606'), office('+77172925700')),
      mission('Representative Office of India, Almaty', '48 Iskenderov Street, Medeu District, Almaty 050059', 43.24, 76.95, emergency('+77057548329', 'Leave a WhatsApp message if nobody answers'), office('+77272623214')),
    ],
  },
  CN: {
    site: { label: 'Embassy of India, Beijing', url: 'https://www.eoibeijing.gov.in/page/contact-us/' },
    rows: [
      mission('Embassy of India, Beijing', 'Chaoyang, Beijing 100125', 39.9, 116.41, emergency('+8618514284905', 'After office hours and on holidays'), office('+861085312559')),
      mission('Consulate General of India, Shanghai', 'Tower B, 6th Floor, Dawning Centre, 500 Hongbaoshi Road, Shanghai 201103', 31.23, 121.47, emergency('+8618930314575', 'After office hours and on holidays'), office('+862162758882')),
      mission('Consulate General of India, Guangzhou', 'Units 1401-1404, 14th Floor, HNA Tower, 8 Linhe Zhong Road, Tianhe, Guangzhou 510610', 23.13, 113.26, emergency('+8618924181065'), office('+862085501501')),
    ],
  },
  AM: { site: { label: 'Embassy of India, Yerevan', url: 'https://eoiyerevan.gov.in/' }, rows: [mission('Embassy of India, Yerevan', '50/2 India Street, Yerevan 0015', 40.18, 44.51, emergency('+37455009118'), office('+37410539173'))] },
  AZ: { site: { label: 'Embassy of India, Baku', url: 'https://www.indianembassybaku.gov.in/page/contact-us/' }, rows: [mission('Embassy of India, Baku', '6A Olimpia Street, Narimanov District, Baku AZ1072', 40.41, 49.87, emergency('+994512071621'), office('+994125646344'))] },
  LK: {
    site: { label: 'High Commission of India, Colombo', url: 'https://www.hcicolombo.gov.in/page/contact-us/' },
    rows: [
      mission('High Commission of India, Colombo', '36-38 Galle Road, Colombo 3', 6.92, 79.85, emergency('+94773727832', 'After office hours'), office('+94112327587')),
      mission('Assistant High Commission of India, Kandy', '42 Hilpankandura Mawatha, Ampitiya Road, Kandy', 7.29, 80.64, emergency('+94703619833', 'Day and night on WhatsApp'), office('+94812222652')),
      mission('Consulate General of India, Jaffna', '14 Maruthady Lane, Nallur, Jaffna', 9.67, 80.02, emergency('+94773238986', 'After office hours and on holidays'), office('+94212220504')),
      mission('Consulate General of India, Hambantota', '107 B New Road, Hambantota', 6.12, 81.12, emergency('+94777901513'), office('+94472222500')),
    ],
  },
  FJ: { site: { label: 'High Commission of India, Suva', url: 'https://www.indiainfiji.gov.in/page/contact-us/' }, rows: [mission('High Commission of India, Suva', 'LICI Building, Level 5 and 7, Butt Street, Suva', -18.14, 178.44, emergency('+6799921474'), office('+6793301125'))] },
  HK: { site: { label: 'Consulate General of India, Hong Kong', url: 'https://cgihk.gov.in/' }, rows: [mission('Consulate General of India, Hong Kong', 'Unit A, 16th Floor, United Centre, 95 Queensway, Admiralty', 22.28, 114.17, emergency('+85290771083', 'Day and night'), office('+85239709900'))] },
};
missions.MO = missions.HK;

/** One number works in the whole European Union, and in the rest of Schengen. */
const eu = { label: 'European Union: 112', url: 'https://digital-strategy.ec.europa.eu/en/policies/112' };

export function helpFor(country: string, countryName: string, passport: string, schengen: boolean): CountryHelp {
  const local = byCountry[country];
  const abroad = passport === 'IN' && country !== 'IN';
  const posts = abroad ? missions[country] : undefined;
  return {
    country,
    countryName,
    numbers: local?.numbers ?? (schengen ? all('112') : []),
    missions: posts?.rows ?? [],
    checkedOn: helpCheckedOn,
    sources: [
      ...(local ? [{ label: `UK government travel advice: ${countryName}`, url: `https://www.gov.uk/foreign-travel-advice/${local.advice}/${country === 'IN' ? 'health' : 'getting-help'}` }] : schengen ? [eu] : []),
      ...(country === 'IN' ? [{ label: 'Ministry of Tourism: 1363', url: 'https://tourism.gov.in/' }] : []),
      ...(posts?.site ? [posts.site] : []),
      ...(abroad ? [missionList] : []),
    ],
  };
}

/** For the test that looks at every number. */
export const everyHelp = Object.keys(byCountry).map((code) => helpFor(code, code, 'IN', false));
