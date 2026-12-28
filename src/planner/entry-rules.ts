/**
 * Entry requirements and the "before you go" list, per destination country
 * and passport. Rules live in code so a correction reaches every plan at
 * once; plans only store which checks are done (`trip_plan_checks.key`).
 *
 * Keep `checkedOn` and the sources current. When a rule changes, update the
 * text, the date and the wiki page `concepts/entry-rules.md`.
 */

import { otherCountries, ourName, schengen } from './country-names.js';
import { localApps, type LocalApp } from './local-apps.js';
import { areaNamed, areas } from './planner.areas.js';
import { visaFree, visaFreeCheckedOn, type VisaFree } from './visa-free.js';

export type EntryLink = { label: string; url: string };

export type EntryRule = {
  key: string;
  title: string;
  sub: string;
  steps: string[];
  links: EntryLink[];
  /** Shown first and flagged until done. */
  urgent: boolean;
  /** Days before the first day of the trip that the step opens (e.g. TDAC: 3). */
  opensDaysBefore?: number;
  /** Days before the first day of the trip that it must be done by. */
  dueDaysBefore?: number;
  /** Optional, not an entry requirement. */
  optional?: boolean;
  /** What to keep with this line, e.g. "Visa or e-visa". Empty: nothing to attach. */
  attach?: string;
  /** No visa for a short stay: a document is only asked for on a longer trip. */
  visaFree?: boolean;
  /** One of these is good for every visit, so coming back needs no second one. */
  everyVisit?: boolean;
  /** Ways to settle it, for lines where people do different things. */
  choices?: Choice[];
  /** Only for trips that go to one of these places. */
  places?: string[];
  /** What to install. The steps say the same for apps from before this. */
  apps?: LocalApp[];
};

/** `keeps`: attaching a document means this one. */
export type Choice = { key: string; label: string; sub: string; keeps?: boolean };

export type EntryGuide = {
  country: string;
  countryName: string;
  passport: string;
  /** Short answer for the visa sheet, e.g. "No visa for up to 30 days". */
  headline: string;
  summary: string;
  maxVisaFreeDays: number | null;
  /** The longest stay the visa line covers, and what to do for a longer trip. */
  stay?: { days: number; over: string };
  /** The six months of the passport line count from the last day of the trip. */
  passportAfterStay?: boolean;
  checkedOn: string;
  sources: EntryLink[];
  /** True when we hold rules written for this passport; false means general advice and official links. */
  specific: boolean;
  rules: EntryRule[];
};

/** Destination names used by the planner, mapped to ISO country codes. */
export const destinationCountry: Record<string, string> = {
  ...otherCountries,
  Thailand: 'TH',
  Vietnam: 'VN',
  Japan: 'JP',
  Bali: 'ID',
  Indonesia: 'ID',
  Malaysia: 'MY',
  Korea: 'KR',
  'South Korea': 'KR',
  Andaman: 'IN',
  Kerala: 'IN',
  ...Object.fromEntries(visaFree.map((row) => [row.name, row.country])),
};

const countryNames: Record<string, string> = { ...Object.fromEntries(Object.entries(otherCountries).reverse().map(([name, code]) => [code, name])), TH: 'Thailand', VN: 'Vietnam', JP: 'Japan', ID: 'Indonesia', MY: 'Malaysia', KR: 'South Korea', IN: 'India', ...Object.fromEntries(visaFree.map((row) => [row.country, row.name])) };

const TH_SOURCES: EntryLink[] = [
  { label: 'Royal Thai Embassy, New Delhi: visa exemption', url: 'https://newdelhi.thaiembassy.org/en/page/visa' },
  { label: 'Thailand Digital Arrival Card (official, free)', url: 'https://tdac.immigration.go.th' },
  { label: 'Thai e-Visa (official)', url: 'https://www.thaievisa.go.th' },
];

const insurance: EntryRule = {
  key: 'insurance',
  title: 'Travel insurance',
  sub: 'Not required to enter, but hospital bills abroad are expensive',
  steps: [
    'Pick a plan that covers medical care and evacuation for every traveller.',
    'Add adventure cover if you plan to dive, ride a scooter or trek.',
    'Keep the policy PDF here, with the emergency number on it.',
  ],
  links: [],
  urgent: false,
  optional: true,
  attach: 'Policy',
  choices: [
    { key: 'have', label: 'I have it', sub: 'Add the policy PDF or its link', keeps: true },
    { key: 'skip', label: 'Go without', sub: 'You pay any hospital bill yourself' },
  ],
};

// The key is older than the split from the eSIM below; plans have it saved as done.
function money(currency: string, cash: string): EntryRule {
  return {
    key: 'money-sim',
    title: 'Money for the trip',
    sub: `Some ${currency} in cash for small places, a card for the rest`,
    steps: [`Carry some cash in ${currency}: ${cash}`, 'Tell your bank you are travelling, or carry a forex card.'],
    links: [],
    urgent: false,
    optional: true,
    attach: 'Forex order',
    choices: [
      { key: 'ordered', label: 'Ordered forex', sub: 'Cash or a card is on its way', keeps: true },
      { key: 'card', label: 'I have a card', sub: 'A forex or travel card that works abroad' },
      { key: 'there', label: 'Get cash there', sub: 'From an ATM or a money changer' },
    ],
  };
}

const esim: EntryRule = {
  key: 'esim',
  title: 'Internet on your phone',
  sub: 'An eSIM works as soon as you land',
  steps: [
    'Check that your phone takes an eSIM: dial *#06# and look for an EID number.',
    'Install it at home on Wi-Fi, and switch it on when you land.',
    'No eSIM on your phone? Buy a tourist SIM at the airport with your passport.',
  ],
  links: [],
  urgent: false,
  optional: true,
  attach: 'eSIM QR code',
  choices: [
    { key: 'esim', label: 'I have an eSIM', sub: 'Keep its QR code here', keeps: true },
    { key: 'roaming', label: 'Recharged roaming', sub: 'An international pack on my own number' },
    { key: 'airport', label: 'Buy at the airport', sub: 'A tourist SIM after landing' },
  ],
};

const seva: EntryLink = { label: 'Passport Seva', url: 'https://www.passportindia.gov.in' };

function passportRule(countryName: string, link: EntryLink[] = [seva]): EntryRule {
  return {
    key: 'passport',
    title: 'Passport valid for 6 months',
    sub: `Counted from the day you land in ${countryName}`,
    steps: ["Add every traveller, children included, and we check each passport against your dates.", 'If one expires within 6 months of landing, renew it before you book flights.'],
    links: link,
    urgent: true,
    dueDaysBefore: 30,
  };
}

/** Worked out from the trip itself; see `beforeYouGo` in planner.service.ts. */
const flights: EntryRule = {
  key: 'flights',
  title: 'Flight tickets',
  sub: 'Immigration can ask for your ticket home',
  steps: ['Book there and back: officers can ask how you are leaving.', 'Add the tickets to this trip, and keep a copy on your phone.'],
  links: [],
  urgent: false,
  attach: 'Ticket',
};
const firstStay: EntryRule = {
  key: 'stay',
  title: 'A place to stay',
  sub: 'You need the first address for the arrival card',
  steps: ['Book at least your first nights: the arrival card and the officer ask for the address.', 'Add the booking to this trip so everyone has it.'],
  links: [],
  urgent: false,
  attach: 'Booking',
};
const booked = [flights, firstStay];
/** For a country without an arrival card to write the address on. */
const firstStayNoCard: EntryRule = { ...firstStay, sub: 'Officers can ask where you are staying', steps: ['Book at least your first nights and keep the address with you.', 'Add the booking to this trip so everyone has it.'] };

const thailandForIndia: EntryGuide = {
  country: 'TH',
  countryName: 'Thailand',
  passport: 'IN',
  headline: 'No visa for up to 30 days',
  summary:
    'Indian passport holders can visit Thailand for tourism without a visa for up to 30 days (from 15 September 2026; it was 60 days before). Every traveller also files a free Thailand Digital Arrival Card in the 3 days before landing.',
  maxVisaFreeDays: 30,
  stay: { days: 30, over: 'apply for an e-Visa' },
  checkedOn: '2026-12-21',
  sources: TH_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Visa-free for up to 30 days',
      visaFree: true,
      sub: 'Tourism stays of 30 days or less need no visa',
      steps: [
        'Make sure your whole stay in Thailand is 30 days or less.',
        'Staying longer? Apply for a tourist e-Visa on the official Thai e-Visa site before you fly. Allow a few weeks.',
        'An extension of up to 30 more days can be asked for at an immigration office in Thailand; it is at the officer\'s discretion.',
      ],
      links: [TH_SOURCES[0], TH_SOURCES[2]],
      urgent: true,
      attach: 'Visa or e-visa',
    },
    passportRule('Thailand'),
    {
      key: 'tdac',
      title: 'Thailand Digital Arrival Card',
      sub: 'Free, one per traveller, filed in the 3 days before you land',
      steps: [
        'Open tdac.immigration.go.th up to 3 days before your arrival date. It is free: ignore sites that charge.',
        'Fill one card for every traveller, children and infants included.',
        'Have your passport, the flight that lands in Thailand and the address of your first stay ready.',
        'Save the confirmation email or QR code. Immigration may ask for it.',
        'Leaving and coming back? File a new card for each entry.',
      ],
      links: [TH_SOURCES[1]],
      urgent: true,
      opensDaysBefore: 3,
      dueDaysBefore: 0,
      attach: 'Arrival card',
    },
    {
      key: 'funds',
      title: 'Proof of funds',
      sub: '20,000 baht per person or 40,000 baht per family may be asked for',
      steps: [
        'Officers can ask to see that you can pay for your stay.',
        'Carry some cash, a card, or a recent bank statement on your phone.',
      ],
      links: [TH_SOURCES[0]],
      urgent: false,
      attach: 'Bank statement',
    },
    ...booked,
    insurance,
    money('baht', 'street food, markets, tuk-tuks and boats are cash-first.'),
    esim,
  ],
};

const ID_SOURCES: EntryLink[] = [
  { label: 'Indonesia e-Visa (official)', url: 'https://evisa.imigrasi.go.id' },
  { label: 'All Indonesia arrival card (official, free)', url: 'https://allindonesia.imigrasi.go.id' },
  { label: 'Love Bali: tourist levy (official)', url: 'https://lovebali.baliprov.go.id' },
];
const baliPlaces = ['Bali', ...areas.Bali.map((row) => row.name)];

const indonesiaForIndia: EntryGuide = {
  country: 'ID',
  countryName: 'Indonesia',
  passport: 'IN',
  headline: 'Visa online or on arrival, 30 days',
  summary:
    'Indian passport holders need a visa for Indonesia. The e-VOA costs IDR 500,000 a person, covers 30 days and is done online from 14 days before you travel; the same visa is sold at the main airports. Every traveller also files the free All Indonesia arrival card, and Bali charges visitors a levy of IDR 150,000.',
  maxVisaFreeDays: null,
  stay: { days: 30, over: 'extend the visa at an immigration office there, or pick a longer one' },
  checkedOn: '2026-12-22',
  sources: ID_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Visa on arrival, bought online',
      sub: 'IDR 500,000 a person, 30 days, children too',
      steps: [
        'Apply on evisa.imigrasi.go.id from 14 days to 48 hours before you travel.',
        'You need the passport photo page, a passport photo, an email address and a card that works abroad.',
        'Each traveller needs their own, babies included. The details must match the passport exactly: a wrong one is not refunded.',
        'Save it here and keep a copy on your phone. It is for one entry.',
        'Not done in time? You can buy the visa on arrival at the main airports. Expect a queue.',
        'Many lookalike sites charge extra. The official address ends in imigrasi.go.id.',
      ],
      links: [ID_SOURCES[0]],
      urgent: true,
      opensDaysBefore: 14,
      dueDaysBefore: 2,
      attach: 'Visa or e-visa',
    },
    passportRule('Indonesia'),
    {
      key: 'arrival-card',
      title: 'All Indonesia arrival card',
      sub: 'Free, filed in the 3 days before you land',
      steps: [
        'Open allindonesia.imigrasi.go.id or the All Indonesia app up to 3 days before you arrive. It is free: ignore sites that charge.',
        'It covers immigration, customs and health in one form. Families can file as a group.',
        'Have your passports, the flight and your first address ready.',
        'Save the QR code and show it when you land.',
      ],
      links: [ID_SOURCES[1]],
      urgent: true,
      opensDaysBefore: 3,
      dueDaysBefore: 0,
      attach: 'Arrival card QR code',
    },
    {
      key: 'bali-levy',
      title: 'Bali tourist levy',
      sub: 'IDR 150,000 a person, once a trip',
      steps: ['Pay on lovebali.baliprov.go.id before you fly, by card. You can also pay at the airport in Bali, without cash.', 'Save the voucher with the QR code: it can be checked at sights.'],
      links: [ID_SOURCES[2]],
      urgent: false,
      dueDaysBefore: 1,
      attach: 'Levy voucher',
      places: baliPlaces,
    },
    ...booked,
    insurance,
    money('rupiah', 'warungs, markets, parking and temple gates are cash-first.'),
    esim,
  ],
};

const MY_SOURCES: EntryLink[] = [
  { label: 'High Commission of Malaysia, New Delhi', url: 'https://www.kln.gov.my/web/ind_new-delhi/requirement_foreigner' },
  { label: 'Malaysia eVISA (official)', url: 'https://malaysiavisa.imi.gov.my' },
  { label: 'Malaysia arrival card, MDAC (official)', url: 'https://imigresen-online.imi.gov.my/mdac/main' },
  { label: 'Immigration Department of Malaysia', url: 'https://www.imi.gov.my' },
];
/** Indian passports need a visa for Malaysia from this day. */
const malaysiaVisaFrom = '2027-01-01';

function malaysiaForIndia(landing: string): EntryGuide {
  const free = !!landing && landing < malaysiaVisaFrom;
  const visa: EntryRule = free
    ? {
        key: 'visa',
        title: 'Visa-free for up to 30 days',
        visaFree: true,
        sub: 'Only for landing by 31 December 2026',
        steps: ['You need no visa when you land by 31 December 2026 and stay 30 days or less.', 'Any delay into January means you need an eVISA first.', 'Staying past 31 December? We found no official word on that, so ask the High Commission before you fly.'],
        links: [MY_SOURCES[0]],
        urgent: true,
        attach: 'Visa or e-visa',
      }
    : {
        key: 'visa',
        title: 'Malaysia eVISA',
        sub: 'Needed from 1 January 2027, up to 30 days',
        steps: [
          'Apply on malaysiavisa.imi.gov.my from outside Malaysia. Allow two weeks: the High Commission asks for at least 7 working days before you leave.',
          'You need the passport, a photo, your return ticket and your hotel booking.',
          'There is a processing fee of RM 105 on top of the visa fee. Neither is refunded.',
          'Save it here and print it on A4 paper: you show the paper copy when you enter.',
        ],
        links: [MY_SOURCES[1], MY_SOURCES[0]],
        urgent: true,
        opensDaysBefore: 60,
        dueDaysBefore: 14,
        attach: 'Visa or e-visa',
      };
  return {
    country: 'MY',
    countryName: 'Malaysia',
    passport: 'IN',
    headline: free ? 'No visa for up to 30 days' : 'eVISA needed from 1 January 2027',
    summary: free
      ? 'Indian passport holders who land by 31 December 2026 can visit Malaysia without a visa for up to 30 days. From 1 January 2027 everyone needs an eVISA. Every traveller also files the Malaysia Digital Arrival Card in the 3 days before landing.'
      : 'From 1 January 2027 Indian passport holders need an eVISA before travelling to Malaysia; visa-free visits end on 31 December 2026. Every traveller also files the Malaysia Digital Arrival Card in the 3 days before landing.',
    maxVisaFreeDays: free ? 30 : null,
    stay: { days: 30, over: 'ask the High Commission which visa you need' },
    checkedOn: '2026-12-22',
    sources: MY_SOURCES,
    specific: true,
    rules: [
      visa,
      passportRule('Malaysia'),
      {
        key: 'arrival-card',
        title: 'Malaysia Digital Arrival Card',
        sub: 'One per traveller, filed in the 3 days before you land',
        steps: [
          'Fill it in up to 3 days before you arrive, for every traveller, children included.',
          ...(free ? [] : ['From 1 January 2027 it moves to the MyNIISe app and the NIISe portal, with a short health declaration. Start from the Immigration Department site to find the right form.']),
          'Have your passport, the flight and your first address ready.',
          'Save the confirmation. Leaving and coming back? File a new one for each entry.',
        ],
        links: free ? [MY_SOURCES[2]] : [MY_SOURCES[3], MY_SOURCES[2]],
        urgent: true,
        opensDaysBefore: 3,
        dueDaysBefore: 0,
        attach: 'Arrival card',
      },
      {
        key: 'funds',
        title: 'Proof of funds',
        sub: 'You may be asked to show you can pay for your stay',
        steps: ['No official amount is published.', 'Carry a card, some cash or a recent bank statement on your phone.'],
        links: [MY_SOURCES[0]],
        urgent: false,
        attach: 'Bank statement',
      },
      ...booked,
      insurance,
      money('ringgit', 'hawker stalls, night markets and small towns prefer cash.'),
      esim,
    ],
  };
}

const JP_SOURCES: EntryLink[] = [
  { label: 'Embassy of Japan in India: visa', url: 'https://www.in.emb-japan.go.jp/itpr_en/Visa.html' },
  { label: 'Japan eVISA: who can apply', url: 'https://www.mofa.go.jp/j_info/visit/visa/visaonline.html' },
  { label: 'Visit Japan Web (official)', url: 'https://services.digital.go.jp/en/visit-japan-web/' },
];

const japanForIndia: EntryGuide = {
  country: 'JP',
  countryName: 'Japan',
  passport: 'IN',
  headline: 'Visa needed before you fly',
  summary:
    'Indian passport holders need a visa for Japan. You apply through VFS, up to 3 months before you travel. For tourism it comes as an eVISA: one entry, up to 90 days. The visa fee is ₹500, and VFS adds its service charge.',
  maxVisaFreeDays: null,
  stay: { days: 90, over: 'ask the Embassy of Japan which visa you need' },
  checkedOn: '2026-12-23',
  sources: JP_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Japan tourist visa',
      sub: '₹500 and the VFS charge, apply up to 3 months before',
      steps: [
        'Apply through VFS in India, from 3 months before you travel. You need no appointment.',
        'Apply early: the embassy says processing times vary a lot and it cannot rush one.',
        'The visa fee for Indians is ₹500 since 1 July 2026. VFS charges its service fee on top.',
        'A tourist visa comes as an eVISA, for one entry and up to 90 days. There is no sticker in your passport.',
        'At the airport you open the "visa issuance notice" live on your phone. A PDF, a screenshot or a print is not accepted, so have internet when you check in.',
      ],
      links: [JP_SOURCES[0], JP_SOURCES[1]],
      urgent: true,
      opensDaysBefore: 90,
      dueDaysBefore: 30,
      attach: 'Visa papers',
    },
    { ...passportRule('Japan'), sub: 'Japan asks for a valid one; 6 months is the safe choice' },
    {
      key: 'arrival-card',
      title: 'Visit Japan Web',
      sub: 'Immigration and customs, filled in before you land',
      steps: [
        'Fill in immigration and customs online, and show the code when you land. You need your passport, your ticket and an email address.',
        'It is not required: without it you fill in the forms on arrival.',
      ],
      links: [JP_SOURCES[2]],
      urgent: false,
      optional: true,
      dueDaysBefore: 1,
      attach: 'Entry code',
    },
    ...booked,
    insurance,
    money('yen', 'small restaurants, temples and buses are often cash-only.'),
    esim,
  ],
};

const KR_SOURCES: EntryLink[] = [
  { label: 'Embassy of Korea in India: visa', url: 'https://overseas.mofa.go.kr/in-en/wpge/m_2660/contents.do' },
  { label: 'Embassy of Korea in India: visa fees', url: 'https://overseas.mofa.go.kr/in-en/brd/m_20446/view.do?seq=748829' },
  { label: 'Korea e-Arrival card (official, free)', url: 'https://www.e-arrivalcard.go.kr' },
];
/** The online card is closed for maintenance up to and including this day, says its own site. */
const koreaCardClosedUntil = '2027-01-06';

function koreaForIndia(landing: string): EntryGuide {
  const paper = !!landing && landing <= koreaCardClosedUntil;
  return {
    country: 'KR',
    countryName: 'South Korea',
    passport: 'IN',
    headline: 'Visa needed before you fly',
    summary:
      'Indian passport holders need a visa for South Korea. A single entry of up to 90 days costs ₹3,600 at the embassy, plus the visa centre\'s charge. Where you apply depends on the state you live in. Every visitor with a visa also fills in the free arrival card.',
    maxVisaFreeDays: null,
    stay: { days: 90, over: 'ask the Embassy of Korea which visa you need' },
    checkedOn: '2026-12-23',
    sources: KR_SOURCES,
    specific: true,
    rules: [
      {
        key: 'visa',
        title: 'Korea tourist visa',
        sub: '₹3,600 for one entry, up to 90 days',
        steps: [
          'North and east India apply at the Korean Visa Application Centre (VFS) in New Delhi or Kolkata.',
          'Maharashtra, Gujarat, Goa, Madhya Pradesh and Telangana belong to the consulate in Mumbai. Karnataka, Kerala, Tamil Nadu and Andhra Pradesh belong to Chennai.',
          'The embassy asks for proof of your job or business, tax returns for 2 years and bank statements for 6 months. It can ask for more.',
          'The fee is ₹3,600 for one entry of up to 90 days, or ₹8,100 for many entries, since 1 August 2026. The visa centre adds its own charge.',
          'No processing time is published, so apply at least a month before you fly.',
          'K-ETA is only for passports that need no visa. It does not replace this.',
        ],
        links: [KR_SOURCES[0], KR_SOURCES[1]],
        urgent: true,
        dueDaysBefore: 30,
        attach: 'Visa',
      },
      { ...passportRule('South Korea'), sub: '6 months from landing is the safe choice' },
      paper
        ? {
            key: 'arrival-card',
            title: 'Arrival card, on paper',
            sub: 'The online form is closed until 6 January 2027',
            steps: ['Fill in the paper card on the plane or when you land. It is free.', 'Have your passport, your flight and your first address ready.', 'The date can change, so look at the official site before you fly.'],
            links: [KR_SOURCES[2]],
            urgent: false,
            dueDaysBefore: 0,
          }
        : {
            key: 'arrival-card',
            title: 'Korea e-Arrival card',
            sub: 'Free, filed in the 3 days before you land',
            steps: [
              'Fill it in on e-arrivalcard.go.kr up to 3 days before you land, by the date in Korea. It is free: ignore sites that charge.',
              'You need it with a visa too.',
              'Have your passport, your flight and your first address ready.',
              'The site is closed for maintenance until about 6 January 2027. If it is still closed, fill in the paper card on the plane.',
            ],
            links: [KR_SOURCES[2]],
            urgent: true,
            opensDaysBefore: 3,
            dueDaysBefore: 0,
            attach: 'Arrival card',
          },
      ...booked,
      insurance,
      money('won', 'markets, street food and topping up a transport card need cash.'),
      esim,
    ],
  };
}

const VN_SOURCES: EntryLink[] = [
  { label: 'Vietnam e-visa (official)', url: 'https://evisa.gov.vn' },
  { label: 'Vietnam Tourism: visa requirements', url: 'https://vietnam.travel/plan-your-trip/visa-requirements' },
  { label: 'Vietnam pre-arrival form (official)', url: 'https://prearrival.immigration.gov.vn' },
];

const vietnamForIndia: EntryGuide = {
  country: 'VN',
  countryName: 'Vietnam',
  passport: 'IN',
  headline: 'e-Visa online, up to 90 days',
  summary:
    'Indian passport holders need a visa for Vietnam. The e-visa is done online: US$25 for one entry or US$50 for many, for up to 90 days. Immigration also asks visitors to send their details online before they land.',
  maxVisaFreeDays: null,
  stay: { days: 90, over: 'ask the Embassy of Vietnam which visa you need' },
  checkedOn: '2026-12-23',
  sources: VN_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Vietnam e-visa',
      sub: 'US$25 for one entry, up to 90 days',
      steps: [
        'Apply on evisa.gov.vn. Many lookalike sites charge extra: the official address ends in .gov.vn.',
        'It is US$25 for one entry and US$50 for many. It is not refunded if the visa is refused.',
        'Allow two weeks. The portal says 3 working days, the tourist board 3 to 5, and mistakes mean starting again.',
        'Leaving Vietnam and coming back, for Cambodia or Laos? Pick many entries.',
        'You choose the airport or border you come in by. Check that yours is on the list.',
        'Only going to Phu Quoc, on a flight straight from abroad? The tourist board says stays of up to 30 days there need no visa.',
      ],
      links: [VN_SOURCES[0], VN_SOURCES[1]],
      urgent: true,
      dueDaysBefore: 14,
      attach: 'Visa or e-visa',
    },
    { ...passportRule('Vietnam'), sub: 'From the day you land, with 2 blank pages' },
    {
      key: 'arrival-card',
      title: 'Pre-arrival form',
      sub: 'Your details for immigration, sent before you land',
      steps: [
        'Fill it in on prearrival.immigration.gov.vn in the last 3 days before you land. It is a government form: do not pay another site for it.',
        'We found no official list of the airports that need it, so fill it in wherever you land.',
        'It does not replace the e-visa.',
      ],
      links: [VN_SOURCES[2]],
      urgent: true,
      opensDaysBefore: 3,
      dueDaysBefore: 0,
      attach: 'Confirmation',
    },
    ...booked,
    insurance,
    money('dong', 'street food, markets and small towns are cash-first.'),
    esim,
  ],
};

const AE_SOURCES: EntryLink[] = [
  { label: 'UAE government portal: tourist visa', url: 'https://u.ae/en/information-and-services/visa-and-emirates-id/Types-of-visas/tourist-visa' },
  { label: 'Dubai immigration (GDRFA): visa on arrival for Indians', url: 'https://gdrfad.gov.ae/en/services/727c91b1-52eb-11ea-0320-0050569629e8' },
  { label: 'Dubai immigration (GDRFA): tourist visa', url: 'https://alsaada.gdrfad.gov.ae/en/services/f9e586fe-0642-11ec-0320-0050569629e8' },
];

const emiratesForIndia: EntryGuide = {
  country: 'AE',
  countryName: 'United Arab Emirates',
  passport: 'IN',
  headline: 'Visa needed before you fly',
  summary:
    'Indian passport holders need a visa for Dubai, Abu Dhabi and the rest of the UAE. An airline, hotel or travel agent arranges a tourist visa of 30 or 60 days; embassies do not issue them. With a US green card, or a UK or EU residence visa, you can get 14 days on arrival instead.',
  maxVisaFreeDays: null,
  stay: { days: 60, over: 'ask your airline or agent about a longer visa' },
  checkedOn: '2026-12-28',
  sources: AE_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'UAE tourist visa',
      sub: '30 or 60 days, through an airline, hotel or agent',
      steps: [
        'Ask the airline you fly with, your hotel or a travel agent to apply for you. UAE embassies do not issue tourist visas.',
        'Dubai charges AED 200 for 30 days or AED 300 for 60 days, plus 5% tax. Whoever applies for you can add a charge.',
        'You need your passport copy, a photo, a ticket out of the UAE and medical insurance that is valid there.',
        'Dubai immigration says it takes 48 hours. Allow two weeks, in case they ask for more.',
        'Have a US green card, or a UK or EU residence visa, valid for 6 more months? You can get 14 days on arrival, and extend once. Dubai immigration also takes that application online.',
        'Official pages differ on whether a US visit visa is enough, and on the fee. Ask your airline before you rely on it.',
      ],
      links: [AE_SOURCES[0], AE_SOURCES[2], AE_SOURCES[1]],
      urgent: true,
      opensDaysBefore: 60,
      dueDaysBefore: 14,
      attach: 'Visa',
    },
    passportRule('the UAE'),
    flights,
    firstStayNoCard,
    { ...insurance, sub: 'You need it for the tourist visa', optional: false },
    money('dirhams', 'souks, abras and small cafés prefer cash.'),
    esim,
  ],
};

const TR_SOURCES: EntryLink[] = [
  { label: 'Turkish Foreign Ministry: visa information by country', url: 'https://www.mfa.gov.tr/visa-information-for-foreigners.en.mfa' },
  { label: 'Türkiye e-Visa (official)', url: 'https://www.evisa.gov.tr/en/' },
  { label: 'Turkish Foreign Ministry: visa application', url: 'https://www.mfa.gov.tr/general-information-about-turkish-visas.en.mfa' },
  { label: 'Turkish Foreign Ministry: passport validity', url: 'https://www.mfa.gov.tr/passport-validity-requirements-while-entering-turkey-in-accordance-with-law-on-foreigners-and-international-protection.en.mfa' },
];

const turkeyForIndia: EntryGuide = {
  country: 'TR',
  countryName: 'Turkey',
  passport: 'IN',
  headline: 'Visa needed before you fly',
  summary:
    'Indian passport holders need a visa for Turkey. With a valid visa or residence permit from the US, UK, Ireland or a Schengen country you may get an e-Visa online, for one entry and one month. Everyone else applies for a visa through a Turkish mission.',
  maxVisaFreeDays: null,
  stay: { days: 30, over: 'the e-Visa covers one month, so ask the Turkish mission which visa you need' },
  checkedOn: '2026-12-28',
  sources: TR_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Turkey visa or e-Visa',
      sub: 'Which one depends on the other visas you hold',
      steps: [
        'Hold a valid visa or residence permit from the US, UK, Ireland or a Schengen country? Try evisa.gov.tr first. The e-Visa is for one entry and one month, and there are more conditions: the site checks them when you apply.',
        'No such visa? Start at visa.gov.tr. Fill in the form, then take it with your passport and papers to the Turkish mission or the visa centre the site names.',
        'The Foreign Ministry says to apply at least one month before you travel.',
        'You need medical insurance for your whole stay, and must show you have enough money or a regular income.',
        'Use only addresses that end in .gov.tr.',
      ],
      links: [TR_SOURCES[1], TR_SOURCES[2], TR_SOURCES[0]],
      urgent: true,
      opensDaysBefore: 90,
      dueDaysBefore: 30,
      attach: 'Visa or e-visa',
    },
    { ...passportRule('Turkey'), sub: 'Turkey advises 6 months from the day you land' },
    flights,
    firstStayNoCard,
    { ...insurance, sub: 'You need it for the visa', optional: false },
    money('lira', 'bazaars, small buses and village cafés prefer cash.'),
    esim,
  ],
};

const SG_SOURCES: EntryLink[] = [
  { label: 'Singapore immigration (ICA): visa for Indian passports', url: 'https://www.ica.gov.sg/information-and-e-services/entry-and-departure/entering-singapore/visa-guidelines/visa-guideline-detail/india' },
  { label: 'SG Arrival Card (official, free)', url: 'https://www.ica.gov.sg/enter-transit-depart/entering-singapore/sg-arrival-card' },
  { label: 'Singapore immigration (ICA): 96-hour transit', url: 'https://www.ica.gov.sg/enter-transit-depart/entering-singapore/visa-free-transit-facility' },
];

const singaporeForIndia: EntryGuide = {
  country: 'SG',
  countryName: 'Singapore',
  passport: 'IN',
  headline: 'Visa needed before you fly',
  summary:
    'Indian passport holders need a visa for Singapore. You apply through an authorised visa agent or a contact in Singapore, in the 30 days before you arrive. It costs S$30. Every traveller also files the free SG Arrival Card in the 3 days before landing.',
  maxVisaFreeDays: null,
  checkedOn: '2026-12-28',
  sources: SG_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Singapore visa',
      sub: 'S$30, apply in the 30 days before you arrive',
      steps: [
        'Apply through an authorised visa agent, or a contact in Singapore who applies for you online. You cannot get it when you land.',
        'The fee is S$30 and is not refunded. An agent adds its own charge.',
        'You need the signed Form 14A, a photo taken in the last 3 months and a copy of your passport page. They can ask for more.',
        'Most take 3 working days, not counting the day you apply. Some take longer, so apply early in the 30 days.',
        'Only passing through on the way to another country? Indians with a visa for some countries, the US and UK among them, may get up to 96 hours without a Singapore visa. Read the conditions first: it is not for a holiday in Singapore.',
      ],
      links: [SG_SOURCES[0], SG_SOURCES[2]],
      urgent: true,
      opensDaysBefore: 30,
      dueDaysBefore: 10,
      attach: 'Visa',
    },
    passportRule('Singapore'),
    {
      key: 'arrival-card',
      title: 'SG Arrival Card',
      sub: 'Free, filed in the 3 days before you land',
      steps: [
        'Fill it in on the ICA site or in the MyICA app. The 3 days include the day you arrive.',
        'It is free: ignore sites that charge.',
        'It is not a visa. You need both.',
        'Have your passport, your flight and your first address ready, and keep the email they send.',
      ],
      links: [SG_SOURCES[1]],
      urgent: true,
      opensDaysBefore: 2,
      dueDaysBefore: 0,
      attach: 'Arrival card',
    },
    ...booked,
    insurance,
    money('Singapore dollars', 'some food stalls take cash only.'),
    esim,
  ],
};

/** The guide for a country where Indians need no visa to arrange: its card, plus the lines every trip has. */
const mea: EntryLink = { label: 'Ministry of External Affairs: visa facilities for Indians', url: 'https://www.mea.gov.in/vffin' };

const CN_SOURCES: EntryLink[] = [
  { label: 'Embassy of China in India: how to apply', url: 'https://in.china-embassy.gov.cn/eng/lsfw/tzts/202408/t20240820_11476941.htm' },
  { label: 'China visa form (official)', url: 'https://consular.mfa.gov.cn/VISA/' },
  { label: 'Embassy of China in India: visa fees', url: 'https://in.china-embassy.gov.cn/eng/embassy_news/202612/t20261216_12080956.htm' },
  { label: 'China arrival card (official, free)', url: 'https://s.nia.gov.cn/ArrivalCardFillingPC/' },
  { label: 'China immigration: the arrival card online', url: 'https://en.nia.gov.cn/n147418/n147463/c191530/content.html' },
  { label: 'China immigration: registering where you stay', url: 'https://en.nia.gov.cn/n147418/n147463/c237273/content.html' },
];

const chinaForIndia: EntryGuide = {
  country: 'CN',
  countryName: 'China',
  passport: 'IN',
  headline: 'Visa needed before you fly',
  summary:
    'Indian passport holders need a visa for China. You fill in the form online, wait for the embassy to approve it, then hand in your passport in New Delhi or Mumbai. A single entry costs ₹2,900 until 31 December 2027. Every visitor also fills in a free arrival card.',
  maxVisaFreeDays: null,
  checkedOn: '2026-12-28',
  sources: CN_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'China tourist visa',
      sub: '₹2,900 for one entry, 7 working days once handed in',
      steps: [
        'Fill in the form on the official visa site and upload your papers. It is accepted only when you enter China within 90 days.',
        'Wait for the email that says it is approved. Within 30 days, hand in your passport and papers.',
        'Hand them in at the Embassy in New Delhi, or at the Consulate in Mumbai if you live in Maharashtra or Karnataka. The visa centres stopped taking applications on 26 October 2026.',
        'You need a passport valid for more than 6 months with 2 blank pages, 2 photos of 48 by 33 mm, and bank statements of 6 months with ₹1 lakh or more on average.',
        'Fees: ₹2,900 for one entry, ₹4,400 for two. Express costs ₹1,800 more. You pay by demand draft only.',
        'Allow more than the 7 working days: the approval of the online form comes first, and no time is given for it.',
      ],
      links: [CN_SOURCES[1], CN_SOURCES[0], CN_SOURCES[2]],
      urgent: true,
      opensDaysBefore: 90,
      dueDaysBefore: 30,
      attach: 'Visa',
    },
    passportRule('China'),
    {
      key: 'arrival-card',
      title: 'China arrival card',
      sub: 'Free, online before you land',
      steps: [
        'Fill it in on the official immigration site. It is free: a site that asks for money is not the real one.',
        'No time for it? You can still fill it in at the airport, on a screen or on paper.',
      ],
      links: [CN_SOURCES[3], CN_SOURCES[4]],
      urgent: false,
      dueDaysBefore: 1,
      attach: 'Arrival card',
    },
    flights,
    { ...firstStay, steps: [...firstStay.steps, 'A hotel registers you with the police. In a home or a private flat, you or your host must do it within 24 hours.'] },
    insurance,
    {
      ...money('yuan', 'some shops do not take foreign cards.'),
      steps: [
        'Nearly everyone pays by phone, with Alipay or WeChat. Neither is in the app stores in India, so do not count on them.',
        'Carry yuan in cash for shops, taxis and small places, and small notes too.',
        'Take a card that works abroad for hotels and ATMs, and tell your bank you are travelling.',
      ],
    },
    {
      ...esim,
      sub: 'Google, WhatsApp and Instagram are blocked on local internet',
      steps: [
        'Google, WhatsApp, Instagram and YouTube do not open on Chinese networks or hotel Wi-Fi.',
        'Roaming from your Indian number or a travel eSIM usually keeps them working. Ask the seller before you buy.',
        'Save your tickets, hotel address in Chinese and an offline map before you fly.',
      ],
    },
  ],
};

const GE_SOURCES: EntryLink[] = [
  { label: 'Georgia e-Visa (official)', url: 'https://www.evisa.gov.ge/GeoVisa/en/VisaApp' },
  { label: 'Georgia e-Visa: questions and answers', url: 'https://www.evisa.gov.ge/GeoVisa/en/Home/FAQ' },
  { label: 'Government of Georgia: visas and permits that let you in', url: 'https://gc-pfiles.mfa.gov.ge/DocFiles//2023/12/14/LegalAct/37/9be1574b-1684-4cfd-89d0-d57c572df9fc.pdf' },
  mea,
];

const georgiaForIndia: EntryGuide = {
  country: 'GE',
  countryName: 'Georgia',
  passport: 'IN',
  headline: 'e-Visa needed before you fly',
  summary:
    'Indian passport holders need a visa for Georgia. The e-Visa costs US$20 plus a 2% charge, and a check of your identity costs US$15 more. With a valid visa or residence permit of the US, UK, Schengen, a Gulf country, Japan and some others, you can stay 90 days without one. Travel insurance is compulsory.',
  maxVisaFreeDays: null,
  stay: { days: 90, over: 'the e-Visa is only for stays under 90 days, so ask a Georgian mission' },
  checkedOn: '2026-12-28',
  sources: GE_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Georgia e-Visa',
      sub: 'US$20 plus 2%, then US$15 for the identity check',
      steps: [
        'Hold a visa or residence permit of the US, UK, a Schengen country, Canada, Australia, Japan, South Korea, the UAE, Saudi Arabia, Qatar, Kuwait, Oman or Bahrain? If it is valid on the day you land, you need no visa for 90 days in any 180. Carry it with you.',
        'With a UAE visa, ask your airline first: Georgia sets extra conditions for some of them.',
        'Everyone else applies on the official e-Visa site. Allow at least 5 working days. The fee is not refunded.',
        'Upload a photo, your passport, your hotel booking, a return ticket, insurance and proof of money.',
        'You then get a link by email to check your identity. Do it within 24 hours; it costs US$15.',
        'The visa says how many days you can stay. Read it before you book longer.',
      ],
      links: [GE_SOURCES[0], GE_SOURCES[1], GE_SOURCES[2]],
      urgent: true,
      opensDaysBefore: 60,
      dueDaysBefore: 14,
      attach: 'e-Visa or permit',
    },
    { ...passportRule('Georgia'), sub: 'Georgia asks for 3 months after the visa ends; 6 is the safe choice' },
    flights,
    firstStayNoCard,
    {
      ...insurance,
      sub: 'Compulsory for every visitor',
      steps: [
        'Every tourist needs health and accident insurance since 1 January 2026.',
        'It must cover at least 30,000 lari, for every day of the trip, with the day you land and the day you leave.',
        'Carry the policy in English or Georgian.',
      ],
      links: [{ label: 'Georgian National Tourism Administration', url: 'https://gnta.ge/' }],
      optional: false,
      choices: insurance.choices!.filter((row) => row.key !== 'skip'),
    },
    money('lari', 'minibuses, markets and mountain villages prefer cash.'),
    esim,
  ],
};

const AM_SOURCES: EntryLink[] = [
  { label: 'Embassy of Armenia in India: visa for Indians', url: 'https://india.mfa.am/en/visaforindians/' },
  { label: 'Armenia e-Visa (official)', url: 'https://evisa.mfa.am/' },
  { label: 'Armenian Foreign Ministry: fees', url: 'https://www.mfa.am/en/fees/' },
  mea,
];

const armeniaForIndia: EntryGuide = {
  country: 'AM',
  countryName: 'Armenia',
  passport: 'IN',
  headline: 'e-Visa needed before you fly',
  summary:
    'Indian passport holders need a visa for Armenia. You get an e-Visa in about 3 working days with a valid visa or permit of the US, UK, Schengen, a Gulf residence permit or some others. Without one, you need an invitation from Armenia, such as from a tour company.',
  maxVisaFreeDays: null,
  stay: { days: 120, over: 'the longest visitor visa is 120 days, so ask the Embassy of Armenia' },
  checkedOn: '2026-12-28',
  sources: AM_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Armenia e-Visa',
      sub: 'Up to 21 or 120 days, about 3 working days',
      steps: [
        'Live in the US, the EU, a Schengen country or a Gulf country? With a residence permit valid for 6 more months you need no visa until 1 July 2027. Carry the card itself.',
        'Hold a valid visa or permit of the US, UK, EU or Schengen, Canada, Australia, New Zealand, Japan, South Korea or Russia? Apply for the e-Visa and upload it with your insurance.',
        'None of these? You need an invitation from someone in Armenia, for example a tour company, with a return ticket and proof of money.',
        'The Foreign Ministry lists 3,000 dram for up to 21 days and 15,000 dram for up to 120 days. The e-Visa site shows what you pay.',
        'Print the e-Visa and carry the visa or permit you applied with.',
      ],
      links: [AM_SOURCES[1], AM_SOURCES[0], AM_SOURCES[2]],
      urgent: true,
      opensDaysBefore: 60,
      dueDaysBefore: 14,
      attach: 'e-Visa or permit',
    },
    { ...passportRule('Armenia'), sub: 'Armenia asks for the whole stay; 6 months is the safe choice' },
    flights,
    firstStayNoCard,
    { ...insurance, sub: 'You need it for the visa', optional: false },
    money('dram', 'minibuses, markets and places outside Yerevan prefer cash.'),
    esim,
  ],
};

const AZ_SOURCES: EntryLink[] = [
  { label: 'Azerbaijan e-Visa (official)', url: 'https://evisa.gov.az/en/' },
  { label: 'Embassy of Azerbaijan in India: e-Visa', url: 'https://newdelhi.mfa.gov.az/en/category/asan-visa-e-visa' },
  { label: 'Azerbaijan migration service: registering your stay', url: 'https://migration.gov.az/en/oyq' },
  mea,
];

const azerbaijanForIndia: EntryGuide = {
  country: 'AZ',
  countryName: 'Azerbaijan',
  passport: 'IN',
  headline: 'e-Visa needed before you fly',
  summary:
    'Indian passport holders need a visa for Azerbaijan. The e-Visa costs US$20 and takes 3 working days, for one visit of up to 30 days. You can only fly in: the land borders are closed.',
  maxVisaFreeDays: null,
  stay: { days: 30, over: 'the e-Visa covers 30 days, so ask the Embassy of Azerbaijan' },
  checkedOn: '2026-12-28',
  sources: AZ_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Azerbaijan e-Visa',
      sub: 'US$20, 3 working days, up to 30 days',
      steps: [
        'Apply on the official site only. The normal e-Visa costs US$20 and takes 3 working days; the urgent one costs US$60 and takes 3 hours.',
        'It is for one visit of up to 30 days. Check your name and passport number letter by letter before you pay.',
        'Live in a Gulf country? With a residence permit valid for 6 more months you can get the visa when you land.',
        'Plan to fly in and out. The land and sea borders are closed to visitors, also the one with Georgia.',
        'Staying more than 15 days? Register your address with the migration service within 15 days of landing. It is free, and many hotels do it for you: ask.',
        'If you have been to Nagorno-Karabakh without permission from Baku, you can be refused.',
      ],
      links: [AZ_SOURCES[0], AZ_SOURCES[1], AZ_SOURCES[2]],
      urgent: true,
      opensDaysBefore: 60,
      dueDaysBefore: 10,
      attach: 'e-Visa',
    },
    passportRule('Azerbaijan'),
    flights,
    firstStayNoCard,
    insurance,
    money('manat', 'markets, minibuses and hill towns prefer cash.'),
    esim,
  ],
};

const LK_SOURCES: EntryLink[] = [
  { label: 'Sri Lanka ETA (official)', url: 'https://www.eta.gov.lk/slvisa/' },
  { label: 'Sri Lanka immigration: free ETA for 40 countries', url: 'https://www.immigration.gov.lk/pages_e.php?id=60' },
  { label: 'Sri Lanka immigration: what to carry', url: 'https://www.immigration.gov.lk/pages_e.php?id=14' },
  { label: 'Sri Lanka immigration: staying longer', url: 'https://www.immigration.gov.lk/pages_e.php?id=15' },
  mea,
];

const sriLankaForIndia: EntryGuide = {
  country: 'LK',
  countryName: 'Sri Lanka',
  passport: 'IN',
  headline: 'Free ETA needed before you fly',
  summary:
    'Indian passport holders need an ETA, an online travel permit, before they arrive in Sri Lanka. For tourism it has been free since 25 May 2026 and covers 30 days.',
  maxVisaFreeDays: 30,
  stay: { days: 30, over: 'pay to extend the ETA online or at the immigration office there' },
  checkedOn: '2026-12-28',
  sources: LK_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Sri Lanka ETA',
      sub: 'Free for Indian tourists, up to 30 days',
      steps: [
        'Apply on eta.gov.lk before you travel. It is free for Indian tourists: a site that asks for money is not the official one.',
        'Every traveller needs one, children too. Check the name and passport number letter by letter.',
        'It covers 30 days from the day you first arrive. You can leave and come back once, within the same 30 days.',
        'Staying longer? You can extend it there, for a fee.',
        'We could not confirm on an official page whether an arrival card is also asked. Ask your airline before you fly.',
      ],
      links: [LK_SOURCES[0], LK_SOURCES[1], LK_SOURCES[3]],
      urgent: true,
      dueDaysBefore: 7,
      attach: 'ETA approval',
      // Good for two arrivals, so a trip over Malé and back needs no second one.
      everyVisit: true,
    },
    passportRule('Sri Lanka'),
    {
      key: 'funds',
      title: 'Proof of funds',
      sub: 'Officers can ask how you pay for the trip',
      steps: ['Carry a card or a recent bank statement. The official page names no amount.'],
      links: [LK_SOURCES[2]],
      urgent: false,
      attach: 'Bank statement',
    },
    flights,
    firstStayNoCard,
    insurance,
    money('Sri Lankan rupees', 'buses, tuk-tuks, markets and small guest houses need cash.'),
    esim,
  ],
};

function visaFreeGuide(row: VisaFree): EntryGuide {
  const [currency, why] = row.cash;
  const permit = row.country === 'BT';
  const visa: EntryRule = {
    key: 'visa',
    title: permit ? 'Entry permit' : row.before ? row.before.title : row.label === 'No visa' ? 'No visa needed' : row.label,
    sub: row.before?.sub ?? row.stay,
    steps: row.steps,
    links: row.before ? [row.before.link, ...row.sources] : row.sources,
    urgent: permit || !!row.before,
    visaFree: !permit && !row.before,
    ...(row.before ? { everyVisit: true } : {}),
    attach: permit ? 'Entry permit' : (row.before?.attach ?? 'Visa or e-visa'),
    ...(permit || row.before ? { dueDaysBefore: 7 } : {}),
  };
  const id: EntryRule = {
    key: 'id',
    title: 'Passport or voter ID',
    sub: 'The original, for every adult',
    steps: ['Carry the original, not a copy or a photo on your phone.', 'The name on it must match your ticket.'],
    links: [],
    urgent: true,
    dueDaysBefore: 7,
  };
  return {
    country: row.country,
    countryName: row.name,
    passport: 'IN',
    headline: row.days ? `${row.before ? 'Register online, no visa' : row.label}, ${row.stay.charAt(0).toLowerCase()}${row.stay.slice(1)}` : row.label,
    summary: `For Indian passport holders. ${row.steps[0]}`,
    maxVisaFreeDays: row.days,
    ...(row.days ? { stay: { days: row.days, over: row.over } } : {}),
    ...(row.passportAfterStay ? { passportAfterStay: true } : {}),
    checkedOn: visaFreeCheckedOn,
    sources: row.sources,
    specific: true,
    rules: [
      visa,
      row.passport === null ? id : { ...passportRule(row.name), sub: row.passport },
      ...(row.arrival
        ? [{ key: 'arrival-card', title: row.arrival.title, sub: row.arrival.sub, steps: row.arrival.steps, links: [row.arrival.link], urgent: true, dueDaysBefore: 0, attach: 'Confirmation', ...(row.arrival.opensDaysBefore ? { opensDaysBefore: row.arrival.opensDaysBefore } : {}) }]
        : []),
      flights,
      row.arrival ? firstStay : firstStayNoCard,
      insurance,
      money(currency, why),
      esim,
    ],
  };
}

const visaFreeGuides = new Map(visaFree.filter((row) => row.country !== 'TH' && row.country !== 'LK').map((row) => [row.country, visaFreeGuide(row)]));

/** Our Indian-passport guide for a country, or null. The day of landing matters where rules are about to change. */
const writtenForIndia: Record<string, (landing: string) => EntryGuide> = {
  TH: () => thailandForIndia,
  ID: () => indonesiaForIndia,
  MY: malaysiaForIndia,
  JP: () => japanForIndia,
  KR: koreaForIndia,
  VN: () => vietnamForIndia,
  AE: () => emiratesForIndia,
  TR: () => turkeyForIndia,
  SG: () => singaporeForIndia,
  CN: () => chinaForIndia,
  GE: () => georgiaForIndia,
  AM: () => armeniaForIndia,
  AZ: () => azerbaijanForIndia,
  LK: () => sriLankaForIndia,
};
const forIndia = (country: string, landing: string) => writtenForIndia[country]?.(landing) ?? visaFreeGuides.get(country) ?? null;

/** Where any passport can look itself up. */
const visaSites: Record<string, EntryLink> = { TH: { label: 'Thai e-Visa (official)', url: 'https://www.thaievisa.go.th' }, ID: ID_SOURCES[0], MY: MY_SOURCES[1], LK: LK_SOURCES[0] };

/** The apps line, for a country we know apps for. */
function appsRule(destination: string, country: string): EntryRule[] {
  const apps = localApps(destination, country);
  if (!apps.length) return [];
  return [
    {
      key: 'apps',
      title: 'Apps to download',
      sub: apps.map((row) => row.name).join(', '),
      steps: apps.map((row) => `${row.name}: ${row.why.charAt(0).toLowerCase()}${row.why.slice(1)}.`),
      links: [],
      urgent: false,
      optional: true,
      apps,
    },
  ];
}

/** Rules for a passport and destination; general advice and official links when we hold none for that passport. */
export function entryGuide(destination: string, passport: string, landing = ''): EntryGuide | null {
  const guide = rulesFor(destination, passport, landing);
  return guide && { ...guide, rules: [...guide.rules, ...appsRule(destination, guide.country)] };
}

/** The code of a country by any name people give it, or ''. */
export const countryNameOf = (code: string) => countryNames[code] ?? '';
export const codeOf = (name: string) => destinationCountry[name] ?? destinationCountry[ourName(name)] ?? '';

/** The code its visa goes by: one for all of the Schengen area. */
export const visaArea = (code: string) => (schengen.has(code) ? 'EU' : code);

const SCHENGEN: EntryLink = { label: 'European Commission: applying for a Schengen visa', url: 'https://home-affairs.ec.europa.eu/policies/schengen/schengen-visas/applying-schengen-visa_en' };

/** One visa for all 29 countries. Written for Indian passports; the page was read on 23 December 2026. */
const schengenForIndia: EntryGuide = {
  country: 'EU',
  countryName: 'Schengen area',
  passport: 'IN',
  headline: 'Schengen visa needed before you fly',
  summary: 'Indian passport holders need a Schengen visa. One visa covers all 29 countries of the area, for up to 90 days in any 180.',
  maxVisaFreeDays: null,
  stay: { days: 90, over: 'ask the embassy about a national visa' },
  passportAfterStay: true,
  checkedOn: '2026-12-23',
  sources: [SCHENGEN],
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Schengen visa',
      sub: 'One visa for every Schengen country on your trip',
      steps: [
        'Apply to the country where you spend the most nights. Equal nights? Then the first one you visit.',
        'Apply from 6 months to 15 days before you travel. You may need an appointment first, so start early.',
        'It costs €90 for an adult and €45 for a child aged 6 to 12. A visa centre can add its own charge.',
        'You need medical insurance that covers emergency care, hospital and the journey home.',
        'A single-entry visa lets you in once. Leaving the area and coming back needs a multiple-entry visa.',
      ],
      links: [SCHENGEN],
      urgent: true,
      dueDaysBefore: 30,
      attach: 'Visa',
    },
    { ...passportRule('Schengen area'), sub: 'Europe asks for 3 months after you leave; 6 months is the safe choice' },
    flights,
    firstStayNoCard,
    { ...insurance, sub: 'You need it for the visa', optional: false },
    money('euros', 'most places take cards, but not every country uses the euro.'),
    esim,
  ],
};

function rulesFor(destination: string, passport: string, landing: string): EntryGuide | null {
  const country = codeOf(destination) || (destination.length === 2 ? destination.toUpperCase() : '');
  const pass = (passport || 'IN').toUpperCase();
  if (!country) return null;
  const countryName = countryNames[country] ?? destination;
  if (country === pass) {
    // Home trip: no visa, just the useful extras.
    return {
      country,
      countryName,
      passport: pass,
      headline: 'No visa needed',
      summary: `You are travelling inside your own country. Carry a government photo ID for flights and hotels.`,
      maxVisaFreeDays: null,
      checkedOn: thailandForIndia.checkedOn,
      sources: [],
      specific: true,
      rules: [
        { key: 'id', title: 'Photo ID', sub: 'For flights, trains and hotel check-in', steps: ['Carry a government photo ID for every adult.'], links: [], urgent: false },
        { ...flights, title: 'Tickets', sub: 'Flights or trains, there and back', steps: ['Add them to this trip so everyone has them.'], optional: true },
        { ...firstStay, sub: 'Somewhere for every night', steps: ['Add the booking to this trip so everyone has it.'], optional: true },
        insurance,
      ],
    };
  }
  if (pass === 'IN' && schengen.has(country)) return schengenForIndia;
  const own = forIndia(country, landing);
  if (own && pass === 'IN') return own;
  // Who else needs a visa is only written down where we know the site to look it up on.
  if (own && visaSites[country]) {
    // The visa and the money officers ask for depend on the passport; the rest is for everyone.
    const site = visaSites[country];
    return {
      ...own,
      passport: pass,
      headline: 'Check your passport\'s rules',
      summary: `${countryName}'s visa rules depend on your passport.${own.rules.some((rule) => rule.key === 'arrival-card' || rule.key === 'tdac') ? ' Every visitor files the free arrival card in the 3 days before landing.' : ''}`,
      maxVisaFreeDays: null,
      stay: undefined,
      specific: false,
      sources: [site, ...own.sources.filter((row) => row.url !== site.url && !row.label.includes('New Delhi') && row.url !== mea.url)],
      rules: [
        {
          key: 'visa',
          title: 'Visa for your passport',
          sub: 'Check before you book',
          steps: [`Look up your passport on the official site, or ask the ${countryName} embassy where you live.`],
          links: [site],
          urgent: true,
          attach: 'Visa or e-visa',
        },
        passportRule(countryName, []),
        ...own.rules.filter((rule) => rule.key !== 'visa' && rule.key !== 'funds' && rule.key !== 'passport'),
      ],
    };
  }
  return {
    country,
    countryName,
    passport: pass,
    headline: 'Check visa rules',
    summary: `We have not written ${countryName} rules for your passport yet. Check the official embassy site before you book.`,
    maxVisaFreeDays: null,
    checkedOn: thailandForIndia.checkedOn,
    sources: [],
    specific: false,
    rules: [
      { key: 'visa', title: `${countryName} visa and entry`, sub: 'Check the embassy site for your passport', steps: ['Look up your passport on the official embassy or e-Visa site.'], links: [], urgent: true, attach: 'Visa or e-visa' },
      { ...passportRule(countryName, pass === 'IN' ? [seva] : []), sub: 'What most countries ask for, from the day you land' },
      ...booked,
      insurance,
      money('local currency', 'small shops and transport often take cash only.'),
      esim,
    ],
  };
}

function addDays(date: string, days: number) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** The before-you-go list for one plan, with dates worked out from the first day. `places` are its stops. */
/** The apps of a rule with their page in each store; empty where they are not in it. */
export function storeApps(rule: EntryRule) {
  return (rule.apps ?? []).map((row) => ({
    name: row.name,
    why: row.why,
    android: row.android ? `https://play.google.com/store/apps/details?id=${row.android}` : '',
    ios: row.ios ? `https://apps.apple.com/app/id${row.ios}` : '',
  }));
}

export function planChecks(guide: EntryGuide | null, startDate: string, nights: number, places: string[]) {
  if (!guide) return [];
  // A stop we do not know may well be there, so only a trip made of other places drops a local rule.
  const elsewhere = (rule: EntryRule) => rule.places && places.length > 0 && places.every((place) => !rule.places!.includes(place) && !!areaNamed(place));
  const tooLong = !!guide.stay && nights + 1 > guide.stay.days;
  return guide.rules
    .filter((rule) => !elsewhere(rule))
    .map((rule) => ({
      id: rule.key,
      key: rule.key,
      title: rule.title,
      sub: rule.key === 'visa' && guide.stay && tooLong ? `Your trip is ${nights + 1} days, more than ${guide.stay.days}: ${guide.stay.over}` : rule.sub,
      steps: rule.steps,
      links: rule.links,
      urgent: rule.urgent,
      optional: rule.optional ?? false,
      attach: rule.visaFree && !tooLong ? '' : (rule.attach ?? ''),
      choices: (rule.choices ?? []).map(({ key, label, sub }) => ({ key, label, sub })),
      apps: storeApps(rule),
      opensOn: startDate && rule.opensDaysBefore !== undefined ? addDays(startDate, -rule.opensDaysBefore) : null,
      dueOn: startDate && rule.dueDaysBefore !== undefined ? addDays(startDate, -rule.dueDaysBefore) : null,
    }));
}

export type PassportState = 'ok' | 'renew' | 'missing';

/** The last day a passport has to be valid for: six months after landing. */
export function passportNeededUntil(landing: string) {
  const [year, month, day] = landing.split('-').map(Number);
  // 31 August plus six months is the end of February, not early March.
  const last = new Date(Date.UTC(year, month + 6, 0)).getUTCDate();
  return new Date(Date.UTC(year, month + 5, Math.min(day, last))).toISOString().slice(0, 10);
}

export function passportState(expiry: string | null, landing: string): PassportState {
  if (!expiry) return 'missing';
  return expiry >= passportNeededUntil(landing) ? 'ok' : 'renew';
}
