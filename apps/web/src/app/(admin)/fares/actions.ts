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

/** Fares are typed in rands, e.g. 40 or 42.50. Blank removes the fare. */
export async function saveFares(formData: FormData) {
  const supabase = await createClient();
  let changed = 0;
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith('fare:')) continue;
    const [, a, b] = key.split(':');
    const before = String(formData.get(`before:${a}:${b}`) ?? '');
    const text = String(value).trim().replace(/^R\s*/i, '').replace(',', '.');
    if (text === before) continue;

    let cents: number | null = null;
    if (text !== '') {
      const rands = Number(text);
      if (!Number.isFinite(rands) || rands <= 0 || rands > 10000) back(`“${value}” isn’t a valid fare.`);
      cents = Math.round(rands * 100);
    }
    const { error } = await supabase.rpc('admin_set_fare', { p_zone_a: a, p_zone_b: b, p_price_cents: cents });
    if (error) back(error.message);
    changed++;
  }
  back(undefined, changed ? `Saved ${changed} fare${changed === 1 ? '' : 's'}.` : 'Nothing changed.');
}
