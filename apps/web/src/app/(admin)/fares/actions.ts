'use server';

import { normaliseZoneShape } from '@drivers/shared';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

export interface ZoneResult {
  ok: boolean;
  message: string;
  id?: string;
}

function back(error?: string, saved?: string): never {
  revalidatePath('/fares');
  if (error) redirect(`/fares?error=${encodeURIComponent(error)}`);
  redirect(`/fares${saved ? `?saved=${encodeURIComponent(saved)}` : ''}`);
}

/**
 * Called straight from the zone editor. Returns a result instead of
 * redirecting or throwing, so a bad shape shows as a message on the page.
 */
export async function saveZone(input: {
  id: string | null;
  name: string;
  shape: unknown;
  active: boolean;
}): Promise<ZoneResult> {
  try {
    const name = String(input?.name ?? '').trim();
    if (name.length < 2) return { ok: false, message: 'Give the zone a name riders will recognise.' };
    const shape = normaliseZoneShape(input?.shape);
    if (!shape.ok) return { ok: false, message: shape.error };

    const supabase = await createClient();
    const { data, error } = await supabase.rpc('admin_save_zone', {
      p_id: input.id || null,
      p_name: name,
      p_geojson: shape.shape,
      p_active: input.active !== false,
    });
    if (error) return { ok: false, message: error.message };
    revalidatePath('/fares');
    return { ok: true, message: `Saved ${name}.`, id: data as string };
  } catch (e) {
    console.error('saveZone failed', e);
    return { ok: false, message: 'Something went wrong saving the zone. Reload the page and try again.' };
  }
}

export async function deleteZone(id: string): Promise<ZoneResult> {
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc('admin_delete_zone', { p_id: id });
    if (error) return { ok: false, message: error.message };
    revalidatePath('/fares');
    return { ok: true, message: 'Zone deleted.' };
  } catch (e) {
    console.error('deleteZone failed', e);
    return { ok: false, message: 'Something went wrong deleting the zone. Reload the page and try again.' };
  }
}

/** "R40", "42,50" or "42.50" to cents. Blank is null; anything else is an error message. */
function randsToCents(value: FormDataEntryValue | null, label: string): number | null | string {
  const text = String(value ?? '')
    .trim()
    .replace(/^R\s*/i, '')
    .replace(/\s/g, '')
    .replace(',', '.');
  if (text === '') return null;
  const rands = Number(text);
  if (!Number.isFinite(rands) || rands < 0 || rands > 10000)
    return `“${String(value)}” isn’t a valid amount for ${label}.`;
  return Math.round(rands * 100);
}

function numberIn(value: FormDataEntryValue | null, min: number, max: number): number | null {
  const n = Number(
    String(value ?? '')
      .trim()
      .replace(',', '.'),
  );
  return String(value ?? '').trim() !== '' && Number.isFinite(n) && n >= min && n <= max ? n : null;
}

/** The default pricing. Amounts are typed in rands. */
export async function savePricing(formData: FormData) {
  const amounts: Record<string, number> = {};
  for (const [field, label] of [
    ['base_fare_cents', 'the base fare'],
    ['per_km_cents', 'the rate per km'],
    ['min_fare_cents', 'the minimum fare'],
    ['extra_passenger_cents', 'each extra passenger'],
  ] as const) {
    const cents = randsToCents(formData.get(field), label);
    if (cents === null) back(`Fill in ${label}.`);
    if (typeof cents === 'string') back(cents);
    amounts[field] = cents;
  }
  const night = numberIn(formData.get('night_multiplier'), 1, 3);
  const peak = numberIn(formData.get('peak_multiplier'), 1, 3);
  if (night === null || peak === null)
    back('Night and busy-time multipliers must be between 1 and 3, e.g. 1.2 for 20% more.');
  const start = numberIn(formData.get('night_start_hour'), 0, 23);
  const end = numberIn(formData.get('night_end_hour'), 0, 23);
  if (start === null || end === null || !Number.isInteger(start) || !Number.isInteger(end)) {
    back('Night hours must be whole hours from 0 to 23.');
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_save_fare_settings', {
    p: {
      ...amounts,
      night_multiplier: night,
      peak_multiplier: peak,
      night_start_hour: start,
      night_end_hour: end,
    },
  });
  if (error) back(error.message);
  back(undefined, 'Saved the pricing.');
}

/** Shared rides: on or off, the charge per extra stop, the smallest share, the cap, seats and the wait. */
export async function saveSharing(formData: FormData) {
  const stop = randsToCents(formData.get('share_stop_cents'), 'each extra stop');
  const min = randsToCents(formData.get('share_min_cents'), 'the smallest share');
  for (const [v, label] of [
    [stop, 'each extra stop'],
    [min, 'the smallest share'],
  ] as const) {
    if (v === null) back(`Fill in ${label}.`);
    if (typeof v === 'string') back(v);
  }
  const cap = numberIn(formData.get('share_cap_pct'), 10, 100);
  if (cap === null || !Number.isInteger(cap)) back('The most a share can be must be a whole percent from 10 to 100.');
  const seats = numberIn(formData.get('share_max_seats'), 2, 7);
  if (seats === null || !Number.isInteger(seats)) back('A shared ride takes 2 to 7 people.');
  const wait = numberIn(formData.get('share_wait_minutes'), 0, 15);
  if (wait === null) back('The wait for others must be 0 to 15 minutes.');

  const supabase = await createClient();
  const current = await supabase.rpc('admin_fare_settings');
  if (current.error) back(current.error.message);
  const { error } = await supabase.rpc('admin_save_fare_settings', {
    p: {
      ...(current.data as Record<string, unknown>),
      share_enabled: formData.get('share_enabled') === 'on',
      share_stop_cents: stop,
      share_min_cents: min,
      share_cap_pct: cap,
      share_max_seats: seats,
      share_wait_seconds: Math.round(wait! * 60),
    },
  });
  if (error) back(error.message);
  back(undefined, 'Saved the shared ride settings.');
}

/** Filling cars at hotspots: on or off, the wait after the first booking, how long an empty car fills, and the extra for riding alone. */
export async function saveFilling(formData: FormData) {
  const wait = numberIn(formData.get('fill_wait_minutes'), 1, 60);
  if (wait === null || !Number.isInteger(wait)) back('The wait after the first booking must be 1 to 60 whole minutes.');
  const empty = numberIn(formData.get('fill_empty_minutes'), 5, 180);
  if (empty === null || !Number.isInteger(empty)) back('How long an empty car fills must be 5 to 180 whole minutes.');
  const alone = numberIn(formData.get('fill_alone_pct'), 0, 100);
  if (alone === null || !Number.isInteger(alone)) back('The extra for riding alone must be a whole percent from 0 to 100.');

  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_save_fill_settings', {
    p: {
      fill_enabled: formData.get('fill_enabled') === 'on',
      fill_wait_minutes: wait,
      fill_empty_minutes: empty,
      fill_alone_pct: alone,
    },
  });
  if (error) back(error.message);
  back(undefined, 'Saved the settings for filling cars.');
}

/** Trips that end outside our areas: the longest trip, and the charge for the drive back. */
export async function saveLongTrips(formData: FormData) {
  const maxKm = numberIn(formData.get('max_trip_km'), 5, 500);
  if (maxKm === null || !Number.isInteger(maxKm)) back('The longest trip must be a whole number of km from 5 to 500.');
  const pct = numberIn(formData.get('return_pct'), 0, 100);
  if (pct === null || !Number.isInteger(pct)) back('The drive-back charge must be a whole percent from 0 to 100.');

  const supabase = await createClient();
  const current = await supabase.rpc('admin_fare_settings');
  if (current.error) back(current.error.message);
  const { error } = await supabase.rpc('admin_save_fare_settings', {
    p: { ...(current.data as Record<string, unknown>), max_trip_km: maxKm, return_pct: pct },
  });
  if (error) back(error.message);
  back(undefined, 'Saved the out-of-area trip settings.');
}

/** Each zone's own base fare, rate and minimum. Blank uses the default. */
export async function saveZonePricing(formData: FormData) {
  const supabase = await createClient();
  let changed = 0;
  const ids = formData.getAll('zone').map(String);
  for (const id of ids) {
    const fields = ['base_fare_cents', 'per_km_cents', 'min_fare_cents'] as const;
    const now = fields.map((f) => String(formData.get(`${f}:${id}`) ?? '').trim());
    const before = fields.map((f) => String(formData.get(`before:${f}:${id}`) ?? ''));
    if (now.every((v, i) => v === before[i])) continue;
    const name = String(formData.get(`name:${id}`) ?? 'the zone');
    const cents = fields.map((f) => randsToCents(formData.get(`${f}:${id}`), name));
    const bad = cents.find((c) => typeof c === 'string');
    if (bad) back(bad as string);
    const [base, perKm, min] = cents as (number | null)[];
    const { error } = await supabase.rpc('admin_set_zone_pricing', {
      p_zone_id: id,
      p_base_fare_cents: base,
      p_per_km_cents: perKm,
      p_min_fare_cents: min,
    });
    if (error) back(error.message);
    changed++;
  }
  back(undefined, changed ? `Saved pricing for ${changed} zone${changed === 1 ? '' : 's'}.` : 'Nothing changed.');
}
