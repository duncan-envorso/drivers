/**
 * Place search for pickup and drop-off. The dashboard's /api/places asks
 * Photon (photon.komoot.io), a free OpenStreetMap geocoder built for search
 * as you type. Nominatim's usage policy forbids that, so it isn't used.
 * Results are limited to the area around Cape Town and Atlantis and ranked
 * by closeness to the rider.
 */

import type { LatLng } from './trips';

export interface Place extends LatLng {
  /** Stable for the same OpenStreetMap object, for de-duplicating recent places. */
  id: string;
  /** "Atlantis Mall", or "12 Wesfleur Ave" when the place has no name. */
  name: string;
  /** Suburb and town, e.g. "Saxonsea, Atlantis". */
  detail: string;
}

/** West, south, east, north: the Cape peninsula and the West Coast up to Atlantis and Mamre. */
export const SEARCH_BBOX = [18.25, -34.4, 19.0, -33.25] as const;

export const PHOTON_URL = 'https://photon.komoot.io/api/';

export const MIN_QUERY_LENGTH = 3;
export const MAX_QUERY_LENGTH = 80;

/** Trims and collapses spaces; null when too short or too long to search. */
export function cleanQuery(q: unknown): string | null {
  if (typeof q !== 'string') return null;
  const text = q.replace(/\s+/g, ' ').trim();
  return text.length >= MIN_QUERY_LENGTH && text.length <= MAX_QUERY_LENGTH ? text : null;
}

/**
 * The Photon request. The rider's position is rounded to about 1 km so the
 * same search from nearby phones hits the same cache entry.
 */
export function photonUrl(q: string, near?: LatLng | null, limit = 8): string {
  const params = new URLSearchParams({ q, limit: String(limit), lang: 'en', bbox: SEARCH_BBOX.join(',') });
  if (near && inBbox(near)) {
    params.set('lat', near.lat.toFixed(2));
    params.set('lon', near.lng.toFixed(2));
  }
  return `${PHOTON_URL}?${params}`;
}

export function inBbox(p: LatLng): boolean {
  const [w, s, e, n] = SEARCH_BBOX;
  return p.lng >= w && p.lng <= e && p.lat >= s && p.lat <= n;
}

interface PhotonFeature {
  geometry?: { coordinates?: unknown };
  properties?: Record<string, unknown>;
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Turns a Photon GeoJSON answer into places, dropping duplicates and anything outside the area. */
export function parsePhoton(body: unknown): Place[] {
  const features = (body as { features?: unknown })?.features;
  if (!Array.isArray(features)) return [];
  const seen = new Set<string>();
  const places: Place[] = [];
  for (const f of features as PhotonFeature[]) {
    const c = f?.geometry?.coordinates;
    if (!Array.isArray(c) || typeof c[0] !== 'number' || typeof c[1] !== 'number') continue;
    const p = f.properties ?? {};
    const street = text(p.street);
    const number = text(p.housenumber);
    const address = street ? (number ? `${number} ${street}` : street) : null;
    const name = text(p.name) ?? address;
    if (!name) continue;
    const parts = [text(p.name) ? address : null, text(p.district), text(p.locality), text(p.city) ?? text(p.county)];
    const detail = parts.filter((x, i, all): x is string => !!x && x !== name && all.indexOf(x) === i).join(', ');
    const place: Place = {
      id: `${text(p.osm_type) ?? 'X'}${p.osm_id ?? `${c[1]},${c[0]}`}`,
      name,
      detail,
      lat: c[1],
      lng: c[0],
    };
    if (!inBbox(place)) continue;
    const key = `${name}|${detail}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    places.push(place);
  }
  return places;
}

export const MAX_RECENT_PLACES = 6;

/** Puts a place at the front of the recent list, once. */
export function addRecentPlace(recent: Place[], place: Place): Place[] {
  return [place, ...recent.filter((p) => p.id !== place.id)].slice(0, MAX_RECENT_PLACES);
}
