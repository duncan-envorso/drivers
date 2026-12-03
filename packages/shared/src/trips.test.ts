import { describe, expect, it } from 'vitest';
import {
  clockTime,
  distanceMetres,
  etaMinutes,
  formatDistance,
  formatRand,
  locationPolicy,
  realtimeMessagesPerTrip,
  shouldBroadcast,
} from './trips';

const spar = { lat: -34.04, lng: 18.6 };

describe('money and distance', () => {
  it('formats rands', () => {
    expect(formatRand(4000)).toBe('R40');
    expect(formatRand(4250)).toBe('R42.50');
  });

  it('measures distance', () => {
    // 0.01 degrees of longitude at 34°S is about 922 m
    expect(distanceMetres(spar, { lat: -34.04, lng: 18.61 })).toBeGreaterThan(900);
    expect(distanceMetres(spar, { lat: -34.04, lng: 18.61 })).toBeLessThan(940);
    expect(formatDistance(120)).toBe('100 m');
    expect(formatDistance(10)).toBe('50 m');
    expect(formatDistance(3240)).toBe('3.2 km');
  });

  it('estimates arrival time', () => {
    expect(etaMinutes(spar, spar)).toBe(1);
    expect(etaMinutes(spar, { lat: -34.04, lng: 18.65 })).toBe(13); // 4.6 km × 1.4 at 30 km/h
  });
});

describe('location sharing', () => {
  const policy = locationPolicy('accepted');
  const t0 = 1_000_000;

  it('does not broadcast while waiting for a trip or standing at the pickup', () => {
    expect(shouldBroadcast(locationPolicy(null), null, t0, spar)).toBe(false);
    expect(shouldBroadcast(locationPolicy('arrived'), null, t0, spar)).toBe(false);
  });

  it('broadcasts the first position straight away', () => {
    expect(shouldBroadcast(policy, null, t0, spar)).toBe(true);
  });

  it('waits for the interval and for the car to move', () => {
    const last = { at: t0, position: spar };
    const moved = { lat: -34.04, lng: 18.601 }; // about 92 m
    expect(shouldBroadcast(policy, last, t0 + 5_000, moved)).toBe(false);
    expect(shouldBroadcast(policy, last, t0 + 10_000, moved)).toBe(true);
    expect(shouldBroadcast(policy, last, t0 + 10_000, spar)).toBe(false);
    expect(shouldBroadcast(policy, last, t0 + 60_000, spar)).toBe(true);
  });

  it('keeps a pilot inside the free Realtime allowance', () => {
    // 8 minutes to the pickup and a 17 minute ride
    const perTrip = realtimeMessagesPerTrip(8, 17);
    expect(perTrip).toBeLessThan(200);
    // 50 drivers doing 7 trips a day for 30 days
    expect(perTrip * 50 * 7 * 30).toBeLessThan(2_000_000);
  });
});

describe('clockTime', () => {
  it('gives the 24-hour time in Cape Town', () => {
    expect(clockTime('2026-12-05T11:20:00Z')).toBe('13:20');
    expect(clockTime('2026-12-05T22:05:00Z')).toBe('00:05');
  });
});
