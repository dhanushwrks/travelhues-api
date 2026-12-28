/**
 * What people call a country, and its ISO code. The names on the left of
 * `spellings` are how people type them; the ones on the right are ours. No
 * imports: everything in the planner can use this.
 */
const spellings: Record<string, string> = {
  'south korea': 'Korea',
  'republic of korea': 'Korea',
  hongkong: 'Hong Kong',
  'hong kong sar': 'Hong Kong',
  macau: 'Macao',
  'macau sar': 'Macao',
  'macao sar': 'Macao',
  'viet nam': 'Vietnam',
  'the philippines': 'Philippines',
  'the maldives': 'Maldives',
  uae: 'United Arab Emirates',
  usa: 'United States',
  us: 'United States',
  america: 'United States',
  uk: 'United Kingdom',
  'great britain': 'United Kingdom',
  england: 'United Kingdom',
  scotland: 'United Kingdom',
  'the netherlands': 'Netherlands',
  holland: 'Netherlands',
  'czech republic': 'Czechia',
  türkiye: 'Turkey',
  turkiye: 'Turkey',
  srilanka: 'Sri Lanka',
  andamans: 'Andaman',
  'andaman and nicobar': 'Andaman',
  'andaman and nicobar islands': 'Andaman',
};

/** Countries we hold no rules or places for. Enough to look them up on the map and give the general advice. */
export const otherCountries: Record<string, string> = {
  Argentina: 'AR', Armenia: 'AM', Australia: 'AU', Austria: 'AT', Azerbaijan: 'AZ', Bahrain: 'BH', Bangladesh: 'BD', Belgium: 'BE', Brazil: 'BR', Brunei: 'BN',
  Cambodia: 'KH', Canada: 'CA', China: 'CN', Croatia: 'HR', Czechia: 'CZ', Denmark: 'DK', Egypt: 'EG', Estonia: 'EE', Finland: 'FI', France: 'FR', Georgia: 'GE',
  Germany: 'DE', Greece: 'GR', Hungary: 'HU', Iceland: 'IS', Ireland: 'IE', Italy: 'IT', Jordan: 'JO', Kenya: 'KE', Kyrgyzstan: 'KG', Laos: 'LA', Latvia: 'LV',
  Lithuania: 'LT', Luxembourg: 'LU', Malta: 'MT', Mexico: 'MX', Mongolia: 'MN', Morocco: 'MA', Myanmar: 'MM', Netherlands: 'NL', 'New Zealand': 'NZ', Norway: 'NO',
  Oman: 'OM', Peru: 'PE', Poland: 'PL', Portugal: 'PT', Qatar: 'QA', Russia: 'RU', 'Saudi Arabia': 'SA', Seychelles: 'SC', Singapore: 'SG', Slovakia: 'SK',
  Slovenia: 'SI', 'South Africa': 'ZA', Spain: 'ES', 'Sri Lanka': 'LK', Sweden: 'SE', Switzerland: 'CH', Taiwan: 'TW', Tanzania: 'TZ', Turkey: 'TR',
  'United Arab Emirates': 'AE', 'United Kingdom': 'GB', 'United States': 'US', Uzbekistan: 'UZ',
  // People say the city and mean the trip.
  Dubai: 'AE', 'Abu Dhabi': 'AE',
};

/** Countries where one Schengen visa is enough. */
export const schengen = new Set('AT BE BG CH CZ DE DK EE ES FI FR GR HR HU IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK'.split(' '));

const squeeze = (text = '') => text.trim().replace(/\s+/g, ' ');

/** Countries and parts of countries the planner has places or rules for. */
const planned = ['Thailand', 'Indonesia', 'Malaysia', 'Vietnam', 'Japan', 'Bali', 'Andaman', 'Kerala', 'Korea', 'Nepal', 'Bhutan', 'Maldives', 'Mauritius', 'Philippines', 'Kazakhstan', 'Fiji', 'Hong Kong', 'Macao', 'China', 'Georgia', 'Armenia', 'Azerbaijan', 'Sri Lanka'];
const proper = new Map([...planned, ...Object.keys(otherCountries)].map((name) => [name.toLowerCase(), name]));

/** The name we use for a place people typed: "Macau" is Macao, "korea" is Korea. Unknown names stay as they are. */
export function ourName(typed: string) {
  const name = squeeze(typed);
  return spellings[name.toLowerCase()] ?? proper.get(name.toLowerCase()) ?? name;
}

const regions = new Intl.DisplayNames(['en'], { type: 'region' });

/** Our name of a country from its code: "Korea", not "South Korea". */
export function countryName(code: string) {
  if (!/^[A-Z]{2}$/.test(code)) return '';
  return ourName(regions.of(code) ?? '').replace(/ SAR China$/, '');
}

/** "Korea", "Korea and Macao", "Korea, Hong Kong and Macao", "Korea, Hong Kong + 3 more". */
export function joinNames(names: string[]) {
  if (names.length > 4) return `${names.slice(0, 2).join(', ')} + ${names.length - 2} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
}
