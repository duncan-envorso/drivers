/**
 * Ride booking rules shared by the rider app, the driver app and the
 * dashboard. The dispatch numbers mirror public.dispatch_setting() in the
 * ride_booking migration.
 */

export type TripStatus =
  | 'searching'
  | 'accepted'
  | 'arrived'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'no_drivers';

export type PaymentMethod = 'cash' | 'card';

export const ACTIVE_TRIP_STATUSES: readonly TripStatus[] = ['searching', 'accepted', 'arrived', 'in_progress'];

export const isActiveTrip = (s: TripStatus) => ACTIVE_TRIP_STATUSES.includes(s);

export const OFFER_SECONDS = 20;
export const SEARCH_MINUTES = 5;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface DriverPosition extends LatLng {
  heading?: number | null;
  /** ISO time the position was taken. */
  at: string;
}

/** A trip as get_trip() and driver_current() return it. */
export interface Trip {
  id: string;
  status: TripStatus;
  fare_cents: number;
  /** Null for trips booked before fares went by distance. */
  distance_m: number | null;
  passengers: number;
  time_band: TimeBand | null;
  needs_card: boolean;
  paid_by: PaymentMethod | null;
  pickup: LatLng;
  pickup_note: string | null;
  dropoff: LatLng;
  dropoff_note: string | null;
  from_zone: string;
  to_zone: string;
  cancel_reason: string | null;
  cancelled_by_rider: boolean | null;
  requested_at: string;
  search_started_at: string;
  accepted_at: string | null;
  arrived_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  /** Rider view only. */
  driver?: {
    first_name: string;
    accepts_card: boolean;
    vehicle: { make: string; model: string; colour: string | null; registration: string } | null;
  } | null;
  /** Rider view only: the last stored position, the fallback when Realtime is down. */
  driver_location?: DriverPosition | null;
  /** Driver view only. */
  rider?: { first_name: string } | null;
}

export interface Offer {
  id: string;
  expires_at: string;
  distance_m: number;
  trip: Trip;
}

export interface DriverCurrent {
  offer: Offer | null;
  trip: Trip | null;
  /** Set when the driver answered an offer that had already gone. */
  offer_gone?: boolean;
}

export type TimeBand = 'night' | 'peak';

export interface FareQuote {
  from_zone: string;
  to_zone: string;
  distance_m: number;
  /** 'road' when it came from routing, 'estimate' when worked out from the straight line. */
  distance_source: 'road' | 'estimate';
  passengers: number;
  time_band: TimeBand | null;
  multiplier: number;
  fare_cents: number;
}

/** R40, or R42.50 when there are cents. */
export function formatRand(cents: number): string {
  const rands = cents / 100;
  return Number.isInteger(rands) ? `R${rands}` : `R${rands.toFixed(2)}`;
}

const EARTH_RADIUS_M = 6_371_000;

/** Straight-line distance in metres. */
export function distanceMetres(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "450 m" or "3.2 km". */
export function formatDistance(metres: number): string {
  if (metres < 950) return `${Math.max(50, Math.round(metres / 50) * 50)} m`;
  return `${(metres / 1000).toFixed(1)} km`;
}

/**
 * A rough arrival time from straight-line distance. Roads wind, so we assume
 * 1.4 times the straight line at 30 km/h. No paid routing service needed.
 */
export function etaMinutes(from: LatLng, to: LatLng): number {
  const roadMetres = distanceMetres(from, to) * 1.4;
  return Math.max(1, Math.round(roadMetres / (30_000 / 60)));
}

// ---------------------------------------------------------------------------
// Location sharing. Supabase's free plan includes 2 million Realtime messages
// a month, and a broadcast counts once when sent plus once for each listener.
// A position broadcast to the rider is therefore 2 messages, so the driver app
// only broadcasts while the rider is waiting to be picked up, and less often
// once they're in the car.
// ---------------------------------------------------------------------------

export interface LocationPolicy {
  /** Seconds between writes to the database (dispatch and the fallback). */
  storeEverySeconds: number;
  /** Seconds between Realtime broadcasts to the rider; null means none. */
  broadcastEverySeconds: number | null;
}

export function locationPolicy(tripStatus: TripStatus | null): LocationPolicy {
  switch (tripStatus) {
    case 'accepted':
      // The rider is watching the car come. This is what tracking is for.
      return { storeEverySeconds: 30, broadcastEverySeconds: 10 };
    case 'arrived':
      // The car is standing still at the pickup.
      return { storeEverySeconds: 30, broadcastEverySeconds: null };
    case 'in_progress':
      // The rider is in the car; the trail is kept for safety.
      return { storeEverySeconds: 30, broadcastEverySeconds: 30 };
    default:
      // Waiting for a trip: enough to be found by dispatch.
      return { storeEverySeconds: 60, broadcastEverySeconds: null };
  }
}

/** Skip a broadcast when the car has barely moved, such as at a robot. */
export const MIN_BROADCAST_MOVE_METRES = 25;

export function shouldBroadcast(
  policy: LocationPolicy,
  last: { at: number; position: LatLng } | null,
  now: number,
  position: LatLng,
): boolean {
  if (policy.broadcastEverySeconds === null) return false;
  if (!last) return true;
  if (now - last.at < policy.broadcastEverySeconds * 1000) return false;
  // Send at least once a minute so the rider knows the driver is still there.
  return distanceMetres(last.position, position) >= MIN_BROADCAST_MOVE_METRES || now - last.at >= 60_000;
}

/**
 * Rough Realtime messages for one trip, for the README's budget: broadcasts
 * while the driver comes to the pickup and during the ride, each counted
 * twice, plus status changes sent to both phones.
 */
export function realtimeMessagesPerTrip(pickupMinutes: number, rideMinutes: number): number {
  const pickup = (pickupMinutes * 60) / (locationPolicy('accepted').broadcastEverySeconds ?? Infinity);
  const ride = (rideMinutes * 60) / (locationPolicy('in_progress').broadcastEverySeconds ?? Infinity);
  const statusChanges = 5 * 3; // searching, accepted, arrived, in_progress, completed: sent + 2 listeners
  const offer = 2; // the offer to the driver: sent + 1 listener
  return Math.round((pickup + ride) * 2 + statusChanges + offer);
}

export const RIDER_STATUS_TEXT: Record<TripStatus, string> = {
  searching: 'Finding you a driver',
  accepted: 'Your driver is on the way',
  arrived: 'Your driver is here',
  in_progress: 'On your way',
  completed: 'You have arrived',
  cancelled: 'Trip cancelled',
  no_drivers: 'No drivers available',
};

export const DRIVER_STATUS_TEXT: Record<TripStatus, string> = {
  searching: 'Waiting for a driver',
  accepted: 'Drive to the pickup',
  arrived: 'Waiting for the rider',
  in_progress: 'Drive to the drop-off',
  completed: 'Trip complete',
  cancelled: 'Trip cancelled',
  no_drivers: 'No driver found',
};

/** Messages for the errors the booking functions raise, by their hint. */
export const TRIP_ERROR_MESSAGES: Record<string, string> = {
  outside_area_pickup: "We don't pick up there yet. Move the pickup pin into one of our areas.",
  outside_area_dropoff: "We don't drop off there yet. Choose a drop-off inside one of our areas.",
  fare_changed: 'The price has changed since you looked. Check the new price and book again.',
  passengers: 'A ride takes 1 to 7 passengers.',
  active_trip: 'You already have a trip booked.',
  offline: 'Go online first.',
};
