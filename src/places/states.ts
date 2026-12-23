import { Injectable, NotFoundException } from '@nestjs/common';
import { monthNames } from '../month-guides/choose.js';
import { guidePlaces } from '../month-guides/places.js';
import { bestWords, monthLevels, withBest, type Level } from './best-months.js';
import { PlaceContent, slug, type FreePhoto, type StateFile } from './place-content.js';

/** Where most trips in India go, for when nothing else decides the order. */
const popular = ['rajasthan', 'kerala', 'goa', 'himachal-pradesh', 'uttarakhand', 'uttar-pradesh', 'tamil-nadu', 'karnataka', 'maharashtra', 'jammu-and-kashmir', 'delhi', 'andaman', 'gujarat', 'west-bengal', 'meghalaya', 'sikkim', 'punjab', 'madhya-pradesh', 'ladakh', 'assam', 'odisha', 'puducherry'];

/** Sights that are known on their own page by another name. */
const pageOf: Record<string, string> = { alappuzha: 'alleppey', 'fort-kochi': 'kochi', 'radhanagar-beach': 'havelock' };

const wikipedia = (title: string) => ({ label: `Wikipedia: ${title}`, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replaceAll(' ', '_'))}` });

/** Turns the article a line was checked against into its source. */
const from = <T extends { wiki: string; photo?: FreePhoto }>({ wiki, photo, ...row }: T) => ({ ...row, photo: photo ?? null, source: wikipedia(wiki) });

const istMonth = (now: Date) => new Date(now.getTime() + 5.5 * 3_600_000).getUTCMonth() + 1;

/** The states and union territories of India, from `content/states`. */
@Injectable()
export class StatesService {
  constructor(private readonly content: PlaceContent) {}

  /** For the cards: those with a festival soon and good weather now come first. */
  list(now = new Date()) {
    const month = istMonth(now);
    const rows = [...this.content.states.values()].map((file) => {
      const next = [month, (month % 12) + 1].flatMap((m) => file.festivals.filter((row) => row.months.includes(m)).map((row) => `${row.title} in ${monthNames[m - 1]}`))[0] ?? '';
      const rank = popular.indexOf(file.id);
      return {
        order: Number(!next) + Number(this.months(file)[month - 1] !== 'best') + (rank < 0 ? popular.length : rank) / 100,
        state: { id: file.id, name: file.name, region: file.region, culture: file.culture, next, lat: file.lat, lng: file.lng, places: file.sights.length, photo: file.photo ?? null },
      };
    });
    return { states: rows.sort((a, b) => a.order - b.order).map((row) => row.state) };
  }

  /** Every place in every state. The app sorts them by distance itself, so we never learn where someone is. */
  places() {
    return { places: [...this.content.states.values()].flatMap((file) => file.sights.map((row) => ({ stateId: file.id, state: file.name, ...this.sight(row) }))) };
  }

  state(id: string) {
    const file = this.content.states.get(id);
    if (!file) throw new NotFoundException('We have no page about this state yet');
    const months = this.months(file);
    return {
      id,
      place: file.name,
      country: 'India',
      region: file.region,
      cover: '',
      checkedOn: file.checkedOn,
      tagline: file.tagline,
      culture: file.culture,
      intro: file.intro,
      capital: file.capital,
      languages: file.languages,
      lat: file.lat,
      lng: file.lng,
      photo: file.photo ?? null,
      months,
      best: bestWords(months),
      climate: file.climate,
      permit: file.permit ?? null,
      sights: file.sights.map((row) => this.sight(row)),
      food: file.food.map(from),
      festivals: file.festivals.map(({ months: _, ...row }) => from(row)),
      history: file.history.map(from),
      arts: file.arts.map(from),
      sources: [
        { label: 'Facts checked against Wikipedia, one article for each line', url: `https://en.wikipedia.org/wiki/${encodeURIComponent(file.wiki.replaceAll(' ', '_'))}` },
        { label: 'Weather: NASA POWER, averages of 2001 to 2025', url: 'https://power.larc.nasa.gov/' },
        { label: 'State outline and some map positions: OpenStreetMap contributors, ODbL', url: 'https://www.openstreetmap.org/copyright' },
        ...(file.permit ? [file.permit.source] : []),
      ],
    };
  }

  private sight(row: StateFile['sights'][number]) {
    const own = pageOf[slug(row.name)] ?? slug(row.name);
    return { ...from(row), area: row.area, page: guidePlaces.some((place) => slug(place.name) === own) ? own : '' };
  }

  /** The months people go win from the numbers, as with countries. */
  private months(file: StateFile): Level[] {
    return withBest(monthLevels(file.climate), file.best);
  }
}
