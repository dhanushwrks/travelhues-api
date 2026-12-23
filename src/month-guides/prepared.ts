import { named, type PlaceContent, type PlaceFile } from '../places/place-content.js';
import { weatherWords } from './choose.js';
import type { GuideData, MonthGuide } from './month-guides.types.js';
import { guidePlaces } from './places.js';

/** The guides of a month we researched ourselves, or none. */
export function prepared(content: PlaceContent, month: string): MonthGuide[] {
  const m = Number(month.slice(5));
  return (content.months[month] ?? []).flatMap((id, i): MonthGuide[] => {
    const file = content.places.get(id);
    const place = guidePlaces.find((row) => row.name === file?.place && row.land === file.land);
    const climate = content.climate[id];
    if (!file || !place || !climate || !file.months[m]) return [];
    const at = `${file.checkedOn}T00:00:00.000Z`;
    return [
      {
        id: `${id}-${month}`,
        month,
        land: place.land,
        place: place.name,
        lat: place.lat,
        lng: place.lng,
        position: i + 1,
        status: 'live',
        reason: weatherWords(climate, m - 1),
        high: climate.high[m - 1],
        rain: climate.rain[m - 1],
        growth: null,
        fingerprint: `researched ${file.checkedOn}`,
        data: { ...dataOf(file, m), climate },
        chosenAt: at,
        writtenAt: at,
      },
    ];
  });
}

function dataOf(file: PlaceFile, month: number): Omit<GuideData, 'climate'> {
  const from = named(file);
  const now = file.months[month];
  return {
    summary: file.intro,
    why: now.why.map(from),
    know: file.know.map(from),
    ease: from(file.ease),
    arriving: file.arriving.map(from),
    around: file.around.map(from),
    festivals: now.festivals.map(from),
    food: file.food.map((row) => ({ title: row.name, text: row.text, veg: row.veg, source: from(row).source })),
    scams: file.scams.map(from),
    safety: file.safety.map(from),
    points: file.sights.flatMap((row) => (row.lat === undefined || row.lng === undefined ? [] : [{ name: row.name, kind: 'see' as const, lat: row.lat, lng: row.lng }])),
    trending: [],
    sources: file.sources,
  };
}
