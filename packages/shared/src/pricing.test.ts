import { describe, expect, it } from 'vitest';
import { fareCents, hoursText, returnCents, roadDistanceMetres, sharePlan, shareWithinCap } from './pricing';

// The same numbers as the database tests: R10 + R5 a km, at least R15, R10 an extra passenger.
const p = {
  base_fare_cents: 1000,
  per_km_cents: 500,
  min_fare_cents: 1500,
  extra_passenger_cents: 1000,
};

describe('fares', () => {
  it('charges base plus distance, to the nearest rand', () => {
    expect(fareCents(9000, p)).toBe(5500);
    expect(fareCents(9050, p)).toBe(5500);
    expect(fareCents(9100, p)).toBe(5600);
  });

  it('never goes under the minimum', () => {
    expect(fareCents(500, p)).toBe(1500);
  });

  it('adds extra passengers after the minimum', () => {
    expect(fareCents(9000, p, 3)).toBe(7500);
    expect(fareCents(1000, { ...p, min_fare_cents: 2000 }, 2, 1.2)).toBe(3000);
  });

  it('charges for the drive back at a share of the rate, to the nearest rand', () => {
    expect(returnCents(18000, 500, 50)).toBe(4500);
    expect(returnCents(18300, 500, 50)).toBe(4600);
    expect(returnCents(18000, 500, 0)).toBe(0);
    expect(returnCents(0, 500, 50)).toBe(0);
  });

  it('applies the night multiplier', () => {
    expect(fareCents(9000, p, 1, 1.2)).toBe(6600);
  });

  it('matches the starting prices against what Atlantis pays', () => {
    const start = {
      base_fare_cents: 2000,
      per_km_cents: 600,
      min_fare_cents: 3000,
      extra_passenger_cents: 1000,
    };
    expect(fareCents(1500, start)).toBe(3000); // a hop across town: the R30 minimum
    expect(fareCents(5000, start)).toBe(5000);
    expect(fareCents(40_000, start)).toBe(26_000); // Atlantis to Cape Town
  });

  it('writes hours', () => {
    expect(hoursText(20, 5)).toBe('20:00 to 05:00');
  });
});

describe('road distance', () => {
  const a = { lat: -34.04, lng: 18.68 };
  const b = { lat: -34.04, lng: 18.6 };
  const reply =
    (body: unknown, ok = true) =>
    async () => ({ ok, json: async () => body });

  it('reads the OSRM answer', async () => {
    const fetch = reply({ code: 'Ok', routes: [{ distance: 9123.4 }] });
    expect(await roadDistanceMetres(a, b, { fetch })).toBe(9123);
  });

  it('tries the next server when one fails', async () => {
    const calls: string[] = [];
    const fetch = async (url: string) => {
      calls.push(url);
      if (calls.length === 1) throw new Error('offline');
      return {
        ok: true,
        json: async () => ({ code: 'Ok', routes: [{ distance: 9500 }] }),
      };
    };
    expect(await roadDistanceMetres(a, b, { fetch })).toBe(9500);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('/18.680000,-34.040000;18.600000,-34.040000');
  });

  it('gives up with null so the estimate is used', async () => {
    expect(await roadDistanceMetres(a, b, { fetch: reply({}, false) })).toBeNull();
    expect(
      await roadDistanceMetres(a, b, {
        fetch: reply({ code: 'NoRoute', routes: [] }),
      }),
    ).toBeNull();
  });

  it('ignores a road shorter than the straight line', async () => {
    expect(
      await roadDistanceMetres(a, b, {
        fetch: reply({ code: 'Ok', routes: [{ distance: 100 }] }),
      }),
    ).toBeNull();
  });

  it('times out', async () => {
    const fetch = (_url: string, init?: { signal?: AbortSignal }) =>
      new Promise<never>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    expect(await roadDistanceMetres(a, b, { fetch, timeoutMs: 10, routers: ['x'] })).toBeNull();
  });
});

describe('shared rides', () => {
  // The example from the design: R15 + R8 a km, at least R30, R10 a stop, R20 the smallest share.
  const p = {
    base_fare_cents: 1500,
    per_km_cents: 800,
    min_fare_cents: 3000,
    extra_passenger_cents: 1000,
    share_stop_cents: 1000,
    share_min_cents: 2000,
  };
  // Four riders from a gym going 2, 4, 6 and 9 km the same way; the drop-offs
  // are 2, 2 and 4 km apart, so the shared route is 10 km.
  const at = [2000, 4000, 6000, 9000];
  const lineLeg = (km: number[]) => (i: number, j: number) => Math.abs(km[i]! - km[j]!) + (i === 2 && j === 3 ? 1000 : 0);
  const riders = at.map((d) => ({ distanceM: d, soloCents: fareCents(d, p) }));

  it('works out the four-rider example', () => {
    expect(riders.map((r) => r.soloCents)).toEqual([3100, 4700, 6300, 8700]);
    const plan = sharePlan(riders, lineLeg(at), p);
    expect(plan.order).toEqual([0, 1, 2, 3]);
    expect(plan.routeM).toBe(10_000);
    expect(plan.shares).toEqual([2000, 2500, 3400, 4600]);
    expect(plan.totalCents).toBe(12_500);
    expect(shareWithinCap(plan, riders, 80)).toBe(true);
  });

  it('gives the starting prices example from the README', () => {
    const start = { ...p, base_fare_cents: 2000, per_km_cents: 600 };
    const four = at.map((d) => ({ distanceM: d, soloCents: fareCents(d, start) }));
    const plan = sharePlan(four, (a, b) => Math.abs(at[a]! - at[b]!), start);
    expect(four.map((r) => r.soloCents)).toEqual([3200, 4400, 5600, 7400]);
    // Only the first is under the R20 smallest share; the rest split what's left.
    expect(plan.shares).toEqual([2000, 2100, 2700, 3600]);
    expect(plan.totalCents).toBe(10_400);
  });

  it('finds the shortest order whatever order riders booked in', () => {
    const muddled = [2, 0, 3, 1];
    const plan = sharePlan(
      muddled.map((i) => riders[i]!),
      (a, b) => lineLeg(at)(muddled[a]!, muddled[b]!),
      p,
    );
    expect(plan.order.map((i) => muddled[i])).toEqual([0, 1, 2, 3]);
    expect(plan.totalCents).toBe(12_500);
  });

  it('refuses riders going opposite ways', () => {
    // 5 km north and 5 km south: a 15 km route.
    const two = [
      { distanceM: 5000, soloCents: fareCents(5000, p) },
      { distanceM: 5000, soloCents: fareCents(5000, p) },
    ];
    const plan = sharePlan(two, () => 10_000, p);
    expect(plan.routeM).toBe(15_000);
    expect(plan.shares).toEqual([7300, 7300]);
    expect(shareWithinCap(plan, two, 80)).toBe(false);
  });

  it('lets two riders the same way share', () => {
    const two = [riders[0]!, riders[1]!];
    const plan = sharePlan(two, (a, b) => Math.abs(at[a]! - at[b]!), p);
    expect(plan.routeM).toBe(4000);
    expect(shareWithinCap(plan, two, 80)).toBe(true);
  });

  it('charges a lone rider the solo price', () => {
    expect(sharePlan([riders[3]!], () => 0, p).shares).toEqual([8700]);
  });

  it('adds extra passengers to the total', () => {
    const plan = sharePlan(
      [riders[0]!, { ...riders[1]!, passengers: 2, soloCents: fareCents(4000, p, 2) }],
      (a, b) => Math.abs(at[a]! - at[b]!),
      p,
    );
    expect(plan.totalCents).toBe(1500 + 3200 + 1000 + 1000);
  });
});
