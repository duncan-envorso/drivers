import { cleanQuery, parsePhoton, photonUrl } from '@drivers/shared';
import { NextResponse } from 'next/server';

/**
 * Place search for the rider app: GET /api/places?q=atlantis+mall&lat=-33.57&lng=18.49
 *
 * Asks Photon, a free OpenStreetMap geocoder, and keeps each answer in
 * Vercel's CDN for a day, so repeated searches don't reach Photon at all.
 * Photon is run by komoot for light use with no guarantee; if it gets slow
 * or refuses us, run our own Photon and change PHOTON_URL in
 * packages/shared/src/places.ts.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const q = cleanQuery(url.searchParams.get('q'));
  if (!q) {
    return NextResponse.json({ places: [], error: 'Type at least 3 letters.' }, { status: 400 });
  }
  const lat = Number(url.searchParams.get('lat'));
  const lng = Number(url.searchParams.get('lng'));
  const near =
    url.searchParams.has('lat') && url.searchParams.has('lng') && Number.isFinite(lat) && Number.isFinite(lng)
      ? { lat, lng }
      : null;

  try {
    const res = await fetch(photonUrl(q, near), {
      headers: { 'User-Agent': 'drivers-ride-app/1.0 (place search)' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(`Photon answered ${res.status}`);
    const places = parsePhoton(await res.json());
    return NextResponse.json(
      { places },
      { headers: { 'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800' } },
    );
  } catch (err) {
    console.error('place search failed', err);
    return NextResponse.json(
      { places: [], error: 'Search isn’t working right now. Tap the map to set the place instead.' },
      { status: 502 },
    );
  }
}
