import 'server-only';
import type { DriverPosition, LatLng, PaymentMethod, Trip, TripStatus } from '@drivers/shared';
import { env } from '@/lib/env';
import { createServiceClient } from '@/lib/supabase/service';
import { tripIdFromToken } from '@/lib/tracking';

/** What the public tracking page may show (public.track_trip). */
export interface TrackView {
  status: TripStatus;
  fare_cents: number;
  paid_by?: PaymentMethod | null;
  ended_at?: string;
  passengers?: number;
  needs_card?: boolean;
  pickup?: LatLng;
  pickup_note?: string | null;
  dropoff?: LatLng;
  dropoff_note?: string | null;
  from_zone?: string;
  to_zone?: string;
  driver?: Trip['driver'];
  driver_location?: Omit<DriverPosition, 'heading'> | null;
}

/** The view for a tracking link, or null when the link is fake or has expired. */
export async function trackView(token: string): Promise<TrackView | null> {
  const tripId = tripIdFromToken(token, env.trackingSecret());
  if (!tripId) return null;
  const { data, error } = await createServiceClient().rpc('track_trip', { p_trip_id: tripId });
  if (error) throw error;
  return (data as TrackView | null) ?? null;
}
