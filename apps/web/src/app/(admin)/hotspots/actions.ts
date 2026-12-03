'use server';

import { checkHotspotWindows, HOTSPOT_MAX_RADIUS_M, HOTSPOT_MIN_RADIUS_M } from '@drivers/shared';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';

export interface HotspotResult {
  ok: boolean;
  message: string;
  id?: string;
}

export interface HotspotInput {
  id: string | null;
  name: string;
  lat: number | null;
  lng: number | null;
  radius_m: number;
  /** 'pct' for a percent of the base fare, 'rand' for an amount off it. */
  kind: 'pct' | 'rand';
  /** The percent, or rands (cents allowed, e.g. 7.50). */
  amount: number;
  active: boolean;
  windows: { day: number; start: string; end: string }[];
}

/**
 * Called straight from the hotspot editor. Returns a result instead of
 * throwing, so a mistake shows as a message on the page.
 */
export async function saveHotspot(input: HotspotInput): Promise<HotspotResult> {
  try {
    const name = String(input?.name ?? '').trim();
    if (name.length < 2) return { ok: false, message: 'Give the hotspot a name, e.g. Shoprite Atlantis.' };
    if (typeof input.lat !== 'number' || typeof input.lng !== 'number')
      return { ok: false, message: 'Click the map where the hotspot is.' };
    const radius = Math.round(Number(input.radius_m));
    if (!Number.isFinite(radius) || radius < HOTSPOT_MIN_RADIUS_M || radius > HOTSPOT_MAX_RADIUS_M)
      return { ok: false, message: `The size must be ${HOTSPOT_MIN_RADIUS_M} to ${HOTSPOT_MAX_RADIUS_M} m from the middle.` };
    const amount = Number(input.amount);
    let discount: { discount_pct: number } | { discount_cents: number };
    if (input.kind === 'pct') {
      if (!Number.isInteger(amount) || amount < 1 || amount > 100)
        return { ok: false, message: 'A percent discount must be a whole number from 1 to 100.' };
      discount = { discount_pct: amount };
    } else {
      const cents = Math.round(amount * 100);
      if (!Number.isFinite(cents) || cents < 100 || cents > 100000)
        return { ok: false, message: 'A rand discount must be R1 to R1 000.' };
      discount = { discount_cents: cents };
    }
    const windows = checkHotspotWindows(input.windows ?? []);
    if (!windows.ok) return { ok: false, message: windows.error };

    const supabase = await createClient();
    const { data, error } = await supabase.rpc('admin_save_hotspot', {
      p: {
        id: input.id || null,
        name,
        lat: input.lat,
        lng: input.lng,
        radius_m: radius,
        ...discount,
        active: input.active !== false,
        windows: windows.windows,
      },
    });
    if (error) return { ok: false, message: error.message };
    revalidatePath('/hotspots');
    return { ok: true, message: `Saved ${name}.`, id: data as string };
  } catch (e) {
    console.error('saveHotspot failed', e);
    return { ok: false, message: 'Something went wrong saving the hotspot. Reload the page and try again.' };
  }
}

export async function deleteHotspot(id: string): Promise<HotspotResult> {
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc('admin_delete_hotspot', { p_id: id });
    if (error) return { ok: false, message: error.message };
    revalidatePath('/hotspots');
    return { ok: true, message: 'Hotspot deleted.' };
  } catch (e) {
    console.error('deleteHotspot failed', e);
    return { ok: false, message: 'Something went wrong deleting the hotspot. Reload the page and try again.' };
  }
}
