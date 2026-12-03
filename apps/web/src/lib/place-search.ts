import { inBbox, inShapes, parsePhoton, photonUrl, PHOTON_URL, type LatLng, type PickupArea, type Place } from '@drivers/shared';

/**
 * Photon, the free OpenStreetMap geocoder behind place search. Used by
 * /api/places for the rider app and by the WhatsApp ride chat.
 */

const HEADERS = { 'User-Agent': 'drivers-ride-app/1.0 (place search)' };

/**
 * Places matching a search, nearest to `near` first. With `within` (the
 * pickup area), only places inside its zones: Photon searches the box around
 * them and anything outside the outlines is dropped. Throws when Photon is down.
 */
export async function searchPhoton(q: string, near: LatLng | null, within?: PickupArea | null): Promise<Place[]> {
  const url = within ? photonUrl(q, near, 20, within.bbox) : photonUrl(q, near);
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`Photon answered ${res.status}`);
  const places = parsePhoton(await res.json());
  return within ? places.filter((p) => inShapes(p, within.shapes)).slice(0, 8) : places;
}

/**
 * A short name for a point, such as "12 Wesfleur Ave" or "Atlantis Mall",
 * for a location pin someone shared without one. Null when there's none.
 */
export async function nameForPoint(p: LatLng): Promise<string | null> {
  if (!inBbox(p)) return null;
  const url = new URL('reverse', PHOTON_URL);
  url.search = new URLSearchParams({ lat: p.lat.toFixed(5), lon: p.lng.toFixed(5), limit: '1', lang: 'en' }).toString();
  try {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const [place] = parsePhoton(await res.json());
    if (!place) return null;
    return place.detail ? `${place.name}, ${place.detail.split(', ')[0]}` : place.name;
  } catch {
    return null;
  }
}
