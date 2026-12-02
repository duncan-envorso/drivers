import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const photon = {
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.4931, -33.5712] },
      properties: { osm_type: 'W', osm_id: 1, name: 'Atlantis Mall', city: 'Atlantis' },
    },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe('GET /api/places', () => {
  it('asks Photon near the rider and caches the answer', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(photon)));
    vi.stubGlobal('fetch', fetch);
    const res = await GET(new Request('http://x/api/places?q=atlantis%20mall&lat=-33.57&lng=18.49'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      places: [{ id: 'W1', name: 'Atlantis Mall', detail: 'Atlantis', lat: -33.5712, lng: 18.4931 }],
    });
    expect(res.headers.get('cache-control')).toContain('s-maxage=86400');
    const url = new URL(String((fetch.mock.calls[0] as unknown[])[0]));
    expect(url.searchParams.get('q')).toBe('atlantis mall');
    expect(url.searchParams.get('lat')).toBe('-33.57');
  });

  it('refuses a search that is too short', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const res = await GET(new Request('http://x/api/places?q=at'));
    expect(res.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says to use the map when Photon is down', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('busy', { status: 503 })),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await GET(new Request('http://x/api/places?q=atlantis'));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain('Tap the map');
    expect(res.headers.get('cache-control') ?? '').not.toContain('s-maxage');
  });
});
