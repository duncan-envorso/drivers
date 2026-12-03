import { canAskGoogle, cleanQuery, needsGoogle, type Place, type PlaceSuggestion } from '@drivers/shared';
import { NextResponse } from 'next/server';
import { cleanSession, googleAutocomplete, googleKey } from '@/lib/google-places';
import { getPickupArea } from '@/lib/pickup-area';
import { searchPhoton } from '@/lib/place-search';

/**
 * Place search for the rider app: GET /api/places?q=atlantis+mall&lat=-33.57&lng=18.49
 * with the app's search session in the X-Search-Session header. With
 * end=pickup, only places inside the zones we pick up in are suggested;
 * drop-off search covers the whole Cape Town area.
 *
 * Asks Photon, a free OpenStreetMap geocoder, first. When the search starts
 * with a house number Photon doesn't know, or Photon finds nothing, Google
 * Places is asked too (if GOOGLE_MAPS_API_KEY is set) and its suggestions
 * come first. Photon-only answers stay in Vercel's CDN for a day; answers
 * with Google results aren't cached, as Google's terms require.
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
  const session = cleanSession(request.headers.get('x-search-session'));
  const pickup = url.searchParams.get('end') === 'pickup';
  const within = pickup ? await getPickupArea() : null;
  // Pickup answers follow the zones, so they're kept for an hour, not a day.
  const cdn = pickup ? 'public, s-maxage=3600, stale-while-revalidate=3600' : 'public, s-maxage=86400, stale-while-revalidate=604800';

  // "Can't find it? Search more": Google only. The app already has Photon's answer.
  if (url.searchParams.get('more') === '1') {
    if (!googleKey() || !session || !canAskGoogle(q)) {
      return NextResponse.json({ places: [] }, { headers: { 'Cache-Control': 'no-store' } });
    }
    try {
      const places = await googleAutocomplete(q, near, session, within);
      return NextResponse.json({ places }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (err) {
      console.error('google place search failed', err);
      return NextResponse.json(
        { places: [], error: 'Search isn’t working right now. Tap the map to set the place instead.' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  let photon: Place[] = [];
  let photonFailed = false;
  try {
    photon = await searchPhoton(q, near, within);
  } catch (err) {
    console.error('place search failed', err);
    photonFailed = true;
  }

  // Without the button, Google is only asked for a street address whose
  // house number OpenStreetMap lacks. Worked out whether or not Google is set
  // up, so a Photon-only answer that should have had Google results is never cached.
  const wantsGoogle = needsGoogle(q, photon);
  let google: PlaceSuggestion[] = [];
  if (wantsGoogle && googleKey() && session) {
    try {
      google = await googleAutocomplete(q, near, session, within);
    } catch (err) {
      console.error('google place search failed', err);
    }
  }

  if (photonFailed && google.length === 0) {
    return NextResponse.json(
      { places: [], error: 'Search isn’t working right now. Tap the map to set the place instead.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return NextResponse.json(
    // canSearchMore tells the app to offer "Can't find it? Search more".
    { places: [...google, ...photon], canSearchMore: !!googleKey() && google.length === 0 && canAskGoogle(q) },
    {
      headers: {
        'Cache-Control': wantsGoogle ? 'no-store' : cdn,
      },
    },
  );
}
