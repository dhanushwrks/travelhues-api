import { Injectable } from '@nestjs/common';

export type LookupRequest = {
  mode: 'train' | 'flight';
  pnr: string;
  date: string;
};

export type LookupLeg = {
  title: string;
  provider: string;
  fromPlace: string;
  toPlace: string;
  startAt: string;
  endAt: string;
  details: Record<string, string | number | boolean>;
  source: 'simulated_lookup';
  simulated: true;
};

const trains = [
  { number: '12951', name: 'Mumbai Rajdhani', from: 'MMCT', to: 'NDLS', coach: '3A' },
  { number: '12627', name: 'Karnataka Express', from: 'SBC', to: 'NZM', coach: 'SL' },
  { number: '22691', name: 'Rajdhani Express', from: 'SBC', to: 'NZM', coach: '2A' },
  { number: '12245', name: 'Howrah Duronto', from: 'HWH', to: 'YPR', coach: '3A' },
];

const flights = [
  { airline: 'IndiGo', code: '6E', from: 'DEL', to: 'GOI' },
  { airline: 'Air India', code: 'AI', from: 'BOM', to: 'COK' },
  { airline: 'Vistara', code: 'UK', from: 'BLR', to: 'DEL' },
  { airline: 'Akasa Air', code: 'QP', from: 'HYD', to: 'BOM' },
];

/**
 * PNR lookup. `off` (the production default) returns nothing.
 * `simulated` and `provider` both return deterministic sample legs until a
 * paid train or flight API is connected. `provider` does not pretend the
 * sample is live.
 */
@Injectable()
export class TransportLookup {
  mode() {
    const value = (process.env.TRANSPORT_LOOKUP ?? 'off').trim().toLowerCase();
    if (value === 'simulated' || value === 'provider') return value;
    return 'off';
  }

  enabled() {
    return this.mode() !== 'off';
  }

  lookup(input: LookupRequest): LookupLeg | null {
    if (!this.enabled()) return null;
    const index = hash(input.pnr);
    const day = input.date || new Date().toISOString().slice(0, 10);
    const departHour = 6 + (index % 10);
    const departMin = (index % 4) * 15;
    const durationHours = 2 + (index % 8);
    const startAt = stamp(day, departHour, departMin);
    const endAt = addHours(startAt, durationHours);
    if (input.mode === 'train') {
      const train = trains[index % trains.length];
      return {
        title: `${train.number} ${train.name}`,
        provider: 'Indian Railways',
        fromPlace: train.from,
        toPlace: train.to,
        startAt,
        endAt,
        source: 'simulated_lookup',
        simulated: true,
        details: {
          trainNumber: train.number,
          className: train.coach,
          minutes: durationHours * 60,
          sample: true,
        },
      };
    }
    const flight = flights[index % flights.length];
    const number = 100 + (index % 800);
    return {
      title: `${flight.code} ${number} ${flight.from} to ${flight.to}`,
      provider: flight.airline,
      fromPlace: flight.from,
      toPlace: flight.to,
      startAt,
      endAt,
      source: 'simulated_lookup',
      simulated: true,
      details: {
        flightNumber: `${flight.code}${number}`,
        minutes: durationHours * 60,
        sample: true,
      },
    };
  }
}

function hash(value: string) {
  let n = 0;
  for (const char of value) n = (n * 33 + char.charCodeAt(0)) >>> 0;
  return n;
}

function stamp(day: string, hour: number, minute: number) {
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return `${day}T${hh}:${mm}`;
}

function addHours(start: string, hours: number) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(start);
  if (!match) return start;
  const parsed = new Date(`${match[1]}T${match[2]}:${match[3]}:00Z`);
  parsed.setUTCHours(parsed.getUTCHours() + hours);
  return parsed.toISOString().slice(0, 16);
}
