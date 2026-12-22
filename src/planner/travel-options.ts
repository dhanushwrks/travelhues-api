import { areaNamed } from './planner.areas.js';
import { destinationFor } from './planner.catalog.js';
import { addDays } from './plan-builder.js';
import type { Answers } from './planner.types.js';

/**
 * Stand-ins for the Skyscanner and Booking.com feeds. Times and prices are
 * samples (`sample: true`) and carry no airline or hotel names, because a made
 * up fare next to a real name would read as a real one. Each list has a link
 * to the partner's own search, filled in with the traveler's dates and people.
 * When the real feeds are connected, only these two functions change.
 */

const nightly: Record<Answers['budget'], number> = { Budget: 1600, Comfort: 4200, Luxury: 14500 };

/** Rough one-way sample fare and hours in the air from India. */
const far: Record<string, [number, number]> = { Thailand: [9200, 4], Vietnam: [11200, 5], Japan: [24500, 9], Bali: [15500, 7], Andaman: [6200, 2.5], Kerala: [4300, 1.5], Korea: [23500, 8] };

const clock = (hours: number) => {
  const minutes = Math.round((((hours % 24) + 24) % 24) * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
const span = (hours: number) => `${Math.floor(hours)} h${Math.round((hours % 1) * 60) ? ` ${Math.round((hours % 1) * 60)} min` : ''}`;

/** Hours ahead of India, so arrival times are local times. */
const aheadOfIndia: Record<string, number> = { Thailand: 1.5, Vietnam: 1.5, Japan: 3.5, Korea: 3.5, 'South Korea': 3.5, Bali: 2.5 };

export function flightOptions(answers: Answers, from: string) {
  const destination = destinationFor(answers.destination);
  const code = (value: string | undefined) => (value && /^[A-Z]{3}$/.test(value) ? value : '');
  const to = code(areaNamed(answers.areas[0] ?? '')?.airport) || code(destination.airports[0]);
  const back = code(areaNamed(answers.areas.at(-1) ?? '')?.airport) || code(destination.airports[1]);
  const [fare, hours] = far[destination.name] ?? [18000, 7];
  const ahead = aheadOfIndia[destination.name] ?? 0;
  const seats = answers.adults + answers.children;
  const style = answers.budget === 'Luxury' ? 3.2 : 1;
  const total = (one: number) => Math.round(((one * 2 * style * (seats + answers.infants * 0.15)) / 100)) * 100;
  const option = (id: string, title: string, stops: string, leave: number, length: number, home: number, one: number, note: string) => ({
    id,
    title,
    stops,
    outDepart: clock(leave),
    outArrive: clock(leave + length + ahead),
    homeDepart: clock(home),
    homeArrive: clock(home + length - ahead),
    duration: span(length),
    note,
    price: total(one),
  });
  const options = [
    option('best', 'Best mix', 'Non-stop', 6.5, hours, 16, fare, 'Cabin and 20 kg check-in bag'),
    option('cheap', 'Cheapest', '1 stop', 22.25, hours + 4.5, 9.5, fare * 0.76, 'Cabin bag only'),
    option('late', 'Evening, non-stop', 'Non-stop', 19.75, hours, 20.5, fare * 1.18, 'Free date change'),
  ];
  const specific = answers.dateMode === 'specific';
  const short = (date: string) => date.slice(2).replaceAll('-', '');
  const month = answers.startDate.slice(2, 7).replace('-', '');
  const params = new URLSearchParams({ adultsv2: String(answers.adults), cabinclass: answers.budget === 'Luxury' ? 'business' : 'economy' });
  const ages = [...Array<number>(answers.children).fill(8), ...Array<number>(answers.infants).fill(1)];
  if (ages.length) params.set('childrenv2', ages.join('|'));
  if (!specific) {
    params.set('oym', month);
    params.set('iym', month);
  }
  const dates = specific ? `${short(answers.startDate)}/${short(addDays(answers.startDate, answers.days - 1))}/` : '';
  const url =
    from && to
      ? `https://www.skyscanner.co.in/transport/flights/${from.toLowerCase()}/${to.toLowerCase()}/${dates}?${params}`
      : 'https://www.skyscanner.co.in/';
  return { sample: true, partner: 'Skyscanner', from, to, back, options, url };
}

export function stayOptions(place: string, answers: Answers, checkIn: string, nights: number) {
  const base = nightly[answers.budget];
  const rooms = Math.max(1, Math.ceil((answers.adults + answers.children) / 3));
  const country = destinationFor(answers.destination).name;
  const search = (words: string) => {
    const params = new URLSearchParams({
      ss: [words, place, place === country ? '' : country].filter(Boolean).join(' '),
      group_adults: String(answers.adults),
      group_children: String(answers.children + answers.infants),
      no_rooms: String(rooms),
    });
    if (checkIn) {
      params.set('checkin', checkIn);
      params.set('checkout', addDays(checkIn, nights));
    }
    return `https://www.booking.com/searchresults.html?${params}`;
  };
  const kinds: [string, string, string, number, string][] =
    answers.budget === 'Budget'
      ? [
          ['hostel', 'Social hostel', 'Private or dorm beds, near transport', 0.7, 'hostel'],
          ['guesthouse', 'Family guesthouse', 'Breakfast, quiet street', 1, 'guesthouse'],
          ['hotel', 'Simple central hotel', 'Air conditioning, walk to dinner', 1.25, 'budget hotel'],
        ]
      : answers.budget === 'Luxury'
        ? [
            ['resort', 'Five-star resort', 'Pool, spa, breakfast', 1, 'luxury resort'],
            ['villa', 'Private pool villa', 'Kitchen and staff', 1.4, 'private pool villa'],
            ['boutique', 'Design hotel', 'Small, best address in town', 0.85, 'boutique hotel'],
          ]
        : [
            ['boutique', 'Boutique hotel', 'Breakfast, walk to the sights', 1, 'boutique hotel'],
            ['view', 'Hotel with a pool', 'Pool and family rooms', 1.25, 'hotel with pool'],
            ['apartment', 'Serviced apartment', 'Kitchen and laundry', 0.9, 'apartment'],
          ];
  return {
    sample: true,
    partner: 'Booking.com',
    place,
    nights,
    options: kinds.map(([id, title, sub, factor, words]) => ({
      id,
      title: `${title} in ${place}`,
      sub,
      nightly: Math.round((base * factor * rooms) / 50) * 50,
      total: (Math.round((base * factor * rooms) / 50) * 50) * nights,
      url: search(words),
    })),
    url: search(''),
  };
}
