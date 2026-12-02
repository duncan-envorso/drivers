import {
  addRecentPlace,
  cleanQuery,
  isResolvedPlace,
  type LatLng,
  type Place,
  type PlaceSuggestion,
} from '@drivers/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';

const base = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000';
const RECENT_KEY = 'recent-places';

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

/** Places matching what the rider typed, nearest first. Throws a SearchError. */
export async function searchPlaces(
  query: string,
  near: LatLng | null,
  session: string,
  signal?: AbortSignal,
): Promise<PlaceSuggestion[]> {
  const q = cleanQuery(query);
  if (!q) return [];
  const params = new URLSearchParams({ q });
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
  const data = (await res.json().catch(() => ({}))) as { places?: PlaceSuggestion[]; error?: string };
  if (!res.ok) throw new SearchError('down');
  return data.places ?? [];
}

/** A picked result with its position; Google results are looked up first. */
export async function resolvePlace(s: PlaceSuggestion, session: string): Promise<Place> {
  if (isResolvedPlace(s)) return s;
  let res: Response;
  try {
    res = await fetch(`${base}/api/places/details?id=${encodeURIComponent(s.googlePlaceId ?? '')}`, {
      headers: { 'X-Search-Session': session },
    });
  } catch {
    throw new SearchError('offline');
  }
  const data = (await res.json().catch(() => ({}))) as { lat?: number; lng?: number; error?: string };
  if (!res.ok || typeof data.lat !== 'number' || typeof data.lng !== 'number') {
    throw new SearchError('notFound');
  }
  return { id: s.id, name: s.name, detail: s.detail, lat: data.lat, lng: data.lng };
}

export async function loadRecentPlaces(): Promise<Place[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_KEY);
    const list = raw ? (JSON.parse(raw) as Place[]) : [];
    return Array.isArray(list) ? list.filter((p) => typeof p?.lat === 'number' && typeof p?.lng === 'number') : [];
  } catch {
    return [];
  }
}

/** Remembers a searched place on this phone only. Returns the new list. */
export async function rememberPlace(place: Place): Promise<Place[]> {
  const next = addRecentPlace(await loadRecentPlaces(), place);
  try {
    await AsyncStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not worth bothering the rider about.
  }
  return next;
}
