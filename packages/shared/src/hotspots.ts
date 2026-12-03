/**
 * Hotspots: places and times where drivers already wait (Shoprite around 1pm
 * on a Saturday, say), so pickups there cost less. The database applies them
 * (public.price_trip in the hotspots migration); this mirrors the rules for
 * the dashboard: the discount on the base fare, the weekly times in Cape Town
 * time, and the circle drawn on the map.
 */

/** 1 is Monday, 7 is Sunday (ISO), as the database stores them. */
export type HotspotDay = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface HotspotWindow {
  day: HotspotDay;
  /** "HH:MM", Cape Town time. */
  start: string;
  /** "HH:MM", up to "24:00" for the end of the day. */
  end: string;
}

export interface Hotspot {
  id: string;
  name: string;
  active: boolean;
  lat: number;
  lng: number;
  radius_m: number;
  /** One of these: a percent of the base fare, or cents off it. */
  discount_pct: number | null;
  discount_cents: number | null;
  windows: HotspotWindow[];
}

/** What a quote says when a hotspot made it cheaper. */
export interface QuoteHotspot {
  name: string;
  /** What the rider saves, already taken off fare_cents. */
  off_cents: number;
}

export const HOTSPOT_DAYS: { day: HotspotDay; short: string; long: string }[] = [
  { day: 1, short: 'Mon', long: 'Monday' },
  { day: 2, short: 'Tue', long: 'Tuesday' },
  { day: 3, short: 'Wed', long: 'Wednesday' },
  { day: 4, short: 'Thu', long: 'Thursday' },
  { day: 5, short: 'Fri', long: 'Friday' },
  { day: 6, short: 'Sat', long: 'Saturday' },
  { day: 7, short: 'Sun', long: 'Sunday' },
];

export const HOTSPOT_MIN_RADIUS_M = 50;
export const HOTSPOT_MAX_RADIUS_M = 3000;

/**
 * How much a hotspot takes off a base fare: a percent of it or a rand amount,
 * never more than the base. Mirrors public.hotspot_off.
 */
export function hotspotOffCents(baseCents: number, pct: number | null, cents: number | null): number {
  const off = pct !== null && pct !== undefined ? Math.round((baseCents * pct) / 100) : (cents ?? 0);
  return Math.max(0, Math.min(baseCents, off));
}

/** "13:30" to minutes since midnight; null when it isn't a time. "24:00" is allowed. */
export function minutesOf(time: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min > 0)) return null;
  return h * 60 + min;
}

/** The day (1 Monday to 7 Sunday) and minutes since midnight in Cape Town, which is UTC+2 all year. */
export function capeTownMoment(at: Date): { day: HotspotDay; minutes: number } {
  const local = new Date(at.getTime() + 2 * 60 * 60 * 1000);
  const dow = local.getUTCDay();
  return { day: (dow === 0 ? 7 : dow) as HotspotDay, minutes: local.getUTCHours() * 60 + local.getUTCMinutes() };
}

/** Whether a hotspot's times include a moment: from the start, up to but not including the end. */
export function hotspotOpenAt(windows: HotspotWindow[], at: Date): boolean {
  const { day, minutes } = capeTownMoment(at);
  return windows.some((w) => {
    const s = minutesOf(w.start);
    const e = minutesOf(w.end);
    return w.day === day && s !== null && e !== null && minutes >= s && minutes < e;
  });
}

/**
 * Checks the times an admin typed. A time past midnight must be split in
 * two, like the database asks. Returns the cleaned list or an error message.
 */
export function checkHotspotWindows(
  windows: { day: number; start: string; end: string }[],
): { ok: true; windows: HotspotWindow[] } | { ok: false; error: string } {
  if (!windows.length) return { ok: false, error: 'Add at least one time when the hotspot is on.' };
  const out: HotspotWindow[] = [];
  for (const w of windows) {
    if (!Number.isInteger(w.day) || w.day < 1 || w.day > 7) return { ok: false, error: 'Choose a day for each time.' };
    const s = minutesOf(w.start);
    const e = minutesOf(w.end);
    if (s === null || e === null) return { ok: false, error: 'Write times like 12:00 or 14:30.' };
    if (s >= e) {
      return {
        ok: false,
        error: 'Each time must end after it starts. For one past midnight, add two: to 24:00, and from 00:00 the next day.',
      };
    }
    const pad = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
    out.push({ day: w.day as HotspotDay, start: pad(s), end: pad(e) });
  }
  out.sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
  return { ok: true, windows: out };
}

/** "Sat 12:00–14:00, Sun 12:00–14:00", or "Every day 12:00–14:00" when all seven match. */
export function hotspotWindowsText(windows: HotspotWindow[]): string {
  if (!windows.length) return 'No times';
  const byTime = new Map<string, HotspotDay[]>();
  for (const w of windows) {
    const key = `${w.start}–${w.end}`;
    byTime.set(key, [...(byTime.get(key) ?? []), w.day]);
  }
  return [...byTime.entries()]
    .map(([time, days]) => {
      const set = [...new Set(days)].sort();
      const label =
        set.length === 7
          ? 'Every day'
          : set.join() === '1,2,3,4,5'
            ? 'Weekdays'
            : set.join() === '6,7'
              ? 'Weekends'
              : set.map((d) => HOTSPOT_DAYS[d - 1]!.short).join(', ');
      return `${label} ${time}`;
    })
    .join('; ');
}

/** "R8 off" or "50% off" the base fare. */
export function hotspotDiscountText(h: Pick<Hotspot, 'discount_pct' | 'discount_cents'>): string {
  if (h.discount_pct !== null && h.discount_pct !== undefined) return `${h.discount_pct}% off the base fare`;
  const rands = (h.discount_cents ?? 0) / 100;
  return `R${Number.isInteger(rands) ? rands : rands.toFixed(2)} off the base fare`;
}

/** A circle on the map as a closed ring of [lng, lat] points. */
export function circleRing(lat: number, lng: number, radiusM: number, steps = 48): [number, number][] {
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
  const ring: [number, number][] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    ring.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  ring.push(ring[0]!);
  return ring;
}
