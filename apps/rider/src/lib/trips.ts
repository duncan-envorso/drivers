import {
  TRIP_ERROR_MESSAGES,
  isActiveTrip,
  pickupArea,
  type DriverPosition,
  type FareQuote,
  type LatLng,
  type PickupArea,
  type SharedQuote,
  type SharedRideInvite,
  type ShareMode,
  type Trip,
} from '@drivers/shared';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { supabase } from './supabase';

/** An error from a booking function. The hint lets screens say it in the rider's language. */
export class TripError extends Error {
  constructor(
    message: string,
    readonly hint: string | null,
  ) {
    super(message);
  }
}

function fail(error: { message: string; hint?: string | null }): never {
  const hint = error.hint ?? null;
  throw new TripError((hint && TRIP_ERROR_MESSAGES[hint]) || error.message, hint);
}

/** The outlines of the zones we pick up in, for keeping pickup suggestions inside them. Null when unknown. */
export async function loadPickupArea(): Promise<PickupArea | null> {
  const { data, error } = await supabase.rpc('pickup_areas');
  return error ? null : pickupArea(data);
}

/** Names of the areas we pick up in, for the "not there yet" screen. */
export async function activeAreaNames(): Promise<string[]> {
  const { data } = await supabase.from('fare_zones').select('name').eq('active', true).order('name');
  return (data ?? []).map((z: { name: string }) => z.name);
}

const apiBase = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000';

/**
 * The road distance for a trip, worked out and saved by our server, which
 * prices the trip from its own figure. Null when routing is down or the rider
 * is offline: the database then estimates from the straight line.
 */
export async function roadDistance(pickup: LatLng, dropoff: LatLng): Promise<number | null> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return null;
    const res = await fetch(`${apiBase}/api/road-distance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ pickup: { lat: pickup.lat, lng: pickup.lng }, dropoff: { lat: dropoff.lat, lng: dropoff.lng } }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { distance_m?: unknown };
    return typeof body.distance_m === 'number' ? body.distance_m : null;
  } catch {
    return null;
  }
}

/**
 * The price for a trip. roadDistanceM comes from roadDistance(); the database
 * uses the figure our server saved for the trip, not this one, and estimates
 * from the straight line when there's none.
 */
export async function quoteFare(
  pickup: LatLng,
  dropoff: LatLng,
  roadDistanceM: number | null,
  passengers: number,
): Promise<FareQuote> {
  const { data, error } = await supabase.rpc('quote_fare', {
    p_pickup_lat: pickup.lat,
    p_pickup_lng: pickup.lng,
    p_dropoff_lat: dropoff.lat,
    p_dropoff_lng: dropoff.lng,
    p_road_distance_m: roadDistanceM,
    p_passengers: passengers,
  });
  if (error) fail(error);
  return data as FareQuote;
}

export async function requestTrip(input: {
  pickup: LatLng;
  dropoff: LatLng;
  pickupNote: string;
  dropoffNote: string;
  needsCard: boolean;
  roadDistanceM: number | null;
  passengers: number;
  /** The price the rider was shown. Booking fails with fare_changed if it has moved. */
  quotedFareCents: number;
}): Promise<Trip> {
  const { data, error } = await supabase.rpc('request_trip', {
    p_pickup_lat: input.pickup.lat,
    p_pickup_lng: input.pickup.lng,
    p_dropoff_lat: input.dropoff.lat,
    p_dropoff_lng: input.dropoff.lng,
    p_pickup_note: input.pickupNote,
    p_dropoff_note: input.dropoffNote,
    p_needs_card: input.needsCard,
    p_road_distance_m: input.roadDistanceM,
    p_quoted_fare_cents: input.quotedFareCents,
    p_passengers: input.passengers,
  });
  if (error) fail(error);
  return data as Trip;
}

/**
 * The solo price and the sharing options in one: who the rider could share
 * with and their share, or why not. With rideId, the friend's ride they have
 * the code for.
 */
export async function quoteSharedRide(
  pickup: LatLng,
  dropoff: LatLng,
  roadDistanceM: number | null,
  passengers: number,
  rideId: string | null,
): Promise<SharedQuote> {
  const { data, error } = await supabase.rpc('quote_shared_ride', {
    p_pickup_lat: pickup.lat,
    p_pickup_lng: pickup.lng,
    p_dropoff_lat: dropoff.lat,
    p_dropoff_lng: dropoff.lng,
    p_road_distance_m: roadDistanceM,
    p_passengers: passengers,
    p_ride_id: rideId,
  });
  if (error) fail(error);
  return data as SharedQuote;
}

/** A friend's shared ride by its 4-digit code. */
export async function sharedRideByCode(code: string): Promise<SharedRideInvite> {
  const { data, error } = await supabase.rpc('shared_ride_by_code', { p_code: code });
  if (error) fail(error);
  return data as SharedRideInvite;
}

/**
 * Books a shared ride. mode 'group' starts one friends join with a code;
 * 'open' shares with strangers (joining rideId, the ride the rider was shown,
 * or starting a new one); 'join' joins rideId with a code.
 */
export async function requestSharedTrip(input: {
  pickup: LatLng;
  dropoff: LatLng;
  pickupNote: string;
  dropoffNote: string;
  needsCard: boolean;
  roadDistanceM: number | null;
  passengers: number;
  quotedFareCents: number;
  mode: ShareMode;
  rideId: string | null;
}): Promise<Trip> {
  const { data, error } = await supabase.rpc('request_shared_trip', {
    p_pickup_lat: input.pickup.lat,
    p_pickup_lng: input.pickup.lng,
    p_dropoff_lat: input.dropoff.lat,
    p_dropoff_lng: input.dropoff.lng,
    p_pickup_note: input.pickupNote,
    p_dropoff_note: input.dropoffNote,
    p_needs_card: input.needsCard,
    p_road_distance_m: input.roadDistanceM,
    p_quoted_fare_cents: input.quotedFareCents,
    p_passengers: input.passengers,
    p_mode: input.mode,
    p_ride_id: input.rideId,
  });
  if (error) fail(error);
  return data as Trip;
}

/** The rider who started a shared ride stops waiting for others. */
export async function startSharedSearch(tripId: string): Promise<Trip> {
  const { data, error } = await supabase.rpc('start_shared_search', { p_trip_id: tripId });
  if (error) fail(error);
  return data as Trip;
}

export async function currentTrip(): Promise<Trip | null> {
  const { data, error } = await supabase.rpc('my_current_trip');
  if (error) fail(error);
  return (data as Trip | null) ?? null;
}

export async function cancelTrip(tripId: string, reason?: string): Promise<Trip> {
  const { data, error } = await supabase.rpc('cancel_trip', { p_trip_id: tripId, p_reason: reason ?? null });
  if (error) fail(error);
  return data as Trip;
}

/** Riders keep their name on the shared profile; drivers see the first name. */
export async function saveName(userId: string, fullName: string) {
  const { error } = await supabase.from('profiles').update({ full_name: fullName.trim() }).eq('id', userId);
  if (error) fail(error);
}

export async function loadName(userId: string): Promise<string | null> {
  const { data } = await supabase.from('profiles').select('full_name').eq('id', userId).maybeSingle();
  return data?.full_name ?? null;
}

// While searching, the app checks every few seconds: that check is also what
// moves the request on to the next driver when one doesn't answer.
const SEARCH_POLL_MS = 4_000;
// With Realtime connected, a slow safety check; without it, the fallback.
const LIVE_POLL_MS = 30_000;
const FALLBACK_POLL_MS = 10_000;

/**
 * Follows one trip: its status and, while the driver is coming or driving,
 * their position. Positions arrive over Realtime from the driver's phone; if
 * the connection drops the app falls back to the last stored position.
 */
export function useTrip(tripId: string | null) {
  const [trip, setTrip] = useState<Trip | null>(null);
  const [driverPosition, setDriverPosition] = useState<DriverPosition | null>(null);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latestBroadcast = useRef(0);
  // The last answer, so a check that finds nothing new doesn't redraw the screen.
  const lastSeen = useRef('');

  const refresh = useCallback(async () => {
    if (!tripId) return;
    const { data, error: err } = await supabase.rpc('get_trip', { p_trip_id: tripId });
    if (err) {
      setError(err.message);
      return;
    }
    setError(null);
    const seen = JSON.stringify(data);
    if (seen === lastSeen.current) return;
    lastSeen.current = seen;
    const next = data as Trip;
    setTrip(next);
    // Use the stored position only if it's newer than the last broadcast.
    const stored = next.driver_location;
    if (!stored || !isActiveTrip(next.status)) setDriverPosition(null);
    else if (new Date(stored.at).getTime() > latestBroadcast.current) setDriverPosition(stored);
  }, [tripId]);

  useEffect(() => {
    setTrip(null);
    setDriverPosition(null);
    latestBroadcast.current = 0;
    lastSeen.current = '';
    refresh();
  }, [refresh]);

  const status = trip?.status ?? null;
  const active = status !== null && isActiveTrip(status);

  useEffect(() => {
    if (!tripId || !active) return;
    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    (async () => {
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel = supabase
        .channel(`trip:${tripId}`, { config: { private: true } })
        .on('broadcast', { event: 'status' }, () => refresh())
        // Someone joined or left a shared ride.
        .on('broadcast', { event: 'shared' }, () => refresh())
        .on('broadcast', { event: 'location' }, ({ payload }) => {
          const p = payload as DriverPosition;
          latestBroadcast.current = new Date(p.at).getTime();
          // A car standing still doesn't need the map and ETA redrawn.
          setDriverPosition((cur) =>
            cur && cur.lat === p.lat && cur.lng === p.lng && cur.heading === p.heading ? cur : p,
          );
        })
        .subscribe((s) => setLive(s === 'SUBSCRIBED'));
    })();
    return () => {
      cancelled = true;
      setLive(false);
      if (channel) supabase.removeChannel(channel);
    };
  }, [tripId, active, refresh]);

  useEffect(() => {
    if (!tripId || !active) return;
    const ms = status === 'searching' ? SEARCH_POLL_MS : live ? LIVE_POLL_MS : FALLBACK_POLL_MS;
    const id = setInterval(refresh, ms);
    return () => clearInterval(id);
  }, [tripId, active, status, live, refresh]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  return { trip, setTrip, driverPosition, live, error, refresh };
}
