import { describe, expect, it } from 'vitest';
import { fareCents, hoursText, roadDistanceMetres } from './pricing';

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
