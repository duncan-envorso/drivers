import 'server-only';
import {
  GOOGLE_DETAILS_FIELDS,
  googleAutocompleteBody,
  parseGoogleAutocomplete,
  parseGoogleDetails,
  type LatLng,
  type PickupArea,
  type PlaceSuggestion,
} from '@drivers/shared';
import { createServiceClient } from '@/lib/supabase/service';

/**
 * Google Places (New), used only when OpenStreetMap can't find an address.
 * Off until GOOGLE_MAPS_API_KEY is set. Each kind of call stops for the
 * month at GOOGLE_PLACES_MONTHLY_CAP (default 9 000), under Google's 10 000
 * free calls a month for each.
 */

const BASE = 'https://places.googleapis.com/v1';

export type QuotaKind = 'autocomplete' | 'details';

export const googleKey = () => process.env.GOOGLE_MAPS_API_KEY || null;

function monthlyCap(): number {
  const n = Number(process.env.GOOGLE_PLACES_MONTHLY_CAP);
  return Number.isInteger(n) && n >= 0 ? n : 9000;
}

/** Counts a call against this month's cap. False means don't call Google. */
export async function takeQuota(kind: QuotaKind): Promise<boolean> {
  const { data, error } = await createServiceClient().rpc('use_google_quota', { p_kind: kind, p_cap: monthlyCap() });
  if (error) {
    console.error('google quota check failed', error.message);
    return false;
  }
  return data === true;
}

/** A session token from the app: letters, digits and dashes only. */
export function cleanSession(value: string | null): string | null {
  return value && /^[A-Za-z0-9-]{8,64}$/.test(value) ? value : null;
}

/**
 * Google's suggestions. With `within` (the pickup area), only places inside
 * the box around our zones; Google gives no positions until one is picked,
 * so a place in the box but outside a zone is caught when it's priced.
 */
export async function googleAutocomplete(
  q: string,
  near: LatLng | null,
  session: string,
  within?: PickupArea | null,
): Promise<PlaceSuggestion[]> {
  const key = googleKey();
  if (!key || !(await takeQuota('autocomplete'))) return [];
  const res = await fetch(`${BASE}/places:autocomplete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key },
    body: JSON.stringify(googleAutocompleteBody(q, near, session, within?.bbox)),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Google autocomplete answered ${res.status}: ${await res.text().catch(() => '')}`);
  return parseGoogleAutocomplete(await res.json()).slice(0, 5);
}

export async function googlePlacePosition(placeId: string, session: string | null): Promise<LatLng | null> {
  const key = googleKey();
  if (!key || !(await takeQuota('details'))) return null;
  const url = new URL(`${BASE}/places/${encodeURIComponent(placeId)}`);
  if (session) url.searchParams.set('sessionToken', session);
  const res = await fetch(url, {
    headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': GOOGLE_DETAILS_FIELDS },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Google place details answered ${res.status}: ${await res.text().catch(() => '')}`);
  return parseGoogleDetails(await res.json());
}
