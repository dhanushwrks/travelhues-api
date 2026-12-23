import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { OptionalUserGuard } from '../auth/optional-user.guard.js';
import { UserGuard } from '../auth/user.guard.js';
import { parseInviteAccount } from '../people/people.parse.js';
import type { Profile } from '../people/people.types.js';
import { PlannerStore } from './planner.store.js';
import { TripWeather } from './trip-weather.js';
import { StoreService } from '../store/store.service.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-multi-')), 'store.json');
process.env.TRIP_FILES_DIR = mkdtempSync(join(tmpdir(), 'th-plan-files-'));
delete process.env.GOOGLE_MAPS_SERVER_KEY;
delete process.env.GEMINI_API_KEY;
process.env.ADMIN_TOKEN = 'test-admin';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;

type Person = { id: string; username: string; displayName: string; email: string; role: 'traveler' | 'tcc' };
const people: Record<string, Person> = {
  aarav: { id: '00000000-0000-4000-8000-0000000000a1', username: 'aarav', displayName: 'Aarav', email: 'a@x.test', role: 'tcc' },
  dev: { id: '00000000-0000-4000-8000-0000000000b1', username: 'dev', displayName: 'Dev', email: 'd@x.test', role: 'traveler' },
  nila: { id: '00000000-0000-4000-8000-0000000000d1', username: 'nila', displayName: 'Nila', email: 'n@x.test', role: 'tcc' },
  meera: { id: '00000000-0000-4000-8000-0000000000c1', username: 'meera', displayName: 'Meera', email: 'm@x.test', role: 'traveler' },
};

const who = { who: 'Couple', budget: 'Comfort', pace: 'Balanced', interests: ['Food'] };

describe('trips to several places over HTTP', () => {
  let app: INestApplication;
  let base = '';

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (who) headers['x-user'] = who;
    const response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };

  beforeAll(async () => {
    const userFrom = (context: ExecutionContext) => {
      const request = context.switchToHttp().getRequest();
      return { request, user: people[request.header('x-user') ?? ''] };
    };
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const { request, user } = userFrom(context);
          if (!user) return false;
          request.user = user;
          return true;
        },
      })
      .overrideGuard(OptionalUserGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const { request, user } = userFrom(context);
          if (user) request.user = user;
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
    await app.get(StoreService).update((draft) => {
      for (const person of Object.values(people)) {
        draft.profiles.push({ ...person, headline: '', bio: '', country: 'IN', countriesTraveled: [], socials: [], avatarUrl: '', coverUrl: '', hidden: false, disabled: false, deletedAt: null } as unknown as Profile);
      }
    });
  });

  afterAll(async () => {
    await app.close();
  });

  const at = (place: string, nights: number | null, country = '', overnight = false) => ({ place, nights, country, overnight });
  type Stop = ReturnType<typeof at>;
  const make = async (places: Stop[], more: Record<string, unknown> = {}, getting: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
    const nights = places.reduce((sum, row) => sum + (row.nights ?? 1) + (row.overnight ? 1 : 0), 0) + (getting.overnight ? 1 : 0);
    const made = await call('dev', 'POST', '/plans', {
      answers: { destination: places[0].country, countries: [...new Set(places.map((row) => row.country))], places, dateMode: 'specific', startDate: '2027-05-04', endDate: `2027-05-${String(4 + nights).padStart(2, '0')}`, ...who, getting: { from: 'Bengaluru', mode: 'Flight', arrive: '', leave: '', ...getting }, ...more },
      mode: 'self',
      ...extra,
    });
    expect(made.body.message ?? '', JSON.stringify(made.body.message)).toBe('');
    return made.body;
  };
  const days = (plan: any) => plan.days.map((d: any) => (d.last ? `${d.place} home` : d.home ? `leaving for ${d.overnight}` : [d.place, ...d.trips.map((t: any) => `+${t.place}`), ...(d.overnight ? [`>${d.overnight}`] : [])].join(' ')));
  const todo = (plan: any) => plan.todo.map((t: any) => `${t.kind} ${t.from ? `${t.from}-` : ''}${t.place} d${t.day}${t.nights ? ` x${t.nights}` : ''}`);
  const links = (rows: any[]) => rows.find((row) => row.partner === 'Aviasales').go;
  const seoulTwice = [at('Seoul', 3, 'Korea'), at('Busan', 2, 'Korea'), at('Seoul', 2, 'Korea')];

  it('goes back to a city: own nights, own stay, and joined when next to itself', async () => {
    let plan = await make(seoulTwice);
    expect(plan).toMatchObject({ title: 'Korea trip', places: ['Seoul', 'Busan', 'Seoul'], countries: ['Korea'], nights: 7 });
    expect(todo(plan)).toEqual(['Flight Seoul d1', 'Stay Seoul d1 x3', 'Move Seoul-Busan d4', 'Stay Busan d4 x2', 'Move Busan-Seoul d6', 'Stay Seoul d6 x2', 'Flight Seoul-home d8']);
    // A hotel for the second visit stays with it.
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 6, kind: 'Stay', title: 'Myeongdong hotel', details: { nights: 2 }, booking: 'attached' })).body;
    const [first, busan, second] = plan.stops;
    const longer = (await call('dev', 'PATCH', `/plans/${plan.id}/stops/${first.id}`, { nights: 4 })).body;
    expect(longer.days[6].items.map((i: any) => i.title)).toContain('Myeongdong hotel');
    expect(longer.todo.some((t: any) => t.kind === 'Stay' && t.day >= 7)).toBe(false);
    // Busan first: the two visits to Seoul meet and become one.
    const joined = (await call('dev', 'PUT', `/plans/${plan.id}/route`, { stops: [busan, first, second].map(({ id, place, nights }: any) => ({ id, place, nights })) })).body;
    expect(joined.stops.map((s: any) => [s.place, s.nights])).toEqual([['Busan', 2], ['Seoul', 5]]);
    expect(joined.days[5].items.map((i: any) => i.title)).toContain('Myeongdong hotel');
    // Same areas from an app before 2027, which sends only names.
    const old = await call('dev', 'POST', '/plans', { answers: { destination: 'South Korea', areas: ['Seoul', 'Busan', 'Seoul'], days: 8, month: 'May 2027', ...who }, mode: 'self' });
    expect(old.body.places).toEqual(['Seoul', 'Busan', 'Seoul']);
    expect(old.body.answers.destination).toBe('Korea');
  });

  it('drafts a second visit with new things to do', async () => {
    const draft = (await call('dev', 'POST', '/planner/drafts', { answers: { destination: 'Korea', places: seoulTwice, countries: ['Korea'], days: 8, month: 'May 2027', ...who } })).body;
    expect(draft.stops.map((s: any) => [s.place, s.nights])).toEqual([['Seoul', 3], ['Busan', 2], ['Seoul', 2]]);
    const seen = draft.days.flatMap((d: any) => d.items.filter((i: any) => i.kind === 'Sight' || i.kind === 'Food').map((i: any) => i.title));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('drafts a calm trip when they only name countries, and a real night journey', async () => {
    const plan = async (more: Record<string, unknown>) => (await call('dev', 'POST', '/planner/drafts', { answers: { month: 'May 2027', ...who, ...more } })).body;
    const three = await plan({ destination: 'Korea', countries: ['Korea', 'Hong Kong', 'Macao'], places: [], days: 10 });
    expect(three.stops.map((s: any) => s.country)).toEqual(['Korea', 'Hong Kong', 'Macao']);
    // Places in Korea only: the other countries still get theirs.
    const open = await plan({ destination: 'Korea', countries: ['Korea', 'Hong Kong', 'Macao'], places: [at('Seoul', null, 'Korea'), at('Hong Kong', null, 'Hong Kong'), at('Macao', null, 'Macao')], days: 8 });
    expect(open.stops.map((s: any) => s.place)).toEqual(['Seoul', expect.not.stringMatching(/^Hong Kong$/), 'Macao Peninsula']);
    const night = await plan({ destination: 'Thailand', countries: ['Thailand'], places: [at('Bangkok', 2, 'Thailand'), at('Chiang Mai', 2, 'Thailand', true)], days: 6 });
    expect(night.days[2].items.at(-1)).toMatchObject({ time: '20:00', kind: 'Train', title: expect.stringContaining('ight train') });
  });

  it('lists the flights of a draft as still to book', async () => {
    const plan = await make([at('Seoul', 2, 'Korea'), at('Kowloon', 2, 'Hong Kong')], {}, {}, {
      mode: 'ai',
      items: [{ day: 3, time: '09:00', kind: 'Flight', title: 'Seoul to Hong Kong by flight', sub: '', source: 'ai' }, { day: 3, time: '15:00', kind: 'Sight', title: 'Avenue of Stars', sub: '', source: 'ai' }],
    });
    expect(plan.days[2].items.map((i: any) => [i.title, i.booking])).toEqual([['Seoul to Hong Kong by flight', 'to_book'], ['Avenue of Stars', 'none']]);
  });

  it('crosses three countries: rules, flights and the map follow the country of the day', async () => {
    const plan = await make([at('Seoul', 3, 'Korea'), at('Hong Kong Island', 3, 'Hong Kong'), at('Macao Peninsula', 1, 'Macao')]);
    expect(plan).toMatchObject({ title: 'Korea, Hong Kong and Macao trip', destination: 'Korea', countries: ['Korea', 'Hong Kong', 'Macao'] });
    expect(plan.stops.every((s: any) => s.lat !== null)).toBe(true);
    expect(plan.entries.map((e: any) => [e.country, e.visits[0].from, e.visits[0].to])).toEqual([['KR', 1, 4], ['HK', 4, 7], ['MO', 7, 8]]);
    const keys = plan.checks.map((c: any) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of ['passport', 'flights', 'insurance']) expect(keys.filter((k: string) => k.startsWith(key))).toEqual([key]);
    expect(keys).toEqual(expect.arrayContaining(['visa', 'visa@HK', 'visa@MO', 'money-sim@HK', 'esim@MO']));
    const slip = plan.checks.find((c: any) => c.key === 'visa@HK');
    expect(slip).toMatchObject({ title: 'Hong Kong registration', country: 'HK', done: false, dueOn: '2027-04-30' });
    expect(plan.checks.find((c: any) => c.key === 'visa@MO')).toMatchObject({ done: true, auto: true, name: 'No visa needed', title: 'No visa needed, Macao' });
    // Out on the first day, home from Macao on the last: two single tickets.
    const [out] = plan.days[0].items;
    const back = plan.days[7].items.at(-1);
    expect(links(out.bookAt)).toMatchObject({ from: 'BLR', to: 'ICN', start: '2027-05-04' });
    expect(links(out.bookAt).end).toBeUndefined();
    expect(links(back.bookAt)).toMatchObject({ from: 'MFM', to: 'BLR', start: '2027-05-11' });
    const hop = plan.todo.find((t: any) => t.kind === 'Move' && t.day === 4);
    expect(links(hop.bookAt)).toMatchObject({ from: 'ICN', to: 'HKG', start: '2027-05-07' });
    // To Macao people take the ferry or the bridge bus.
    const ways = (await call('dev', 'GET', `/plans/${plan.id}/days/7/commutes`)).body.groups[0];
    expect(ways.options.map((o: any) => o.kind)).toEqual(['Ferry', 'Commute']);
    expect(plan.todo.find((t: any) => t.kind === 'Move' && t.day === 7).bookAt).toBeUndefined();
    // Each country ticks on its own.
    const ticked = (await call('dev', 'PATCH', `/plans/${plan.id}/checks/visa@HK`, { done: true })).body;
    expect(ticked.checks.filter((c: any) => c.rule === 'visa' && c.done && !c.auto).map((c: any) => c.key)).toEqual(['visa@HK']);
    // The flight to Hong Kong, once on the trip, leaves from Seoul.
    const flown = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 4, kind: 'Flight', title: 'Flight to Hong Kong', time: '10:00' })).body;
    const flight = flown.days[3].items.find((i: any) => i.title === 'Flight to Hong Kong');
    expect(flight.ride).toMatchObject({ airport: { code: 'ICN' } });
    expect(links(flight.bookAt)).toMatchObject({ from: 'ICN', to: 'HKG' });
    // Without Macao the title follows; a title they typed would not.
    const shorter = (await call('dev', 'PUT', `/plans/${plan.id}/route`, { stops: plan.stops.slice(0, 2).map(({ id, place, nights }: any) => ({ id, place, nights })) })).body;
    expect(shorter.title).toBe('Korea and Hong Kong trip');
    expect(shorter.stops.map((s: any) => s.country)).toEqual(['Korea', 'Hong Kong']);
  });

  it('reads three countries out of one typed name', async () => {
    for (const typed of ['korea-Hongkong-macau', 'Korea, Hong Kong and Macau', 'South Korea & Hong Kong & Macao']) {
      const plan = (await call('dev', 'POST', '/plans', { answers: { destination: typed, days: 10, month: 'May 2027', ...who }, mode: 'self' })).body;
      expect(plan.countries).toEqual(['Korea', 'Hong Kong', 'Macao']);
      expect(plan.stops.reduce((sum: number, s: any) => sum + s.nights, 0)).toBe(9);
    }
    const one = (await call('dev', 'POST', '/plans', { answers: { destination: 'Trinidad and Tobago', days: 5, month: 'May 2027', ...who }, mode: 'self' })).body;
    expect(one.countries).toEqual(['Trinidad and Tobago']);
    // The way people did it before: other countries typed as places of the first.
    const before = (await call('dev', 'POST', '/plans', { answers: { destination: 'South Korea', areas: ['Seoul', 'Hong Kong', 'Macau'], days: 8, month: 'May 2027', ...who }, mode: 'self' })).body;
    expect(before.countries).toEqual(['Korea', 'Hong Kong', 'Macao']);
    expect(before.entries).toHaveLength(3);
  });

  it('says so when a country is entered twice', async () => {
    const plan = await make([at('Seoul', 3, 'Korea'), at('Kowloon', 2, 'Hong Kong'), at('Seoul', 2, 'Korea')]);
    expect(plan.entries.map((e: any) => [e.country, e.visits.length])).toEqual([['KR', 2], ['HK', 1]]);
    expect(plan.checks.find((c: any) => c.key === 'visa').steps[0]).toContain('You enter South Korea twice');
    expect(plan.checks.find((c: any) => c.key === 'visa@HK').steps.join(' ')).not.toContain('twice');
    // A visa for one entry is not enough here.
    const visa = (entries: string) => ({ name: 'Dev', passportCountry: 'IN', passportExpiry: '2033-01-01', isMe: true, visas: [{ country: 'KR', entries, validFrom: '2027-04-01', validUntil: '2027-07-01' }] });
    const me = await call('meera', 'POST', '/me/travelers', { ...visa('single'), name: 'Meera' });
    expect(me.status).toBe(201);
    const hers = (await call('meera', 'POST', '/plans', { answers: { destination: 'Korea', countries: ['Korea', 'Hong Kong'], places: plan.answers.places, dateMode: 'specific', startDate: '2027-05-04', endDate: '2027-05-11', ...who, who: 'Solo' }, mode: 'self' })).body;
    expect(hers.checks.find((c: any) => c.key === 'visa')).toMatchObject({ done: false, sub: "Meera's visa is for one entry, and this trip enters more than once" });
    // The longest passport rule counts from the last country.
    expect(hers.checks.find((c: any) => c.key === 'passport')).toMatchObject({ done: true });
  });

  it('flies between Thailand and Vietnam', async () => {
    const plan = await make([at('Bangkok', 3, 'Thailand'), at('Hanoi', 3, 'Vietnam')]);
    const move = plan.todo.find((t: any) => t.kind === 'Move');
    expect(links(move.bookAt)).toMatchObject({ from: 'BKK', to: 'HAN' });
    // The Thai arrival card opens before Bangkok, the Vietnamese visa is due before Hanoi.
    expect(plan.checks.find((c: any) => c.key === 'tdac').country).toBe('TH');
    expect(plan.checks.find((c: any) => c.key === 'visa@VN').dueOn < '2027-05-07').toBe(true);
    const packing = (await call('dev', 'GET', `/plans/${plan.id}/packing`)).body.ideas.map((i: any) => i.title);
    expect(new Set(packing).size).toBe(packing.length);
  });

  it('takes the night train: no hotel, one way, and back again', async () => {
    let plan = await make([at('Bangkok', 2, 'Thailand'), at('Chiang Mai', 2, 'Thailand', true), at('Bangkok', 1, 'Thailand')]);
    expect(days(plan)).toEqual(['Bangkok', 'Bangkok', 'Bangkok >Chiang Mai', 'Chiang Mai', 'Chiang Mai', 'Bangkok', 'Bangkok home']);
    expect(todo(plan)).toEqual(['Flight Bangkok d1', 'Stay Bangkok d1 x2', 'Move Bangkok-Chiang Mai d3', 'Stay Chiang Mai d4 x2', 'Move Chiang Mai-Bangkok d6', 'Stay Bangkok d6 x1', 'Flight Bangkok-home d7']);
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 3, kind: 'Train', title: 'Train 9', time: '18:40', booking: 'attached', details: { arrive: '07:15' } })).body;
    expect(todo(plan).filter((t: string) => t.startsWith('Move'))).toEqual(['Move Chiang Mai-Bangkok d6']);
    expect(plan.days[3].arrivals).toMatchObject([{ title: 'Train 9', time: '07:15' }]);
    expect(plan.nudges.map((n: any) => n.kind)).toEqual(['early']);
    // A night more in Bangkok: the train moves with the evening it leaves.
    plan = (await call('dev', 'PATCH', `/plans/${plan.id}/stops/${plan.stops[0].id}`, { nights: 3 })).body;
    expect(plan.days[3].items.map((i: any) => i.title)).toContain('Train 9');
    expect(plan.days[3].overnight).toBe('Chiang Mai');
  });

  it('offers to take a hotel night out when a ticket lands the next day', async () => {
    let plan = await make([at('Bangkok', 3, 'Thailand'), at('Chiang Mai', 2, 'Thailand')]);
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 1, kind: 'Stay', title: 'Riverside', details: { nights: 3 } })).body;
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 3, kind: 'Food', title: 'Dinner in Ari' })).body;
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 3, kind: 'Train', title: 'Train 9', time: '18:40', details: { arrive: '07:15' } })).body;
    // On the way already: nobody asks how they get to Chiang Mai.
    expect(todo(plan).some((t: string) => t.startsWith('Move'))).toBe(false);
    const [nudge] = plan.nudges;
    expect(nudge).toMatchObject({ kind: 'overnight', day: 3, title: 'Your train to Chiang Mai takes the night' });
    plan = (await call('dev', 'PATCH', `/plans/${plan.id}/stops/${nudge.stopId}`, nudge.actions[0].body)).body;
    expect(days(plan)).toEqual(['Bangkok', 'Bangkok', 'Bangkok >Chiang Mai', 'Chiang Mai', 'Chiang Mai', 'Chiang Mai home']);
    expect(plan.days[2].items.map((i: any) => i.title)).toEqual(expect.arrayContaining(['Dinner in Ari', 'Train 9']));
    expect(plan.days[0].items.find((i: any) => i.title === 'Riverside').details.nights).toBe(2);
    expect(todo(plan).filter((t: string) => t.startsWith('Stay'))).toEqual(['Stay Chiang Mai d4 x2']);
    // And back: the night comes home to Bangkok.
    plan = (await call('dev', 'PATCH', `/plans/${plan.id}/stops/${nudge.stopId}`, { overnight: false })).body;
    expect(plan.stops.map((s: any) => s.nights)).toEqual([3, 2]);
  });

  it('never touches a booked hotel, and says so', async () => {
    let plan = await make([at('Bangkok', 3, 'Thailand'), at('Chiang Mai', 2, 'Thailand')]);
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 1, kind: 'Stay', title: 'Riverside', details: { nights: 3 }, booking: 'attached' })).body;
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 3, kind: 'Train', title: 'Train 9', time: '18:40', booking: 'attached', details: { arrive: '07:15' } })).body;
    expect(plan.nudges[0].sub).toContain('Riverside is booked for that night');
    plan = (await call('dev', 'PATCH', `/plans/${plan.id}/stops/${plan.nudges[0].stopId}`, plan.nudges[0].actions[0].body)).body;
    expect(plan.days[0].items.find((i: any) => i.title === 'Riverside').details.nights).toBe(3);
  });

  it('leaves home at night and lands the next day', async () => {
    const plan = await make([at('Seoul', 3, 'Korea')], { endDate: '2027-05-08' }, { overnight: true, arrive: 'Morning', leave: 'Evening' });
    expect(days(plan)).toEqual(['leaving for Seoul', 'Seoul', 'Seoul', 'Seoul', 'Seoul home']);
    expect(plan.days[0].items[0]).toMatchObject({ title: 'Bengaluru to Seoul', details: { overnight: true } });
    expect(plan.days[0].items[0].sub).toContain('vernight, arrive the next day in the morning');
    expect(todo(plan)).toEqual(['Flight Seoul d1', 'Stay Seoul d2 x3', 'Flight Seoul-home d5']);
    expect(plan.entries[0].visits[0]).toMatchObject({ from: 2, to: 5 });
    // The arrival card counts from the day they land, 5 May.
    const card = plan.checks.find((c: any) => c.opensOn);
    if (card) expect(card.opensOn).toBe('2027-05-02');
  });

  it('finds out from the ticket that the first night is in the air', async () => {
    let plan = await make([at('Seoul', 4, 'Korea')]);
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 2, kind: 'Sight', title: 'Palace' })).body;
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 1, kind: 'Flight', title: 'BLR to ICN', time: '23:50', booking: 'attached', details: { arrive: '11:30' } })).body;
    expect(plan.days[0].items[0]).toMatchObject({ landsAfter: 1 });
    plan = (await call('dev', 'PATCH', `/plans/${plan.id}/stops/${plan.nudges[0].stopId}`, plan.nudges[0].actions[0].body)).body;
    expect(days(plan)).toEqual(['leaving for Seoul', 'Seoul', 'Seoul', 'Seoul', 'Seoul home']);
    expect(plan.days[1].items.map((i: any) => i.title)).toEqual(['Palace']);
    expect(plan.nudges).toEqual([]);
  });

  it('adds the night in front when the flight on the ticket leaves the evening before', async () => {
    let plan = await make([at('Seoul', 3, 'Korea')], { startDate: '2027-05-05', endDate: '2027-05-08' });
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 1, kind: 'Stay', title: 'Hanok', details: { nights: 3 }, booking: 'attached' })).body;
    const saved = await call('dev', 'POST', `/plans/${plan.id}/bookings`, { startDate: '2027-05-04', bookings: [{ kind: 'Flight', title: 'BLR to ICN', date: '2027-05-04', time: '23:50', details: { arrive: '11:30', arriveDay: 1 } }] });
    expect(saved.body.message ?? '').toBe('');
    expect(days(saved.body)).toEqual(['leaving for Seoul', 'Seoul', 'Seoul', 'Seoul', 'Seoul home']);
    expect(saved.body.days[1]).toMatchObject({ date: '2027-05-05', stay: 'Hanok' });
    const back = (await call('dev', 'POST', `/plans/${plan.id}/undo`, { token: saved.body.undo })).body;
    expect(back.days).toHaveLength(4);
    expect(back.days[0].date).toBe('2027-05-05');
  });

  it('lands before check-in: the room from the night before, or the bags left', async () => {
    let plan = await make([at('Seoul', 3, 'Korea')], { endDate: '2027-05-08' }, { overnight: true });
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 1, kind: 'Flight', title: 'BLR to ICN', time: '18:50', booking: 'attached', details: { arrive: '02:30', arriveDay: 1 } })).body;
    expect(plan.nudges).toMatchObject([{ kind: 'early', day: 2, title: 'You arrive in Seoul at 02:30' }]);
    const [stop] = plan.stops;
    const before = (await call('dev', 'PATCH', `/plans/${plan.id}/stops/${stop.id}`, { early: 'before' })).body;
    expect(before.nudges).toEqual([]);
    expect(before.todo.find((t: any) => t.kind === 'Stay')).toMatchObject({ day: 2, nights: 3, nightBefore: true });
    expect(before.checks.find((c: any) => c.key === 'stay').partners[0].go).toMatchObject({ start: '2027-05-04', end: '2027-05-08' });
    const bags = (await call('dev', 'PATCH', `/plans/${plan.id}/stops/${stop.id}`, { early: 'bags' })).body;
    expect(bags.checks.find((c: any) => c.key === 'stay').partners[0].go).toMatchObject({ start: '2027-05-05', end: '2027-05-08' });
    expect((await call('dev', 'PATCH', `/plans/${plan.id}/stops/${stop.id}`, { early: 'soon' })).status).toBe(400);
  });

  it('flies home late, and says when they are home', async () => {
    const plan = await make([at('Bangkok', 3, 'Thailand')], {}, { leave: 'Night' });
    expect(plan.days[3].items[0].sub).toContain('leave late in the evening, home the next day');
    const flown = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 4, kind: 'Flight', title: 'BKK to BLR', time: '23:50', details: { arrive: '02:40' } })).body;
    expect(flown.days[3].items.at(-1)).toMatchObject({ landsAfter: 1 });
    expect(flown.nudges).toEqual([]);
    expect(todo(flown)).toEqual(['Flight Bangkok d1', 'Stay Bangkok d1 x3']);
  });

  it('goes to Macao for the day: its rules, no hotel', async () => {
    let plan = await make([at('Kowloon', 4, 'Hong Kong'), at('Macao Peninsula', 0, 'Macao')]);
    expect(days(plan)).toEqual(['Kowloon', 'Kowloon', 'Kowloon', 'Kowloon +Macao Peninsula', 'Kowloon home']);
    expect(plan.stops[1]).toMatchObject({ dayTrip: true, nights: 0, day: 4 });
    expect(todo(plan)).toEqual(['Flight Kowloon d1', 'Stay Kowloon d1 x4', 'Flight Kowloon-home d5']);
    expect(plan.entries.map((e: any) => [e.country, e.visits.length])).toEqual([['HK', 2], ['MO', 1]]);
    expect(links(plan.days[4].items.at(-1).bookAt)).toMatchObject({ from: 'HKG', to: 'BLR' });
    expect((await call('dev', 'GET', `/plans/${plan.id}/days/4/commutes`)).body.groups[0]).toMatchObject({ from: 'Kowloon', to: 'Macao Peninsula' });
    // What they plan there goes along when the day trip moves.
    plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day: 4, kind: 'Sight', title: 'Ruins of St Paul' })).body;
    plan = (await call('dev', 'PATCH', `/plans/${plan.id}/stops/${plan.stops[0].id}`, { nights: 3 })).body;
    expect(plan.days[2].items.map((i: any) => i.title)).toEqual(['Ruins of St Paul']);
    // The first place needs a night.
    const wrong = await call('dev', 'PUT', `/plans/${plan.id}/route`, { stops: [{ place: 'Macao Peninsula', nights: 0 }, { place: 'Kowloon', nights: 2 }] });
    expect([wrong.status, wrong.body.message]).toEqual([400, 'Macao Peninsula is first, so it needs a night. A day trip starts from the place before it']);
  });

  it('rides the night bus from Goa to Hampi and back, inside India', async () => {
    const plan = await make([at('Goa', 2, 'Goa'), at('Hampi', 1, 'Goa', true), at('Goa', 0, 'Goa', true)], {}, { mode: 'Train' });
    expect(days(plan)).toEqual(['Goa', 'Goa', 'Goa >Hampi', 'Hampi', 'Hampi >Goa', 'Goa home']);
    expect(plan.days[0].items[0]).toMatchObject({ kind: 'Train' });
    expect(todo(plan).filter((t: string) => t.startsWith('Stay'))).toEqual(['Stay Goa d1 x2', 'Stay Hampi d4 x1']);
    expect(plan.todo.at(-1)).toMatchObject({ kind: 'Flight', from: 'Goa', day: 6 });
  });

  it('keeps bookings in place when the order, the nights or the dates change', async () => {
    let plan = await make([at('Seoul', 2, 'Korea'), at('Kowloon', 2, 'Hong Kong', true), at('Macao Peninsula', 1, 'Macao')]);
    const add = async (day: number, kind: string, title: string, more: object = {}) => {
      plan = (await call('dev', 'POST', `/plans/${plan.id}/items`, { day, kind, title, booking: 'attached', ...more })).body;
    };
    await add(3, 'Flight', 'ICN to HKG', { time: '23:30', details: { arrive: '02:10' } });
    await add(4, 'Stay', 'Harbour hotel', { details: { nights: 2 } });
    await add(6, 'Stay', 'Old town inn', { details: { nights: 1 } });
    const where = (title: string) => plan.days.find((d: any) => d.items.some((i: any) => i.title === title))?.n;
    plan = (await call('dev', 'PATCH', `/plans/${plan.id}/stops/${plan.stops[0].id}`, { nights: 4 })).body;
    expect([where('ICN to HKG'), where('Harbour hotel'), where('Old town inn')]).toEqual([5, 6, 8]);
    const [seoul, hk, macao] = plan.stops.map(({ id, place, nights, country, overnight }: any) => ({ id, place, nights, country, overnight }));
    plan = (await call('dev', 'PUT', `/plans/${plan.id}/route`, { stops: [seoul, { ...macao }, { ...hk, overnight: false }] })).body;
    expect([where('Old town inn'), where('Harbour hotel')]).toEqual([5, 6]);
    plan = (await call('dev', 'PUT', `/plans/${plan.id}/dates`, { startDate: '2027-06-01' })).body;
    expect(plan.days[4]).toMatchObject({ date: '2027-06-05', stay: 'Old town inn' });
  });

  it('makes the route changes Niya suggests, on the right visit', async () => {
    const plan = await make(seoulTwice);
    const [, busan, second] = plan.stops;
    const apply = (changes: object[]) => call('dev', 'POST', `/plans/${plan.id}/changes`, { changes });
    let next = (await apply([{ type: 'nights', stopId: second.id, place: 'Seoul', nights: 3 }, { type: 'addPlace', stopId: busan.id, place: 'Gyeongju', nights: 1 }])).body;
    expect(next.stops.map((s: any) => [s.place, s.nights])).toEqual([['Seoul', 3], ['Busan', 2], ['Gyeongju', 1], ['Seoul', 3]]);
    next = (await apply([{ type: 'addPlace', place: 'Kowloon', country: 'Hong Kong', nights: 2 }, { type: 'overnight', stopId: busan.id, nights: 1 }])).body;
    expect(next).toMatchObject({ title: 'Korea and Hong Kong trip', countries: ['Korea', 'Hong Kong'] });
    expect(next.stops.map((s: any) => [s.place, s.nights, s.overnight])).toEqual([['Seoul', 2, false], ['Busan', 2, true], ['Gyeongju', 1, false], ['Seoul', 3, false], ['Kowloon', 2, false]]);
    const undone = (await call('dev', 'POST', `/plans/${plan.id}/undo`, { token: next.undo })).body;
    expect(undone).toMatchObject({ title: 'Korea trip', countries: ['Korea'] });
    // Apps from before 2027 send only the name.
    expect((await apply([{ type: 'nights', place: 'Busan', nights: 1 }])).body.stops[1].nights).toBe(1);
    expect((await apply([{ type: 'removePlace', stopId: 'gone' }])).status).toBe(409);
  });

  it('opens trips from before 2027 as they were', async () => {
    const plan = await make([at('Bangkok', 2, 'Thailand'), at('Krabi', 2, 'Thailand')]);
    const store = app.get(PlannerStore);
    // As the rows are in the database today: no country, no night journey.
    for (const row of store.filter('stops', (st) => st.planId === plan.id)) await store.put('stops', { id: row.id, planId: row.planId, position: row.position, place: row.place, nights: row.nights, stayName: '', nightlyPaise: 0 });
    const opened = (await call('dev', 'GET', `/plans/${plan.id}`)).body;
    expect(opened.stops.map((s: any) => s.country)).toEqual(['Thailand', 'Thailand']);
    expect(opened.checks.map((c: any) => c.key)).toEqual(plan.checks.map((c: any) => c.key));
    expect(opened.checks.every((c: any) => c.key === c.rule && !c.country && c.title === c.name)).toBe(true);
    expect(opened.entry.country).toBe('TH');
    // The app of today changes nights and sends places without a country.
    const old = (await call('dev', 'PUT', `/plans/${plan.id}/route`, { stops: [...opened.stops, { place: 'Phuket', nights: 1 }].map(({ id, place, nights }: any) => ({ ...(id ? { id } : {}), place, nights })) })).body;
    expect(old.stops.map((s: any) => [s.place, s.country, s.nights])).toEqual([['Bangkok', 'Thailand', 2], ['Krabi', 'Thailand', 2], ['Phuket', 'Thailand', 1]]);
  });

  it('gives the weather of dated days to people on the trip', async () => {
    const asked: any[] = [];
    app.get(TripWeather).of = async (asks) => {
      asked.push(...asks);
      return { days: [], sources: [] };
    };
    const made = await make([at('Seoul', 2, 'Korea'), at('Busan', 1, 'Korea')]);
    expect((await call('dev', 'GET', `/plans/${made.id}/weather`)).status).toBe(200);
    expect(asked[0]).toMatchObject({ n: 1, date: '2027-05-04', place: 'Seoul' });
    expect(asked.at(-1)).toMatchObject({ n: 4, date: '2027-05-07', place: 'Busan' });
    expect((await call('nila', 'GET', `/plans/${made.id}/weather`)).status).toBe(403);
  });
});
