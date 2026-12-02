import { addRecentPlace, cleanQuery, type LatLng, type Place } from '@drivers/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';

const base = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000';
const RECENT_KEY = 'recent-places';

/** Why a search failed: no data connection, or the search service is down. */
export class SearchError extends Error {
  constructor(readonly code: 'offline' | 'down') {
    super(code === 'offline' ? 'No connection.' : 'Search is not working right now.');
  }
}

/** Places matching what the rider typed, nearest first. Throws a SearchError. */
export async function searchPlaces(query: string, near: LatLng | null, signal?: AbortSignal): Promise<Place[]> {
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
    res = await fetch(`${base}/api/places?${params}`, { signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new SearchError('offline');
  }
  const data = (await res.json().catch(() => ({}))) as { places?: Place[]; error?: string };
  if (!res.ok) throw new SearchError('down');
  return data.places ?? [];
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
