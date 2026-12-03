/**
 * Ride booking rules shared by the rider app, the driver app and the
 * dashboard. The dispatch numbers mirror public.dispatch_setting() in the
 * ride_booking migration.
 */

import type { QuoteHotspot } from './hotspots';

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
  /** The drop-off's zone, or for one outside every zone the rider's note or "Outside our area". */
  to_zone: string;
  /** The drop-off is outside every zone. Missing on servers from before drop-offs could be. */
  outside_area?: boolean;
  /** The charge for the driver's empty drive back, included in fare_cents; null when none. */
  return_cents?: number | null;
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
  /**
   * Only on a shared ride. Riders get RiderShare, drivers DriverShare (see
   * isDriverShare).
   */
  shared?: RiderShare | DriverShare | null;
}

// ---------------------------------------------------------------------------
// Shared rides. The rules are in the shared_rides migration; the split is
// mirrored in pricing.ts.
// ---------------------------------------------------------------------------

/**
 * group: friends join with a code. open: strangers going the same way are
 * matched. fill: a driver at a hotspot fills their car and riders book slots.
 */
export type ShareKind = 'group' | 'open' | 'fill';
/** How a rider books a shared ride: start a group, share with strangers, or join with a code. */
export type ShareMode = 'group' | 'open' | 'join';
export type SharedRideStatus = 'gathering' | 'dispatching' | 'matched' | 'closed';

/** Strangers count as "at the same pickup" within this distance. */
export const SHARE_PICKUP_METRES = 250;
/** The longest a group ride waits for friends before asking a driver. */
export const SHARE_GROUP_MINUTES = 10;

export interface SharedRider {
  first_name: string;
  passengers: number;
  /** Rider view: this is you. */
  me?: boolean;
}

/** A filling car as a booked rider sees it: the car, the driver, when it leaves. */
export interface RiderFill {
  hotspot: string;
  seats: number;
  /** When it leaves if it isn't full first. */
  leave_by: string | null;
  /** Set once the car has left. */
  left_at: string | null;
  driver?: {
    first_name: string;
    vehicle: { make: string; model: string; colour: string | null; registration: string } | null;
  } | null;
}

/** A shared ride as a rider sees it: who else is in it, first names only. */
export interface RiderShare {
  ride_id: string;
  kind: ShareKind;
  code: string;
  status: SharedRideStatus;
  /** When the wait for others ends and a driver is asked. */
  dispatch_at: string;
  is_lead: boolean;
  /** What this rider would have paid alone. */
  solo_fare_cents: number | null;
  /** This rider's place in the drop-off order, from 1. */
  stop: number | null;
  stops: number;
  max_seats: number;
  seats_left: number;
  riders: SharedRider[];
  /** Only on a filling car. */
  fill?: RiderFill;
}

/** One rider's drop-off, as the driver sees it. */
export interface DriverShareStop {
  trip_id: string;
  first_name: string;
  status: TripStatus;
  passengers: number;
  fare_cents: number;
  needs_card: boolean;
  paid_by: PaymentMethod | null;
  dropoff: LatLng;
  dropoff_note: string | null;
  pickup_note: string | null;
  to_zone: string;
  outside_area?: boolean;
  stop: number | null;
}

/** A shared ride as the driver sees it: every stop, in order, and the total. */
export interface DriverShare {
  ride_id: string;
  kind: ShareKind;
  total_cents: number;
  riders: DriverShareStop[];
  /** Only on a filling car. */
  fill?: Omit<RiderFill, 'driver'>;
}

export const isDriverShare = (s: Trip['shared']): s is DriverShare => !!s && 'total_cents' in s;
export const isRiderShare = (s: Trip['shared']): s is RiderShare => !!s && 'code' in s;

/** Why a rider can't share: nobody to share with yet, sharing is off, no room, or their stop is too far off the route. */
export type ShareUnavailable = 'none' | 'off' | 'full' | 'too_far' | 'already_in';

// ---------------------------------------------------------------------------
// Filling rides: a driver at a hotspot fills their car. The rules are in the
// fill_rides migration.
// ---------------------------------------------------------------------------

/** Riders see a filling car this far from their pickup at most (and inside its hotspot). */
export const FILL_WALK_METRES = 1000;
/** The most slots a driver can open. */
export const FILL_MAX_SEATS = 7;

/** A car filling near the rider, before they've said where they're going: no price, no names. */
export interface FillNearby {
  ride_id: string;
  hotspot: string;
  seats: number;
  seats_left: number;
  /** When it would leave if the rider booked now and nobody else did. */
  leave_by: string;
  /** How far the car is, to the nearest 50 m. */
  away_m: number;
}

/** A slot in a filling car for this rider's drop-off, with their share. */
export interface FillOffer extends FillNearby {
  fare_cents: number;
  /** What riding alone from the car would cost. */
  solo_cents: number;
  distance_m: number;
}

/** The car a driver is filling, as driver_current() returns it. */
export interface DriverFill {
  ride_id: string;
  hotspot: string;
  seats: number;
  seats_used: number;
  /** Null until the first booking. */
  leave_by: string | null;
  /** When an empty car stops filling. */
  fill_until: string;
  total_cents: number;
  riders: { first_name: string; passengers: number; fare_cents: number; needs_card: boolean; to_zone: string }[];
}

/** The hotspot a free driver is parked in, so the app can offer "Fill my car". */
export interface DriverHotspot {
  name: string;
  max_seats: number;
  default_seats: number;
}

/** "Leaves when full or by 13:20" needs the clock time in Cape Town. */
export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-ZA', {
    timeZone: 'Africa/Johannesburg',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** quote_shared_ride(): the solo price and, when there is one, a ride to share. */
export interface SharedQuote {
  solo: FareQuote;
  /** A car filling at this pickup the rider can book a slot in. */
  fill?: FillOffer | null;
  /** How long a new open ride waits for others before it goes solo. */
  wait_seconds: number;
  max_seats: number;
  reason: ShareUnavailable | null;
  share: {
    ride_id: string;
    kind: ShareKind;
    fare_cents: number;
    pickup: LatLng;
    pickup_note: string | null;
    riders: SharedRider[];
    seats_left: number;
  } | null;
}

/** shared_ride_by_code(): a friend's ride. */
export interface SharedRideInvite {
  ride_id: string;
  kind: ShareKind;
  code: string;
  pickup: LatLng;
  pickup_note: string | null;
  from_zone: string;
  riders: SharedRider[];
  seats_left: number;
}

/** "Thandi", "Thandi and Sam", "Thandi, Sam and Carmen". */
export function nameList(names: string[], and = 'and'): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} ${and} ${names[names.length - 1]}`;
}

/** A 4-digit share code from whatever the rider typed ("join 12 34" is 1234), or null. */
export function parseShareCode(text: string): string | null {
  const digits = text.replace(/\D/g, '');
  return digits.length === 4 ? digits : null;
}

/** Whole percent saved against riding alone, e.g. 35. */
export function savingPercent(shareCents: number, soloCents: number | null | undefined): number {
  if (!soloCents || shareCents >= soloCents) return 0;
  return Math.round((1 - shareCents / soloCents) * 100);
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
  /** The car the driver is filling at a hotspot. */
  fill?: DriverFill | null;
  /** The hotspot a free driver is parked in. */
  hotspot?: DriverHotspot | null;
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
  /** The drop-off is outside every zone. */
  outside_area?: boolean;
  /** The charge for the driver's empty drive back, included in fare_cents. */
  return_cents?: number;
  /** Set when the pickup is at a hotspot right now and it made the trip cheaper. */
  hotspot?: QuoteHotspot;
  /** The extra for riding alone now while a car fills at the pickup, included in fare_cents. */
  alone_extra_cents?: number;
  /** quote_fare() only: a car filling at this pickup the rider can book a slot in. */
  fill?: FillOffer;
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
  trip_too_long: "That's further than we go. Choose a drop-off closer by.",
  fare_changed: 'The price has changed since you looked. Check the new price and book again.',
  passengers: 'A ride takes 1 to 7 passengers.',
  active_trip: 'You already have a trip booked.',
  offline: 'Go online first.',
  share_gone: 'That shared ride has already left. Check the price and book again.',
  share_too_far: 'Your stop is too far off this ride’s route to share. Book your own ride.',
  share_full: 'That shared ride is full.',
  share_off: 'Shared rides are switched off right now. You can still ride alone.',
  share_code: 'No ride is waiting with that code. Check the 4 numbers with your friend.',
  fill_off: 'Filling your car is switched off right now.',
  fill_busy: 'Finish your trip first.',
  fill_location: "We can't see where you are. Check your location is on.",
  fill_not_hotspot: 'You can fill your car only at a hotspot while it’s on.',
  fill_seats: 'Choose how many seats you have free.',
  fill_gone: 'You’re not filling your car any more.',
  fill_empty: 'Nobody has booked yet. Stop filling instead.',
  fill_booked: 'Riders have booked. Tap Leave now to take them.',
};
