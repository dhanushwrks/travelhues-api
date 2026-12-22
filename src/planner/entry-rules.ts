/**
 * Entry requirements and the "before you go" list, per destination country
 * and passport. Rules live in code so a correction reaches every plan at
 * once; plans only store which checks are done (`trip_plan_checks.key`).
 *
 * Keep `checkedOn` and the sources current. When a rule changes, update the
 * text, the date and the wiki page `concepts/entry-rules.md`.
 */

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
};

export type EntryGuide = {
  country: string;
  countryName: string;
  passport: string;
  /** Short answer for the visa sheet, e.g. "No visa for up to 30 days". */
  headline: string;
  summary: string;
  maxVisaFreeDays: number | null;
  checkedOn: string;
  sources: EntryLink[];
  /** True when we hold rules written for this passport; false means general advice and official links. */
  specific: boolean;
  rules: EntryRule[];
};

/** Destination names used by the planner, mapped to ISO country codes. */
export const destinationCountry: Record<string, string> = {
  Thailand: 'TH',
  Vietnam: 'VN',
  Japan: 'JP',
  Bali: 'ID',
  Korea: 'KR',
  Andaman: 'IN',
  Kerala: 'IN',
};

const countryNames: Record<string, string> = { TH: 'Thailand', VN: 'Vietnam', JP: 'Japan', ID: 'Indonesia', KR: 'South Korea', IN: 'India' };

const TH_SOURCES: EntryLink[] = [
  { label: 'Royal Thai Embassy, New Delhi: visa exemption', url: 'https://newdelhi.thaiembassy.org/en/visa-exemption-en/' },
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
    'Save the policy PDF to this trip so it is with you offline.',
  ],
  links: [],
  urgent: false,
  optional: true,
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
};

const thailandForIndia: EntryGuide = {
  country: 'TH',
  countryName: 'Thailand',
  passport: 'IN',
  headline: 'No visa for up to 30 days',
  summary:
    'Indian passport holders can visit Thailand for tourism without a visa for up to 30 days (from 15 September 2026; it was 60 days before). Every traveller also files a free Thailand Digital Arrival Card in the 3 days before landing.',
  maxVisaFreeDays: 30,
  checkedOn: '2026-12-21',
  sources: TH_SOURCES,
  specific: true,
  rules: [
    {
      key: 'visa',
      title: 'Visa-free for up to 30 days',
      sub: 'Tourism stays of 30 days or less need no visa',
      steps: [
        'Make sure your whole stay in Thailand is 30 days or less.',
        'Staying longer? Apply for a tourist e-Visa on the official Thai e-Visa site before you fly. Allow a few weeks.',
        'An extension of up to 30 more days can be asked for at an immigration office in Thailand; it is at the officer\'s discretion.',
      ],
      links: [TH_SOURCES[0], TH_SOURCES[2]],
      urgent: true,
    },
    {
      key: 'passport',
      title: 'Passport valid for 6 months',
      sub: 'Counted from the day you land in Thailand',
      steps: [
        'Check the expiry date on every traveller\'s passport, children included.',
        'If any expires within 6 months of landing, renew it before you book flights.',
      ],
      links: [{ label: 'Passport Seva', url: 'https://www.passportindia.gov.in' }],
      urgent: true,
      dueDaysBefore: 30,
    },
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
    },
    {
      key: 'tickets',
      title: 'Return ticket and first stay',
      sub: 'Keep both ready to show at immigration',
      steps: [
        'Attach your flight tickets and your first hotel booking to this trip.',
        'Download them for offline use before you fly.',
      ],
      links: [],
      urgent: false,
    },
    insurance,
    money('baht', 'street food, markets, tuk-tuks and boats are cash-first.'),
    esim,
  ],
};

/** Rules for a passport and destination; general advice and official links when we hold none for that passport. */
export function entryGuide(destination: string, passport: string): EntryGuide | null {
  const country = destinationCountry[destination] ?? (destination.length === 2 ? destination.toUpperCase() : '');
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
        insurance,
      ],
    };
  }
  if (country === 'TH' && pass === 'IN') return thailandForIndia;
  if (country === 'TH') {
    return {
      ...thailandForIndia,
      passport: pass,
      headline: 'Check your passport\'s rules',
      summary:
        'Thailand\'s visa rules depend on your passport. Every non-Thai traveller files the free Thailand Digital Arrival Card in the 3 days before landing.',
      maxVisaFreeDays: null,
      specific: false,
      sources: [{ label: 'Thai e-Visa: who needs a visa', url: 'https://www.thaievisa.go.th' }, TH_SOURCES[1]],
      rules: [
        {
          key: 'visa',
          title: 'Visa for your passport',
          sub: 'Check before you book',
          steps: ['Look up your passport on the official Thai e-Visa site, or ask the Thai embassy where you live.'],
          links: [{ label: 'Thai e-Visa (official)', url: 'https://www.thaievisa.go.th' }],
          urgent: true,
        },
        ...thailandForIndia.rules.filter((rule) => rule.key !== 'visa' && rule.key !== 'funds'),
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
      { key: 'visa', title: `${countryName} visa and entry`, sub: 'Check the embassy site for your passport', steps: ['Look up your passport on the official embassy or e-Visa site.', 'Passports usually need 6 months of validity.'], links: [], urgent: true },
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

/** The before-you-go list for one plan, with dates worked out from the first day. */
export function planChecks(guide: EntryGuide | null, startDate: string, nights: number, done: Set<string>) {
  if (!guide) return [];
  return guide.rules.map((rule) => {
    let urgent = rule.urgent;
    let sub = rule.sub;
    if (rule.key === 'visa' && guide.maxVisaFreeDays && nights + 1 > guide.maxVisaFreeDays) {
      urgent = true;
      sub = `Your trip is ${nights + 1} days, more than ${guide.maxVisaFreeDays}: apply for an e-Visa`;
    }
    return {
      id: rule.key,
      key: rule.key,
      title: rule.title,
      sub,
      steps: rule.steps,
      links: rule.links,
      urgent: urgent && !done.has(rule.key),
      optional: rule.optional ?? false,
      opensOn: startDate && rule.opensDaysBefore !== undefined ? addDays(startDate, -rule.opensDaysBefore) : null,
      dueOn: startDate && rule.dueDaysBefore !== undefined ? addDays(startDate, -rule.dueDaysBefore) : null,
      done: done.has(rule.key),
    };
  });
}
