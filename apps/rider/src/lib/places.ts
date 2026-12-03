import {
  addRecentPlace,
  cleanQuery,
  isResolvedPlace,
  storedPlace,
  type LatLng,
  type Place,
  type PlaceSuggestion,
} from '@drivers/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';

const base = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000';
const RECENT_KEY = 'recent-places';
const SAVED_KEY = 'saved-places';

export type SavedKind = 'home' | 'work';
export type SavedPlaces = Partial<Record<SavedKind, PlaceSuggestion>>;

/** Why a search failed: no data connection, the search service is down, or the picked place has no position. */
export class SearchError extends Error {
  constructor(readonly code: 'offline' | 'down' | 'notFound') {
    super(code === 'offline' ? 'No connection.' : code === 'down' ? 'Search is not working right now.' : 'Place not found.');
  }
}

/** One per search box: Google bills the typing and the final pick as one session. */
export function newSearchSession(): string {
  const hex = () =>
    Math.floor(Math.random() * 0x10000)
      .toString(16)
      .padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-${hex()}-${hex()}-${hex()}${hex()}${hex()}`;
}

export interface SearchResult {
  places: PlaceSuggestion[];
  /** Offer "Can't find it? Search more", which asks Google. */
  canSearchMore: boolean;
}

/**
 * Places matching what the rider typed, nearest first. With more, asks
 * Google only (after the rider tapped "Search more"). For the pickup, only
 * places inside our zones come back. Throws a SearchError.
 */
export async function searchPlaces(
  query: string,
  near: LatLng | null,
  session: string,
  signal?: AbortSignal,
  more = false,
  end: 'pickup' | 'dropoff' = 'dropoff',
): Promise<SearchResult> {
  const q = cleanQuery(query);
  if (!q) return { places: [], canSearchMore: false };
  const params = new URLSearchParams({ q });
  if (more) params.set('more', '1');
  // Pickups: only places inside the zones we pick up in.
  if (end === 'pickup') params.set('end', 'pickup');
  // Rounded to about 1 km so nearby riders share the server's cache.
  if (near) {
    params.set('lat', near.lat.toFixed(2));
    params.set('lng', near.lng.toFixed(2));
  }
  let res: Response;
  try {
    res = await fetch(`${base}/api/places?${params}`, { signal, headers: { 'X-Search-Session': session } });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new SearchError('offline');
  }
  const data = (await res.json().catch(() => ({}))) as {
    places?: PlaceSuggestion[];
    canSearchMore?: boolean;
    error?: string;
  };
  if (!res.ok) throw new SearchError('down');
  return { places: data.places ?? [], canSearchMore: data.canSearchMore === true };
}

/**
 * A picked result with its position. Google results are looked up first,
 * which also closes the search session, so Google charges one lookup for the
 * whole search. Saved places past Google's 30 days are looked up without one.
 */
export async function resolvePlace(s: PlaceSuggestion, session: string | null): Promise<Place> {
  if (isResolvedPlace(s)) return s;
  let res: Response;
  try {
    res = await fetch(`${base}/api/places/details?id=${encodeURIComponent(s.googlePlaceId ?? '')}`, {
      headers: session ? { 'X-Search-Session': session } : {},
    });
  } catch {
    throw new SearchError('offline');
  }
  const data = (await res.json().catch(() => ({}))) as { lat?: number; lng?: number; error?: string };
  if (!res.ok || typeof data.lat !== 'number' || typeof data.lng !== 'number') {
    throw new SearchError('notFound');
  }
  return {
    id: s.id,
    name: s.name,
    detail: s.detail,
    lat: data.lat,
    lng: data.lng,
    googlePlaceId: s.googlePlaceId,
    savedAt: Date.now(),
  };
}

const stamp = (p: Place): Place => (p.googlePlaceId && p.savedAt ? p : { ...p, savedAt: p.savedAt ?? Date.now() });

const valid = (p: PlaceSuggestion | null | undefined): p is PlaceSuggestion =>
  !!p && typeof p.id === 'string' && typeof p.name === 'string' && (isResolvedPlace(p) || !!p.googlePlaceId);

/**
 * The rider's recent places, kept on this phone only. Picking one again
 * needs no search at all. A Google place's position is dropped after 30 days,
 * as Google requires; picking it then costs one lookup.
 */
export async function loadRecentPlaces(): Promise<PlaceSuggestion[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_KEY);
    const list = raw ? (JSON.parse(raw) as PlaceSuggestion[]) : [];
    const now = Date.now();
    return Array.isArray(list)
      ? list.filter(valid).map((p) => (isResolvedPlace(p) ? storedPlace(p, now) : p))
      : [];
  } catch {
    return [];
  }
}

export async function loadSavedPlaces(): Promise<SavedPlaces> {
  try {
    const raw = await AsyncStorage.getItem(SAVED_KEY);
    const saved = raw ? (JSON.parse(raw) as SavedPlaces) : {};
    const now = Date.now();
    const out: SavedPlaces = {};
    for (const kind of ['home', 'work'] as const) {
      const p = saved?.[kind];
      if (valid(p)) out[kind] = isResolvedPlace(p) ? storedPlace(p, now) : p;
    }
    return out;
  } catch {
    return {};
  }
}

/** Saves Home or Work on this phone. Returns all saved places. */
export async function savePlace(kind: SavedKind, place: Place): Promise<SavedPlaces> {
  const next = { ...(await loadSavedPlaces()), [kind]: stamp(place) };
  try {
    await AsyncStorage.setItem(SAVED_KEY, JSON.stringify(next));
  } catch {
    // Kept for this visit at least.
  }
  return next;
}

/** Remembers a searched place on this phone only. Returns the new list. */
export async function rememberPlace(place: Place): Promise<PlaceSuggestion[]> {
  const next = addRecentPlace<PlaceSuggestion>(await loadRecentPlaces(), stamp(place));
  try {
    await AsyncStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not worth bothering the rider about.
  }
  return next;
}
