import { GoogleMapsClient } from './google-maps.client.js';

describe('GoogleMapsClient', () => {
  const client = new GoogleMapsClient();

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('says maps are not set up without a server key', async () => {
    vi.stubEnv('GOOGLE_MAPS_SERVER_KEY', '');
    await expect(client.request('https://x.test', 'a')).rejects.toMatchObject({ status: 503 });
  });

  it('sends the key as a header and hides Google errors', async () => {
    vi.stubEnv('GOOGLE_MAPS_SERVER_KEY', 'server-key');
    const fetcher = vi.fn().mockResolvedValue(new Response('quota exceeded for key', { status: 429 }));
    vi.stubGlobal('fetch', fetcher);
    await expect(client.request('https://x.test', 'a', { q: 1 })).rejects.toMatchObject({
      status: 502,
      message: 'Maps are not available right now',
    });
    expect(fetcher.mock.calls[0][0]).toBe('https://x.test');
    expect(fetcher.mock.calls[0][1].headers['x-goog-api-key']).toBe('server-key');
  });
});
