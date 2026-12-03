/**
 * Place search for pickup and drop-off. The dashboard's /api/places asks
 * Photon (photon.komoot.io), a free OpenStreetMap geocoder built for search
 * as you type. Nominatim's usage policy forbids that, so it isn't used.
 * Results are limited to the area around Cape Town and Atlantis and ranked
 * by closeness to the rider.
 */

import type { LatLng } from './trips';
import type { Bbox } from './zones';

export interface Place extends LatLng {
  /** Stable for the same OpenStreetMap object, for de-duplicating recent places. */
  id: string;
  /** "Atlantis Mall", or "12 Wesfleur Ave" when the place has no name. */
  name: string;
  /** Suburb and town, e.g. "Saxonsea, Atlantis". */
  detail: string;
  /** Set when the place came from Google: its position may only be kept 30 days. */
  googlePlaceId?: string;
  /** When the phone stored it, in ms. */
  savedAt?: number;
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
export function photonUrl(q: string, near?: LatLng | null, limit = 8, bbox?: Bbox | null): string {
  const box = bbox ? bbox.map((x) => Number(x.toFixed(4))) : SEARCH_BBOX;
  const params = new URLSearchParams({ q, limit: String(limit), lang: 'en', bbox: box.join(',') });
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
export function addRecentPlace<T extends { id: string }>(recent: T[], place: T): T[] {
  return [place, ...recent.filter((p) => p.id !== place.id)].slice(0, MAX_RECENT_PLACES);
}

// ---------------------------------------------------------------------------
// Google as a fallback. OpenStreetMap knows most streets around Cape Town
// but few house numbers, so "5 Loerie Ave" finds nothing. When a search
// starts with a house number that Photon doesn't have, or Photon finds
// nothing at all, the server also asks Google Places Autocomplete (New).
// Its suggestions carry no position: the app asks for the place details
// when the rider picks one. Both calls share a session token, so Google
// bills the typing as one session.
// ---------------------------------------------------------------------------

/** A search result. Google suggestions need looking up before they have a position. */
export interface PlaceSuggestion {
  id: string;
  name: string;
  detail: string;
  lat?: number;
  lng?: number;
  /** Set on Google suggestions: look the position up with /api/places/details. */
  googlePlaceId?: string;
  savedAt?: number;
}

export const isResolvedPlace = (s: PlaceSuggestion): s is Place =>
  typeof s.lat === 'number' && typeof s.lng === 'number';

/** Google is only asked once the rider has typed this much. */
export const MIN_GOOGLE_QUERY_LENGTH = 4;

/** The house number a search starts with, e.g. "5" in "5 Loerie Ave" (once 3 letters of the street are typed). */
export function leadingHouseNumber(q: string): string | null {
  const m = q.trim().match(/^(\d{1,5}[a-z]?)\s+[a-z]{3}/i);
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * Whether to ask Google without the rider tapping "Search more": only when
 * the search is clearly a street address and OpenStreetMap doesn't have that
 * house number. Everything else waits for the button.
 */
export function needsGoogle(q: string, photon: Place[]): boolean {
  const number = leadingHouseNumber(q);
  if (!number) return false;
  return !photon.some((p) => p.name.toLowerCase().startsWith(`${number} `));
}

/** Whether the rider may ask Google with "Search more". */
export const canAskGoogle = (q: string) => q.trim().length >= MIN_GOOGLE_QUERY_LENGTH;

/** Google lets us keep a place ID for good but its position for 30 days. */
export const GOOGLE_POSITION_DAYS = 30;

/**
 * A stored place as it may be used now: a Google place kept longer than 30
 * days loses its position and is looked up again (one details call) when picked.
 */
export function storedPlace(p: Place, now: number): PlaceSuggestion {
  if (!p.googlePlaceId) return p;
  const age = now - (p.savedAt ?? 0);
  if (age <= GOOGLE_POSITION_DAYS * 86_400_000) return p;
  return { id: p.id, name: p.name, detail: p.detail, googlePlaceId: p.googlePlaceId };
}

// Between Cape Town and Atlantis; 50 km covers both. Google's largest bias radius.
const DEFAULT_BIAS = { lat: -33.8, lng: 18.55 };

/**
 * The Autocomplete (New) request. With `within` (the pickup area's box),
 * Google only suggests places inside it; otherwise it prefers places near the
 * rider or between Cape Town and Atlantis.
 */
type GoogleLatLng = { latitude: number; longitude: number };

export interface GoogleAutocompleteBody {
  input: string;
  sessionToken: string;
  includedRegionCodes: string[];
  languageCode: string;
  locationBias?: { circle: { center: GoogleLatLng; radius: number } };
  locationRestriction?: { rectangle: { low: GoogleLatLng; high: GoogleLatLng } };
}

export function googleAutocompleteBody(
  q: string,
  near: LatLng | null,
  sessionToken: string,
  within?: Bbox | null,
): GoogleAutocompleteBody {
  const center = near && inBbox(near) ? near : DEFAULT_BIAS;
  const base = { input: q, sessionToken, includedRegionCodes: ['za'], languageCode: 'en' };
  if (within) {
    const [w, s, e, n] = within;
    return {
      ...base,
      locationRestriction: { rectangle: { low: { latitude: s, longitude: w }, high: { latitude: n, longitude: e } } },
    };
  }
  return {
    ...base,
    locationBias: {
      circle: { center: { latitude: center.lat, longitude: center.lng }, radius: 50000 },
    },
  };
}

export function parseGoogleAutocomplete(body: unknown): PlaceSuggestion[] {
  const list = (body as { suggestions?: unknown })?.suggestions;
  if (!Array.isArray(list)) return [];
  const out: PlaceSuggestion[] = [];
  type Prediction = {
    placeId?: unknown;
    text?: { text?: unknown };
    structuredFormat?: { mainText?: { text?: unknown }; secondaryText?: { text?: unknown } };
  };
  for (const s of list as { placePrediction?: Prediction }[]) {
    const p = s?.placePrediction;
    const placeId = text(p?.placeId);
    if (!placeId) continue;
    const name = text(p?.structuredFormat?.mainText?.text) ?? text(p?.text?.text);
    if (!name) continue;
    const detail = (text(p?.structuredFormat?.secondaryText?.text) ?? '').replace(/,?\s*South Africa$/, '');
    out.push({ id: `G${placeId}`, name, detail, googlePlaceId: placeId });
  }
  return out;
}

/** Place Details (New), asked for Essentials fields only: id, location, formattedAddress. */
export const GOOGLE_DETAILS_FIELDS = 'id,location,formattedAddress';

/** The position from a Place Details answer, or null. */
export function parseGoogleDetails(body: unknown): LatLng | null {
  const loc = (body as { location?: { latitude?: unknown; longitude?: unknown } })?.location;
  const lat = loc?.latitude;
  const lng = loc?.longitude;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}
