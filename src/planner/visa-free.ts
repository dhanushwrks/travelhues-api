/**
 * Countries Indian passport holders can visit without arranging a paid visa.
 * One place for the Home cards and for the "before you go" list of a trip.
 *
 * Every line comes from an official page in `sources`, read on `checkedOn`.
 * Countries that ask for a visa of another country first, or whose rule is
 * about to end (Malaysia, 31 December 2026), are left out. Thailand and Sri
 * Lanka have their own guides in `entry-rules.ts`; only their cards are here. Update the wiki page
 * `concepts/entry-rules.md` with any change.
 */

type Link = { label: string; url: string };

export type VisaFree = {
  /** A destination of the planner. */
  name: string;
  country: string;
  /** On the card: "No visa", or what it really is. */
  label: string;
  /** Longest stay; null when no limit is published. */
  days: number | null;
  stay: string;
  /** What to do for a longer trip. */
  over: string;
  steps: string[];
  /** What the country asks of the passport, for the passport line. Null: a voter ID works too. */
  passport: string | null;
  /** No visa, but something to get online before the trip. Shown as still to do, with this to keep. */
  before?: { title: string; sub: string; attach: string; link: Link };
  /** The six months count from the last day of the trip, not the first. */
  passportAfterStay?: true;
  arrival?: { title: string; sub: string; steps: string[]; link: Link; opensDaysBefore?: number };
  cash: [currency: string, why: string];
  sources: Link[];
  /** When this row was read, if not with the others. */
  checkedOn?: string;
};

export const visaFreeCheckedOn = '2026-12-22';

const mea: Link = { label: 'Ministry of External Affairs: visa list for Indians', url: 'https://www.mea.gov.in/vffin' };
const six = 'Counted from the day you land';

export const visaFree: VisaFree[] = [
  {
    name: 'Thailand',
    country: 'TH',
    label: 'No visa',
    days: 30,
    stay: 'Up to 30 days',
    over: 'get a visa before you fly',
    steps: ['Your passport, a return ticket and your hotel address.', 'File the free arrival card in the 3 days before you land.'],
    passport: six,
    cash: ['baht', ''],
    sources: [{ label: 'Royal Thai Embassy, New Delhi: visa exemption', url: 'https://newdelhi.thaiembassy.org/en/page/visa' }],
  },
  {
    name: 'Nepal',
    country: 'NP',
    label: 'No visa',
    days: null,
    stay: 'No limit for Indians',
    over: '',
    steps: ['By air, carry your passport or your original voter ID.', 'Aadhaar is not accepted as a travel document.', 'Children without a passport need a birth certificate or school ID, and travel with their parents.'],
    passport: null,
    cash: ['Nepali rupees', 'small shops, buses and trekking stops are cash-first.'],
    sources: [
      { label: 'Department of Immigration, Nepal', url: 'https://immigration.gov.np/eta-visa-nepal' },
      { label: 'Embassy of India, Kathmandu: travel documents', url: 'https://indembkathmandu.gov.in/valid-travel-documents' },
    ],
  },
  {
    name: 'Bhutan',
    country: 'BT',
    label: 'Permit, no visa',
    days: null,
    stay: '₹1,200 a night for each person',
    over: '',
    steps: [
      'Indians need an entry permit, not a visa. Apply online before you travel, or let your hotel or tour operator do it.',
      'You can also apply when you enter: bring a passport-size photo and expect a wait.',
      'The Sustainable Development Fee is ₹1,200 a person for each night, paid with the permit.',
      'Carry your passport or your original voter ID.',
    ],
    passport: null,
    cash: ['ngultrum', 'markets and small towns prefer cash.'],
    sources: [
      { label: 'Bhutan Department of Tourism: permits', url: 'https://bhutan.travel/visa' },
      { label: 'Bhutan Department of Tourism: fees', url: 'https://bhutan.travel/faqs' },
    ],
  },
  {
    name: 'Maldives',
    country: 'MV',
    label: 'Free visa on arrival',
    days: 30,
    stay: 'Up to 30 days',
    over: 'ask Maldives Immigration there to extend it before it runs out',
    steps: ['You get the visa when you land. It costs nothing and there is no form for it.', 'Officers can ask for your return ticket, a paid booking for your stay and proof that you can pay for the trip.'],
    passport: 'The Maldives asks for 1 month; 6 months is the safe choice',
    arrival: {
      title: 'Traveller Declaration',
      sub: 'Free, one for each traveller, children too',
      steps: ['Fill it in on the IMUGA site up to 96 hours before you land.', 'Have your passport, flight and first address ready.', 'Save the QR code here.'],
      link: { label: 'IMUGA, Traveller Declaration (official)', url: 'https://imuga.immigration.gov.mv' },
      opensDaysBefore: 4,
    },
    cash: ['rufiyaa or US dollars', 'local islands and speedboats often take cash only.'],
    sources: [{ label: 'Maldives Immigration: tourist visa', url: 'https://www.immigration.gov.mv/visa/tourist-visa' }, mea],
  },
  {
    name: 'Mauritius',
    country: 'MU',
    label: 'No visa',
    days: null,
    stay: 'Stay decided when you land',
    over: '',
    steps: ['No visa is needed. The officer decides how long you can stay, so show your return ticket and where you stay.', 'Staying for more than a month or two? Ask the Mauritius Passport and Immigration Office first.'],
    passport: six,
    arrival: {
      title: 'All in One travel form',
      sub: 'The arrival form for Mauritius',
      steps: ['Open the form on the government site before you fly, and check there how early you can fill it in.', 'Save the confirmation here.'],
      link: { label: 'Mauritius All in One travel form (official)', url: 'https://safemauritius.govmu.org' },
    },
    cash: ['Mauritian rupees', 'markets, buses and street food need cash.'],
    sources: [{ label: 'Mauritius Passport and Immigration Office: visas by country', url: 'https://passport.govmu.org/passport/wp-content/uploads/2021/03/Visa-Requirement-Country-22062022.pdf' }, mea],
  },
  {
    name: 'Philippines',
    country: 'PH',
    label: 'No visa',
    days: 14,
    stay: 'Up to 14 days, tourism only',
    over: 'get a visa before you fly: the 14 days cannot be extended',
    steps: ['Show a confirmed hotel booking, proof that you can pay for the trip, and a return or onward ticket.', 'The 14 days cannot be extended.', 'With a valid US, UK, Schengen, Japanese, Australian, Canadian or Singapore visa you can stay 30 days.'],
    passport: 'Counted from the last day of your trip',
    passportAfterStay: true,
    arrival: {
      title: 'eTravel registration',
      sub: 'Free, on the government site',
      steps: ['Register on etravel.gov.ph before you fly. It is free: ignore sites that charge.', 'Check there how early you can do it, and save the QR code here.'],
      link: { label: 'Philippines eTravel (official, free)', url: 'https://etravel.gov.ph' },
    },
    cash: ['pesos', 'boats, tricycles and small islands are cash-first.'],
    sources: [mea],
  },
  {
    name: 'Kazakhstan',
    country: 'KZ',
    label: 'No visa',
    days: 14,
    stay: 'Up to 14 days at a time',
    over: 'get a visa before you fly',
    steps: ['Up to 14 days in a row, and no more than 42 days in any 180.', 'Carry your passport, return ticket and hotel address.'],
    passport: six,
    cash: ['tenge', 'bazaars and village stays need cash.'],
    sources: [{ label: 'Embassy of India, Astana: visa-free travel', url: 'https://www.indembastana.gov.in/page/kazakhstan-introduced-visa-free-travel-for-citizens-of-india-for-up-to-14-days/' }, mea],
  },
  {
    name: 'Fiji',
    country: 'FJ',
    label: 'No visa',
    days: 120,
    stay: 'Up to 4 months',
    over: 'ask Fiji Immigration before you fly',
    steps: ['You get a visitor permit when you land.', 'Carry your return ticket, where you stay and a bank statement.', 'Changing planes on the way? Check if that country asks for a transit visa.'],
    passport: six,
    cash: ['Fijian dollars', 'villages, buses and small islands need cash.'],
    sources: [{ label: 'Fiji Ministry of Foreign Affairs: visa-exempt countries', url: 'https://www.foreignaffairs.gov.fj/?p=37132' }, mea],
  },
  {
    name: 'Hong Kong',
    country: 'HK',
    label: 'Free online registration',
    days: 14,
    stay: 'Up to 14 days each visit',
    over: 'get a visa from Hong Kong Immigration before you fly',
    steps: [
      'Indians need no visa, but every traveller registers online before they arrive. It is free and the answer comes at once.',
      'Write everything exactly as it is in the passport: the registration works only with that passport.',
      'Print the slip on white A4 paper and sign it. A parent signs for a child under 16.',
      'It is good for six months and more than one visit, up to 14 days each.',
      'Not accepted? Then you need a visa, which takes about 4 weeks.',
      'Only changing planes, without leaving the transit area? Then you do not need it.',
    ],
    passport: 'Hong Kong asks for 6 months when you register',
    before: {
      title: 'Hong Kong registration',
      sub: 'Free and online, before you travel',
      attach: 'Notification slip',
      link: { label: 'Pre-arrival registration for Indian nationals (official, free)', url: 'https://www.gov.hk/en/apps/immdes2indianparreg.htm' },
    },
    cash: ['Hong Kong dollars', 'street food, markets and topping up an Octopus card need cash.'],
    sources: [{ label: 'Hong Kong Immigration: registration for Indian nationals', url: 'https://www.immd.gov.hk/eng/services/visas/pre-arrival_registration_for_indian_nationals.html' }],
  },
  {
    name: 'Macao',
    country: 'MO',
    label: 'No visa',
    days: 30,
    stay: 'Up to 30 days',
    over: 'ask Macao immigration before you fly',
    steps: ['Officers can ask for a return ticket and proof of money: MOP 5,000 for up to 7 days, MOP 10,000 for 8 to 14 days.', 'Going through Hong Kong? It has its own rule: Indians register online before they arrive.'],
    passport: 'Macao asks for 90 days after the end of your stay; 6 months is the safe choice',
    cash: ['patacas', 'small shops and buses need cash.'],
    sources: [{ label: 'Macao Government: entry of non-residents', url: 'https://www.gov.mo/en/services/ps-1474/ps-1474b/' }, mea],
  },
  {
    name: 'Sri Lanka',
    country: 'LK',
    label: 'Free ETA online',
    days: 30,
    stay: 'Up to 30 days',
    over: 'pay to extend the ETA online or at the immigration office there',
    steps: ['Apply for the ETA on eta.gov.lk before you travel. It is free for Indian tourists.', 'You can leave and come back once, within the same 30 days.', 'Carry your passport, return ticket and hotel address.'],
    passport: six,
    cash: ['Sri Lankan rupees', 'buses, tuk-tuks, markets and small guest houses need cash.'],
    sources: [{ label: 'Sri Lanka ETA (official)', url: 'https://www.eta.gov.lk/slvisa/' }, { label: 'Sri Lanka immigration: free ETA for 40 countries', url: 'https://www.immigration.gov.lk/pages_e.php?id=60' }],
    checkedOn: '2026-12-28',
  },
];

/** For the Home card of a destination; null when Indians need a visa there. */
export function visaFreeCard(name: string) {
  const row = visaFree.find((item) => item.name === name);
  if (!row) return null;
  return { label: row.label, days: row.days, stay: row.stay, steps: row.steps, sources: row.sources, checkedOn: row.checkedOn ?? visaFreeCheckedOn };
}
