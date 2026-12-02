'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

function back(error?: string, saved?: string): never {
  revalidatePath('/fares');
  if (error) redirect(`/fares?error=${encodeURIComponent(error)}`);
  redirect(`/fares${saved ? `?saved=${encodeURIComponent(saved)}` : ''}`);
}

export async function saveZone(formData: FormData) {
  const id = String(formData.get('id') ?? '') || null;
  const name = String(formData.get('name') ?? '').trim();
  const raw = String(formData.get('geojson') ?? '').trim();
  const active = formData.get('active') === 'on';
  if (!name) back('Give the zone a name.');

  let geojson: unknown;
  try {
    geojson = JSON.parse(raw);
  } catch {
    back('The shape isn’t valid GeoJSON. Copy it from geojson.io again.');
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('admin_save_zone', {
    p_id: id,
    p_name: name,
    p_geojson: geojson,
    p_active: active,
  });
  if (error) back(error.message);
  back(undefined, `Saved ${name}.`);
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
