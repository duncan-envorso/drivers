import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const google = vi.hoisted(() => ({
  googleKey: vi.fn<() => string | null>(() => null),
  googleAutocomplete: vi.fn(async () => [] as unknown[]),
  googlePlacePosition: vi.fn(async () => null as unknown),
}));
vi.mock('@/lib/google-places', async () => ({
  ...google,
  cleanSession: (v: string | null) => (v && /^[A-Za-z0-9-]{8,64}$/.test(v) ? v : null),
}));

const area = vi.hoisted(() => ({ getPickupArea: vi.fn(async () => null as unknown) }));
vi.mock('@/lib/pickup-area', async () => area);

// Atlantis, roughly.
const ATLANTIS = {
  shapes: [{ type: 'MultiPolygon', coordinates: [[[[18.45, -33.6], [18.54, -33.6], [18.54, -33.53], [18.45, -33.53], [18.45, -33.6]]]] }],
  bbox: [18.45, -33.6, 18.54, -33.53],
};

import { GET as details } from './details/route';
import { GET } from './route';

const photon = (name: string) => ({
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.4931, -33.5712] },
      properties: { osm_type: 'W', osm_id: 1, name, city: 'Atlantis' },
    },
  ],
});
const fromGoogle = { id: 'Gabc', name: '5 Loerie Ave', detail: 'Robinvale, Cape Town', googlePlaceId: 'abc' };
const session = { 'x-search-session': 'session-1234' };

beforeEach(() => {
  google.googleKey.mockReturnValue(null);
  google.googleAutocomplete.mockResolvedValue([]);
  google.googlePlacePosition.mockResolvedValue(null);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GET /api/places', () => {
  it('only suggests pickups inside our zones', async () => {
    area.getPickupArea.mockResolvedValueOnce(ATLANTIS);
    const both = {
      features: [
        ...photon('Shoprite Atlantis').features,
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.42, -33.92] },
          properties: { osm_type: 'N', osm_id: 2, name: 'Shoprite Cape Town', city: 'Cape Town' },
        },
      ],
    };
    const fetch = vi.fn(async () => new Response(JSON.stringify(both)));
    vi.stubGlobal('fetch', fetch);
    google.googleKey.mockReturnValue('key');
    google.googleAutocomplete.mockResolvedValue([fromGoogle]);
    const res = await GET(new Request('http://x/api/places?q=5%20Shoprite&end=pickup', { headers: session }));
    const body = await res.json();
    expect(body.places.map((p: { name: string }) => p.name)).toEqual(['5 Loerie Ave', 'Shoprite Atlantis']);
    const url = new URL(String((fetch.mock.calls[0] as unknown[])[0]));
    expect(url.searchParams.get('bbox')).toBe('18.45,-33.6,18.54,-33.53');
    expect(google.googleAutocomplete).toHaveBeenCalledWith('5 Shoprite', null, 'session-1234', ATLANTIS);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('leaves drop-off search wide', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(photon('Canal Walk'))));
    vi.stubGlobal('fetch', fetch);
    await GET(new Request('http://x/api/places?q=canal%20walk&end=dropoff', { headers: session }));
    expect(area.getPickupArea).not.toHaveBeenCalled();
    expect(new URL(String((fetch.mock.calls[0] as unknown[])[0])).searchParams.get('bbox')).toBe('18.25,-34.4,19,-33.25');
  });

  it('asks Photon near the rider and caches the answer', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(photon('Atlantis Mall'))));
    vi.stubGlobal('fetch', fetch);
    google.googleKey.mockReturnValue('key');
    const res = await GET(
      new Request('http://x/api/places?q=atlantis%20mall&lat=-33.57&lng=18.49', { headers: session }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      places: [{ id: 'W1', name: 'Atlantis Mall', detail: 'Atlantis', lat: -33.5712, lng: 18.4931 }],
      canSearchMore: true,
    });
    expect(res.headers.get('cache-control')).toContain('s-maxage=86400');
    expect(google.googleAutocomplete).not.toHaveBeenCalled();
    const url = new URL(String((fetch.mock.calls[0] as unknown[])[0]));
    expect(url.searchParams.get('q')).toBe('atlantis mall');
    expect(url.searchParams.get('lat')).toBe('-33.57');
  });

  it('asks Google for a house number OpenStreetMap lacks, and does not cache it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(photon('Loerie Avenue')))),
    );
    google.googleKey.mockReturnValue('key');
    google.googleAutocomplete.mockResolvedValue([fromGoogle]);
    const res = await GET(new Request('http://x/api/places?q=5%20Loerie%20Ave', { headers: session }));
    const body = await res.json();
    expect(body.places.map((p: { name: string }) => p.name)).toEqual(['5 Loerie Ave', 'Loerie Avenue']);
    expect(google.googleAutocomplete).toHaveBeenCalledWith('5 Loerie Ave', null, 'session-1234', null);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('does not cache a Photon-only answer that wanted Google', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(photon('Loerie Avenue')))),
    );
    const res = await GET(new Request('http://x/api/places?q=5%20Loerie%20Ave', { headers: session }));
    expect((await res.json()).places).toHaveLength(1);
    expect(google.googleAutocomplete).not.toHaveBeenCalled();
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('refuses a search that is too short', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const res = await GET(new Request('http://x/api/places?q=at'));
    expect(res.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('still answers from Google for an address when Photon is down', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('busy', { status: 503 })),
    );
    google.googleKey.mockReturnValue('key');
    google.googleAutocomplete.mockResolvedValue([fromGoogle]);
    const res = await GET(new Request('http://x/api/places?q=5%20Loerie%20Ave', { headers: session }));
    expect(res.status).toBe(200);
    expect((await res.json()).places).toEqual([fromGoogle]);
  });

  it('says to use the map when nothing works', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('busy', { status: 503 })),
    );
    const res = await GET(new Request('http://x/api/places?q=atlantis'));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain('Tap the map');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

describe('GET /api/places?more=1', () => {
  it('asks Google only, when the rider taps Search more', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    google.googleKey.mockReturnValue('key');
    google.googleAutocomplete.mockResolvedValue([fromGoogle]);
    const res = await GET(new Request('http://x/api/places?q=Robinvale%20clinic&more=1', { headers: session }));
    expect(await res.json()).toEqual({ places: [fromGoogle] });
    expect(fetch).not.toHaveBeenCalled();
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('does not ask Google without a session, a key or 4 letters', async () => {
    google.googleKey.mockReturnValue('key');
    await GET(new Request('http://x/api/places?q=Robinvale&more=1'));
    await GET(new Request('http://x/api/places?q=Rob&more=1', { headers: session }));
    google.googleKey.mockReturnValue(null);
    await GET(new Request('http://x/api/places?q=Robinvale&more=1', { headers: session }));
    expect(google.googleAutocomplete).not.toHaveBeenCalled();
  });

  it('offers Search more only when Google is set up and was not used', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(photon('Atlantis Mall')))));
    expect((await (await GET(new Request('http://x/api/places?q=atlantis'))).json()).canSearchMore).toBe(false);
    google.googleKey.mockReturnValue('key');
    expect((await (await GET(new Request('http://x/api/places?q=atlantis'))).json()).canSearchMore).toBe(true);
  });

  it('does not ask Google by itself for a search that is not an address', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ features: [] }))));
    google.googleKey.mockReturnValue('key');
    const res = await GET(new Request('http://x/api/places?q=Robinvale%20clinic', { headers: session }));
    expect(google.googleAutocomplete).not.toHaveBeenCalled();
    expect(res.headers.get('cache-control')).toContain('s-maxage');
  });
});

describe('GET /api/places/details', () => {
  it('returns the position of a Google place', async () => {
    google.googlePlacePosition.mockResolvedValue({ lat: -33.58, lng: 18.5 });
    const res = await details(new Request('http://x/api/places/details?id=ChIJabc123456', { headers: session }));
    expect(await res.json()).toEqual({ lat: -33.58, lng: 18.5 });
    expect(google.googlePlacePosition).toHaveBeenCalledWith('ChIJabc123456', 'session-1234');
  });

  it('refuses a bad id and reports a failed lookup', async () => {
    expect((await details(new Request('http://x/api/places/details?id=../x'))).status).toBe(400);
    expect((await details(new Request('http://x/api/places/details?id=ChIJabc123456'))).status).toBe(502);
  });
});
