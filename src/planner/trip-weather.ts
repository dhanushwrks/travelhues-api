import { Injectable, Logger } from '@nestjs/common';
import { monthNames } from '../month-guides/choose.js';
import type { Climate } from '../month-guides/month-guides.types.js';
import { climateUrl, readClimate } from '../month-guides/sources.js';

/** What a day needs to get its weather: a date and a point on the map. */
export type WeatherAsk = { n: number; date: string; place: string; country: string; lat: number; lng: number };
export type Sky = 'sun' | 'partly' | 'cloud' | 'fog' | 'rain' | 'storm' | 'snow';
export type DayWeather = {
  n: number;
  place: string;
  /** `forecast`: what is coming. `usual`: what the month is normally like there. */
  kind: 'forecast' | 'usual';
  sky: Sky;
  high: number;
  low: number;
  /** "Light rain", "Mostly dry". */
  words: string;
  /** Percent, in a forecast only. */
  rainChance: number | null;
  /** The month a `usual` is about. */
  month: string;
};
export type WeatherSource = { label: string; url: string };

const nasa: WeatherSource = { label: 'Usual weather: NASA POWER, averages of 2001 to 2025', url: 'https://power.larc.nasa.gov/' };
const google: WeatherSource = { label: 'Source: Includes weather data from Google.', url: '' };
/** Who supplies Google's forecast in these countries. Google asks for these words as they are. */
const suppliers: Record<string, string> = {
  japan: '気象データ提供：株式会社ウェザーニューズ',
  'south korea': '날씨 정보 제공: 웨더뉴스',
  korea: '날씨 정보 제공: 웨더뉴스',
};
/** Google has no forecast for the first two, and none to show to people for the third. */
const noForecast = new Set(['vietnam', 'china', 'indonesia', 'bali']);

const forecastDays = 10;
const hour = 3_600_000;

type Forecast = Map<string, Omit<DayWeather, 'n' | 'place' | 'kind' | 'month'>>;

/** Google's name of a kind of weather, as one of our icons. */
export function skyOf(type: string): Sky {
  if (/THUNDER/.test(type)) return 'storm';
  if (/SNOW|HAIL|ICE|SLEET/.test(type)) return 'snow';
  if (/RAIN|SHOWER|DRIZZLE/.test(type)) return 'rain';
  if (/FOG|MIST|HAZE/.test(type)) return 'fog';
  if (/^(CLOUDY|MOSTLY_CLOUDY|WINDY)$/.test(type)) return 'cloud';
  if (/PARTLY/.test(type)) return 'partly';
  return 'sun';
}

export function readForecast(data: any): Forecast {
  const found: Forecast = new Map();
  for (const day of data?.forecastDays ?? []) {
    const { year, month, day: date } = day.displayDate ?? {};
    const high = day.maxTemperature?.degrees;
    const low = day.minTemperature?.degrees;
    if (!year || typeof high !== 'number' || typeof low !== 'number') continue;
    const part = day.daytimeForecast ?? {};
    const chance = part.precipitation?.probability?.percent;
    found.set(`${year}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`, {
      sky: skyOf(String(part.weatherCondition?.type ?? '')),
      high: Math.round(high),
      low: Math.round(low),
      words: String(part.weatherCondition?.description?.text ?? ''),
      rainChance: typeof chance === 'number' ? chance : null,
    });
  }
  return found;
}

/** The month as it usually is. An average, so never a promise about one day. */
export function usual(climate: Climate, month: number) {
  const rain = climate.rain[month];
  const high = Math.round(climate.high[month]);
  const cold = high <= 2 && rain > 0.5;
  const sky: Sky = cold ? 'snow' : rain <= 1.5 ? 'sun' : rain <= 4 ? 'partly' : 'rain';
  const words = cold ? 'Snow possible' : rain <= 1.5 ? 'Mostly dry' : rain <= 4 ? 'Some showers' : rain <= 8 ? 'Rain on many days' : 'Very wet';
  return { sky, high, low: Math.round(climate.low[month]), words, rainChance: null, month: monthNames[month] };
}

/**
 * The weather of each day of a trip. Up to ten days ahead it is Google's
 * forecast, where the key may use it; any other day shows what the month is
 * usually like, from NASA. Weather never holds up a trip: what does not answer
 * is left out.
 */
@Injectable()
export class TripWeather {
  private readonly logger = new Logger(TripWeather.name);
  private readonly climates = new Map<string, Climate>();
  /** Google lets a daily forecast be kept for a day; we ask again after three hours. */
  private readonly forecasts = new Map<string, { until: number; days: Forecast }>();
  /** Set when the key may not use the Weather API, so that we do not ask on every trip. */
  private offUntil = 0;

  private async json(url: string, headers: Record<string, string> = {}) {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw Object.assign(new Error(`${new URL(url).host} answered ${response.status}`), { status: response.status });
    return response.json();
  }

  /** NASA's grid is half a degree, so a tenth is close enough to share between towns. */
  private async climate(key: string, lat: number, lng: number) {
    const known = this.climates.get(key);
    if (known) return known;
    const climate = readClimate(await this.json(climateUrl(lat, lng)));
    if (climate) this.climates.set(key, climate);
    return climate;
  }

  private async forecast(key: string, lat: number, lng: number, now: number): Promise<Forecast | null> {
    const known = this.forecasts.get(key);
    if (known && known.until > now) return known.days;
    const apiKey = process.env.GOOGLE_MAPS_SERVER_KEY;
    if (!apiKey || this.offUntil > now) return null;
    if (this.forecasts.size > 2000) this.forecasts.clear();
    const query = new URLSearchParams({ 'location.latitude': String(lat), 'location.longitude': String(lng), days: String(forecastDays), pageSize: String(forecastDays) });
    try {
      const days = readForecast(await this.json(`https://weather.googleapis.com/v1/forecast/days:lookup?${query}`, { 'x-goog-api-key': apiKey }));
      this.forecasts.set(key, { until: now + 3 * hour, days });
      return days;
    } catch (error) {
      if ([401, 403, 429].includes((error as { status?: number }).status ?? 0)) this.offUntil = now + hour;
      throw error;
    }
  }

  private async quietly<T>(call: Promise<T>): Promise<T | null> {
    try {
      return await call;
    } catch (error) {
      this.logger.warn(`Weather: ${(error as Error).message}`);
      return null;
    }
  }

  async of(asks: WeatherAsk[], now = Date.now()): Promise<{ days: DayWeather[]; sources: WeatherSource[] }> {
    const keyOf = (ask: WeatherAsk) => `${ask.lat.toFixed(1)},${ask.lng.toFixed(1)}`;
    // Dates are the day at the place, which can be ahead of UTC or behind it.
    const from = new Date(now - 24 * hour).toISOString().slice(0, 10);
    const to = new Date(now + forecastDays * 24 * hour).toISOString().slice(0, 10);
    const soon = (ask: WeatherAsk) => ask.date >= from && ask.date <= to && !noForecast.has(ask.country.toLowerCase());
    const spots = new Map(asks.map((ask) => [keyOf(ask), ask]));
    const found = new Map(
      await Promise.all(
        [...spots].map(async ([key, { lat, lng }]) => {
          const [climate, forecast] = await Promise.all([this.quietly(this.climate(key, lat, lng)), asks.some((ask) => keyOf(ask) === key && soon(ask)) ? this.quietly(this.forecast(key, lat, lng, now)) : null]);
          return [key, { climate, forecast }] as const;
        }),
      ),
    );
    const sources = new Map<string, WeatherSource>();
    const add = (source: WeatherSource) => sources.set(source.label, source);
    const days = asks.flatMap((ask): DayWeather[] => {
      const { climate, forecast } = found.get(keyOf(ask))!;
      const coming = soon(ask) ? forecast?.get(ask.date) : undefined;
      if (coming) {
        add(google);
        const supplier = suppliers[ask.country.toLowerCase()];
        if (supplier) add({ label: supplier, url: '' });
        return [{ n: ask.n, place: ask.place, kind: 'forecast', month: '', ...coming }];
      }
      if (!climate) return [];
      add(nasa);
      return [{ n: ask.n, place: ask.place, kind: 'usual', ...usual(climate, Number(ask.date.slice(5, 7)) - 1) }];
    });
    return { days, sources: [...sources.values()] };
  }
}
