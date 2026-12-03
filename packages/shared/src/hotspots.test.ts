import { describe, expect, it } from 'vitest';
import {
  capeTownMoment,
  checkHotspotWindows,
  circleRing,
  hotspotDiscountText,
  hotspotOffCents,
  hotspotOpenAt,
  hotspotWindowsText,
  minutesOf,
  type HotspotWindow,
} from './hotspots';
import { fareCents } from './pricing';

// The same numbers as the database tests: R10 + R5 a km, at least R15.
const p = { base_fare_cents: 1000, per_km_cents: 500, min_fare_cents: 1500, extra_passenger_cents: 1000 };

describe('hotspot discount', () => {
  it('takes a percent or a rand amount off the base, never more than the base', () => {
    expect(hotspotOffCents(1000, 50, null)).toBe(500);
    expect(hotspotOffCents(1000, 33, null)).toBe(330);
    expect(hotspotOffCents(1000, null, 800)).toBe(800);
    expect(hotspotOffCents(1000, null, 2000)).toBe(1000);
    expect(hotspotOffCents(1000, 100, null)).toBe(1000);
  });

  it('keeps the per-km rate and the minimum, like the database', () => {
    const off = hotspotOffCents(p.base_fare_cents, null, 800);
    expect(fareCents(3000, { ...p, base_fare_cents: p.base_fare_cents - off })).toBe(1700);
    // A short trip is at the minimum either way.
    expect(fareCents(1000, { ...p, base_fare_cents: p.base_fare_cents - off })).toBe(1500);
  });

  it('describes the discount', () => {
    expect(hotspotDiscountText({ discount_pct: 50, discount_cents: null })).toBe('50% off the base fare');
    expect(hotspotDiscountText({ discount_pct: null, discount_cents: 800 })).toBe('R8 off the base fare');
    expect(hotspotDiscountText({ discount_pct: null, discount_cents: 750 })).toBe('R7.50 off the base fare');
  });
});

describe('hotspot times', () => {
  const saturdayLunch: HotspotWindow[] = [{ day: 6, start: '12:00', end: '14:00' }];

  it('reads times, up to 24:00', () => {
    expect(minutesOf('12:30')).toBe(750);
    expect(minutesOf('7:05')).toBe(425);
    expect(minutesOf('24:00')).toBe(1440);
    expect(minutesOf('24:30')).toBeNull();
    expect(minutesOf('12:60')).toBeNull();
    expect(minutesOf('noon')).toBeNull();
  });

  it('works in Cape Town time', () => {
    // 2026-12-05 is a Saturday; 11:00 UTC is 13:00 in Cape Town.
    expect(capeTownMoment(new Date('2026-12-05T11:00:00Z'))).toEqual({ day: 6, minutes: 780 });
    // 23:00 UTC on Saturday is 01:00 on Sunday.
    expect(capeTownMoment(new Date('2026-12-05T23:00:00Z'))).toEqual({ day: 7, minutes: 60 });
  });

  it('is on from the start up to the end, on its day', () => {
    expect(hotspotOpenAt(saturdayLunch, new Date('2026-12-05T13:00:00+02:00'))).toBe(true);
    expect(hotspotOpenAt(saturdayLunch, new Date('2026-12-05T12:00:00+02:00'))).toBe(true);
    expect(hotspotOpenAt(saturdayLunch, new Date('2026-12-05T14:00:00+02:00'))).toBe(false);
    expect(hotspotOpenAt(saturdayLunch, new Date('2026-12-06T13:00:00+02:00'))).toBe(false);
  });

  it('checks what the admin typed', () => {
    expect(checkHotspotWindows([])).toEqual({ ok: false, error: expect.stringContaining('at least one') });
    expect(checkHotspotWindows([{ day: 6, start: '22:00', end: '02:00' }])).toEqual({
      ok: false,
      error: expect.stringContaining('past midnight'),
    });
    expect(checkHotspotWindows([{ day: 0, start: '12:00', end: '14:00' }]).ok).toBe(false);
    expect(
      checkHotspotWindows([
        { day: 7, start: '9:00', end: '10:00' },
        { day: 6, start: '12:00', end: '24:00' },
      ]),
    ).toEqual({
      ok: true,
      windows: [
        { day: 6, start: '12:00', end: '24:00' },
        { day: 7, start: '09:00', end: '10:00' },
      ],
    });
  });

  it('describes the times briefly', () => {
    expect(hotspotWindowsText(saturdayLunch)).toBe('Sat 12:00–14:00');
    const everyDay = [1, 2, 3, 4, 5, 6, 7].map((d) => ({ day: d, start: '06:00', end: '08:00' }) as HotspotWindow);
    expect(hotspotWindowsText(everyDay)).toBe('Every day 06:00–08:00');
    expect(hotspotWindowsText(everyDay.slice(0, 5))).toBe('Weekdays 06:00–08:00');
    expect(hotspotWindowsText([...saturdayLunch, { day: 7, start: '12:00', end: '14:00' }])).toBe(
      'Weekends 12:00–14:00',
    );
  });
});

describe('hotspot circle', () => {
  it('is a closed ring the right size', () => {
    const ring = circleRing(-33.5, 18.5, 300);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    // The first point is due east, 300 m away.
    const [lng] = ring[0]!;
    const metres = (lng - 18.5) * 111_320 * Math.cos((-33.5 * Math.PI) / 180);
    expect(metres).toBeCloseTo(300, 0);
  });
});
