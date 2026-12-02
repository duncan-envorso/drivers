/**
 * Fares by distance. The database works out the price (public.price_trip in
 * the distance_pricing migration); this mirrors it so the dashboard can show
 * example fares, and finds the road distance the rider app sends with a quote.
 */

import { distanceMetres, type LatLng } from './trips';

export interface Pricing {
  base_fare_cents: number;
  per_km_cents: number;
  min_fare_cents: number;
  extra_passenger_cents: number;
  night_multiplier: number;
  night_start_hour: number;
  night_end_hour: number;
  peak_multiplier: number;
}

export const MAX_PASSENGERS = 7;

/** Roads wind: a trip is about this much longer than the straight line. */
export const ROAD_FACTOR = 1.3;

/** (base + rate × km) × multiplier, at least the minimum, plus extra passengers, to the nearest rand. */
export function fareCents(
  distanceM: number,
  p: Pick<Pricing, 'base_fare_cents' | 'per_km_cents' | 'min_fare_cents' | 'extra_passenger_cents'>,
  passengers = 1,
  multiplier = 1,
): number {
  const ride = Math.max(p.min_fare_cents, (p.base_fare_cents + (p.per_km_cents * distanceM) / 1000) * multiplier);
  const total = ride + p.extra_passenger_cents * (passengers - 1);
  return Math.round(total / 100) * 100;
}

/** "20:00 to 05:00". */
export function hoursText(start: number, end: number): string {
  const h = (n: number) => `${String(n).padStart(2, '0')}:00`;
  return `${h(start)} to ${h(end)}`;
}

// ---------------------------------------------------------------------------
// Road distance from free OpenStreetMap routing. Both servers are run by
// volunteers for light use, with no guarantee: the public OSRM demo asks for
// at most one request a second. The app asks once per quote and falls back to
// an estimate (the straight line × ROAD_FACTOR, worked out by the database)
// when neither answers in time.
// ---------------------------------------------------------------------------

export const ROUTERS = [
  'https://router.project-osrm.org/route/v1/driving',
  'https://routing.openstreetmap.de/routed-car/route/v1/driving',
] as const;

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

/** Road distance in metres, or null when routing isn't available. */
export async function roadDistanceMetres(
  from: LatLng,
  to: LatLng,
  opts: {
    fetch?: FetchLike;
    timeoutMs?: number;
    routers?: readonly string[];
  } = {},
): Promise<number | null> {
  const doFetch = opts.fetch ?? (globalThis.fetch as unknown as FetchLike | undefined);
  if (!doFetch) return null;
  const straight = distanceMetres(from, to);
  const path = `/${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}?overview=false`;
  for (const base of opts.routers ?? ROUTERS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 5000);
    try {
      const res = await doFetch(base + path, { signal: controller.signal });
      if (!res.ok) continue;
      const body = (await res.json()) as {
        code?: string;
        routes?: { distance?: number }[];
      };
      const metres = body.routes?.[0]?.distance;
      // The database only believes a road at least as long as the straight line.
      if (body.code === 'Ok' && typeof metres === 'number' && Number.isFinite(metres) && metres >= straight) {
        return Math.round(metres);
      }
    } catch {
      // Timed out or offline: try the next server.
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}
