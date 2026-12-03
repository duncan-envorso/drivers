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
  /** The longest trip we take, by charged distance. */
  max_trip_km?: number;
  /** Percent of the per-km rate charged for the empty drive back from outside our areas. 0 is off. */
  return_pct?: number;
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

/**
 * The charge for a driver's empty drive back to our areas after a drop-off
 * outside them: returnPct percent of the per-km rate on the distance back, to
 * the nearest rand. Added after the minimum and not multiplied at night.
 * Mirrors public.return_charge in the dropoff_anywhere migration.
 */
export function returnCents(returnM: number, perKmCents: number, returnPct: number): number {
  return Math.round((returnM * perKmCents * returnPct) / 100 / 1000 / 100) * 100;
}

// ---------------------------------------------------------------------------
// Shared rides. Mirrors public.share_plan in the shared_rides migration.
// ---------------------------------------------------------------------------

export interface SharePricing {
  base_fare_cents: number;
  per_km_cents: number;
  min_fare_cents: number;
  extra_passenger_cents: number;
  /** Added for every drop-off after the first. */
  share_stop_cents: number;
  /** Nobody pays less than this. */
  share_min_cents: number;
}

export interface ShareRider {
  /** Their own charged distance from the pickup, as on a solo trip. */
  distanceM: number;
  /** What they'd pay alone. */
  soloCents: number;
  passengers?: number;
}

export interface SharePlan {
  /** Rider indexes in drop-off order. */
  order: number[];
  routeM: number;
  /** What the driver collects in all. */
  totalCents: number;
  /** Each rider's share, by their index. */
  shares: number[];
}

/**
 * The cheapest drop-off order and each rider's share. legM(i, j) is the road
 * distance from rider i's drop-off to rider j's (the database uses the
 * straight line × ROAD_FACTOR). The total is (base + rate × route km) ×
 * multiplier, at least the minimum, plus a charge per extra stop and extra
 * passengers; it's split in proportion to the solo prices, so everyone saves
 * the same percentage, except that nobody pays under share_min_cents.
 */
export function sharePlan(
  riders: ShareRider[],
  legM: (from: number, to: number) => number,
  p: SharePricing,
  multiplier = 1,
): SharePlan {
  const n = riders.length;
  if (n === 0) return { order: [], routeM: 0, totalCents: 0, shares: [] };
  if (n === 1) {
    const fare = fareCents(riders[0]!.distanceM, p, riders[0]!.passengers ?? 1, multiplier);
    return { order: [0], routeM: riders[0]!.distanceM, totalCents: fare, shares: [fare] };
  }

  const cost = (order: number[]) =>
    order.reduce((sum, r, k) => sum + (k === 0 ? riders[r]!.distanceM : legM(order[k - 1]!, r)), 0);
  // Every order, keeping the first shortest (Heap's algorithm, like the database).
  const a = riders.map((_, i) => i);
  const c = new Array<number>(n).fill(0);
  let best = [...a];
  let bestCost = cost(a);
  let i = 1;
  while (i < n) {
    if (c[i]! < i) {
      const j = i % 2 === 0 ? 0 : c[i]!;
      [a[j], a[i]] = [a[i]!, a[j]!];
      const k = cost(a);
      if (k < bestCost - 0.5) {
        bestCost = k;
        best = [...a];
      }
      c[i]!++;
      i = 1;
    } else {
      c[i] = 0;
      i++;
    }
  }

  let total =
    Math.max(p.min_fare_cents, (p.base_fare_cents + (p.per_km_cents * bestCost) / 1000) * multiplier) +
    p.share_stop_cents * (n - 1);
  for (const r of riders) total += p.extra_passenger_cents * ((r.passengers ?? 1) - 1);

  const share = new Array<number>(n).fill(0);
  const fixed = new Array<boolean>(n).fill(false);
  let remaining = total;
  let weight = 0;
  for (;;) {
    weight = riders.reduce((s, r, k) => (fixed[k] ? s : s + Math.max(r.soloCents, 1)), 0);
    if (weight === 0) break;
    // Everyone under the minimum on this pass, judged on the same split.
    const under = riders
      .map((r, k) => k)
      .filter((k) => !fixed[k] && (remaining * Math.max(riders[k]!.soloCents, 1)) / weight < p.share_min_cents);
    if (under.length === 0) break;
    for (const k of under) {
      fixed[k] = true;
      share[k] = p.share_min_cents;
      remaining -= p.share_min_cents;
    }
  }
  riders.forEach((r, k) => {
    if (!fixed[k]) share[k] = (Math.max(remaining, 0) * Math.max(r.soloCents, 1)) / weight;
  });
  const shares = share.map((s) => Math.round(s / 100) * 100);
  return { order: best, routeM: Math.round(bestCost), totalCents: shares.reduce((a, b) => a + b, 0), shares };
}

/** Whether every rider pays at most capPct of riding alone, the rule for letting someone join. */
export function shareWithinCap(plan: SharePlan, riders: ShareRider[], capPct: number): boolean {
  return riders.length < 2 || plan.shares.every((s, i) => s * 100 <= riders[i]!.soloCents * capPct);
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
