import { roadDistanceMetres, type LatLng } from '@drivers/shared';
import { NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { createAnonClient, createServiceClient } from '@/lib/supabase/service';

/**
 * The road distance for a trip, worked out here rather than in the app:
 * POST /api/road-distance { pickup: {lat, lng}, dropoff: {lat, lng} } with the
 * rider's Supabase access token as a bearer token.
 *
 * The distance is saved in the database (save_road_distance), which uses it
 * to price the trip. The figure the app sends with its quote or booking is
 * no longer believed, so a rider can't lower their own fare.
 */
export const maxDuration = 15;

function point(value: unknown): LatLng | null {
  const p = value as { lat?: unknown; lng?: unknown } | null;
  const lat = typeof p?.lat === 'number' ? p.lat : NaN;
  const lng = typeof p?.lng === 'number' ? p.lng : NaN;
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

const noStore = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: noStore });
  const { data: auth, error: authError } = await createAnonClient().auth.getUser(token);
  if (authError || !auth.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: noStore });

  const body = await readJson(request);
  const pickup = point(body.pickup);
  const dropoff = point(body.dropoff);
  if (!pickup || !dropoff) return NextResponse.json({ error: 'bad_request' }, { status: 400, headers: noStore });

  const metres = await roadDistanceMetres(pickup, dropoff, { timeoutMs: 4000 });
  if (metres === null) return NextResponse.json({ distance_m: null }, { headers: noStore });

  const { data: kept, error } = await createServiceClient().rpc('save_road_distance', {
    p_pickup_lat: pickup.lat,
    p_pickup_lng: pickup.lng,
    p_dropoff_lat: dropoff.lat,
    p_dropoff_lng: dropoff.lng,
    p_distance_m: metres,
  });
  if (error) {
    console.error('saving road distance failed', error.message);
    return NextResponse.json({ distance_m: null }, { headers: noStore });
  }
  return NextResponse.json({ distance_m: kept ? metres : null }, { headers: noStore });
}
