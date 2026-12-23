import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readForecast, skyOf, TripWeather, usual, type WeatherAsk } from './trip-weather.js';

const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const nasa = (rain: number, mean = 28, range = 8) => ({ properties: { parameter: { T2M: Object.fromEntries(months.map((m) => [m, mean])), T2M_RANGE: Object.fromEntries(months.map((m) => [m, range])), PRECTOTCORR: Object.fromEntries(months.map((m) => [m, rain])) } } });
const day = (date: string, type = 'LIGHT_RAIN') => {
  const [year, month, d] = date.split('-').map(Number);
  return { displayDate: { year, month, day: d }, maxTemperature: { degrees: 31.6 }, minTemperature: { degrees: 24.2 }, daytimeForecast: { weatherCondition: { type, description: { text: 'Light rain' } }, precipitation: { probability: { percent: 45 } } } };
};
const now = Date.parse('2027-01-10T06:00:00Z');
const ask = (n: number, date: string, country = 'Thailand'): WeatherAsk => ({ n, date, place: 'Bangkok', country, lat: 13.75, lng: 100.5 });

describe('trip weather', () => {
  let calls: string[] = [];
  let google: () => Response;
  let climate: () => Response;
  beforeEach(() => {
    calls = [];
    google = () => Response.json({ forecastDays: [day('2027-01-12')] });
    climate = () => Response.json(nasa(1));
    vi.stubEnv('GOOGLE_MAPS_SERVER_KEY', 'made-up');
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(new URL(url).host);
      return url.includes('nasa.gov') ? climate() : google();
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('shows the forecast for close days and the usual weather for later ones', async () => {
    const { days, sources } = await new TripWeather().of([ask(1, '2027-01-12'), ask(2, '2027-02-20')], now);
    expect(days[0]).toMatchObject({ n: 1, kind: 'forecast', sky: 'rain', high: 32, low: 24, rainChance: 45, words: 'Light rain' });
    expect(days[1]).toMatchObject({ n: 2, kind: 'usual', sky: 'sun', high: 32, low: 24, rainChance: null, words: 'Mostly dry', month: 'February' });
    expect(sources.map((s) => s.label)).toEqual(['Source: Includes weather data from Google.', expect.stringContaining('NASA')]);
  });

  it('asks once per place, and not again for the next trip', async () => {
    const weather = new TripWeather();
    await weather.of([ask(1, '2027-01-12'), ask(2, '2027-01-13')], now);
    await weather.of([ask(1, '2027-01-12')], now);
    expect(calls).toHaveLength(2);
  });

  it('falls back to the usual weather when the key may not ask, and stops asking for an hour', async () => {
    google = () => new Response('{}', { status: 403 });
    const weather = new TripWeather();
    expect((await weather.of([ask(1, '2027-01-12')], now)).days[0].kind).toBe('usual');
    await weather.of([ask(1, '2027-01-12')], now + 1000);
    expect(calls.filter((host) => host.startsWith('weather'))).toHaveLength(1);
    await weather.of([ask(1, '2027-01-12')], now + 2 * 3_600_000);
    expect(calls.filter((host) => host.startsWith('weather'))).toHaveLength(2);
  });

  it('does not ask for a forecast where there is none to show, or for far days', async () => {
    await new TripWeather().of([ask(1, '2027-01-12', 'Vietnam'), ask(2, '2027-01-12', 'Indonesia')], now);
    await new TripWeather().of([ask(1, '2027-03-01')], now);
    expect(calls.some((host) => host.startsWith('weather'))).toBe(false);
  });

  it('credits who supplies the forecast in Japan', async () => {
    const { sources } = await new TripWeather().of([ask(1, '2027-01-12', 'Japan')], now);
    expect(sources[1].label).toContain('ウェザーニューズ');
  });

  it('leaves a day out when nobody answers', async () => {
    google = climate = () => new Response('', { status: 500 });
    expect(await new TripWeather().of([ask(1, '2027-01-12')], now)).toEqual({ days: [], sources: [] });
  });

  it('reads the kinds of weather', () => {
    expect(['CLEAR', 'MOSTLY_CLEAR', 'PARTLY_CLOUDY', 'MOSTLY_CLOUDY', 'SCATTERED_THUNDERSTORMS', 'HEAVY_SNOW', 'RAIN_SHOWERS'].map(skyOf)).toEqual(['sun', 'sun', 'partly', 'cloud', 'storm', 'snow', 'rain']);
    expect(readForecast({}).size).toBe(0);
    const all = (n: number) => Array(12).fill(n);
    expect(usual({ rain: all(9), high: all(30), low: all(24) }, 0)).toMatchObject({ sky: 'rain', words: 'Very wet' });
    expect(usual({ rain: all(2), high: all(0), low: all(-8) }, 0)).toMatchObject({ sky: 'snow', words: 'Snow possible' });
  });
});
