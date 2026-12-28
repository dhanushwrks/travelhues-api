import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module.js';
import { UserGuard } from '../auth/user.guard.js';
import { homeCountry } from './getting-there.js';
import { systemTemplates } from './planner.catalog.js';
import { PlannerStore } from './planner.store.js';

process.env.STORE_PATH = join(mkdtempSync(join(tmpdir(), 'th-saved-')), 'store.json');
process.env.ADMIN_TOKEN = 'test-admin';
for (const key of ['GOOGLE_MAPS_SERVER_KEY', 'GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']) delete process.env[key];

const id = (n: number) => `00000000-0000-4000-8000-0000000000${n}`;

describe('trips saved for later', () => {
  let app: INestApplication;
  let base = '';
  const call = async (method: string, path: string, who = 'asha') => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'x-user': who } });
    const text = await response.text();
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any };
  };
  const [ours] = systemTemplates;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(UserGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const request = context.switchToHttp().getRequest();
          const username = request.headers['x-user'];
          request.user = { id: username === 'asha' ? id(11) : id(12), username, displayName: username, email: `${username}@x.test`, role: 'traveler' };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });
  afterAll(() => app.close());

  it('keeps a trip once, for that person only, and takes it out again', async () => {
    const [a, b] = await Promise.all([call('PUT', `/planner/templates/${ours.id}/saved`), call('PUT', `/planner/templates/${ours.id}/saved`)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    const { body } = await call('GET', '/me/saved/trips');
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ id: ours.id, country: 'Thailand', homeCountry: 'Thailand', saves: 1 });
    expect(body[0].savedAt).toBeTruthy();
    expect((await call('GET', '/me/saved/trips', 'ravi')).body).toEqual([]);
    expect((await call('GET', `/planner/templates/${ours.id}`)).body.saves).toBe(1);

    expect((await call('DELETE', `/planner/templates/${ours.id}/saved`, 'ravi')).status).toBe(200);
    expect((await call('GET', '/me/saved/trips')).body).toHaveLength(1);
    expect((await call('DELETE', `/planner/templates/${ours.id}/saved`)).body).toEqual({ saved: false });
    expect((await call('GET', '/me/saved/trips')).body).toEqual([]);
    expect((await call('PUT', '/planner/templates/nothing-here/saved')).status).toBe(404);
  });

  it('leaves out a trip that was taken down, and brings it back', async () => {
    const store = app.get(PlannerStore);
    const trip = { ...ours, id: id(50), slug: 'my-kerala', country: 'Kerala', status: 'live' as const };
    await store.put('templates', trip);
    expect((await call('PUT', '/planner/templates/my-kerala/saved')).status).toBe(200);
    expect((await call('GET', '/me/saved/trips')).body[0]).toMatchObject({ id: trip.id, homeCountry: 'India' });
    await store.put('templates', { ...trip, status: 'draft' });
    expect((await call('GET', '/me/saved/trips')).body).toEqual([]);
    expect((await call('PUT', '/planner/templates/my-kerala/saved', 'ravi')).status).toBe(404);
    await store.put('templates', trip);
    expect((await call('GET', '/me/saved/trips')).body).toHaveLength(1);
  });

  it('knows the country of a region or a city', () => {
    expect(['Kerala', 'Bali', 'Dubai', 'Thailand', 'south korea', 'Hong Kong', 'Atlantis'].map(homeCountry)).toEqual(['India', 'Indonesia', 'United Arab Emirates', 'Thailand', 'Korea', 'Hong Kong', 'Atlantis']);
  });
});
