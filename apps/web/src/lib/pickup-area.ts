import 'server-only';
import { pickupArea, type PickupArea } from '@drivers/shared';
import { createServiceClient } from '@/lib/supabase/service';

/**
 * The zones we pick up in, for limiting pickup search. Kept for 5 minutes per
 * server instance, so a zone edit reaches search within minutes. Null when no
 * zone is active or the database can't be read; search is then not limited
 * and booking still refuses a pickup outside every zone.
 */
const TTL_MS = 5 * 60_000;
let cached: { at: number; area: PickupArea | null } | null = null;

export async function getPickupArea(): Promise<PickupArea | null> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.area;
  try {
    const { data, error } = await createServiceClient().rpc('pickup_areas');
    if (error) throw error;
    cached = { at: Date.now(), area: pickupArea(data) };
    return cached.area;
  } catch (err) {
    console.error('could not read the pickup area', err);
    return cached?.area ?? null;
  }
}
