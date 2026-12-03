import type { PaymentMethod, TripStatus } from '@drivers/shared';

export interface AdminTrip {
  id: string;
  status: TripStatus;
  fare_cents: number;
  distance_m: number | null;
  passengers: number;
  paid_by: PaymentMethod | null;
  needs_card: boolean;
  from_zone: string;
  to_zone: string;
  pickup_note: string | null;
  rider: { name: string | null; phone: string | null };
  driver: { name: string | null; phone: string | null } | null;
  offers: number;
  /** Set when the trip was part of a shared ride. */
  shared: { code: string; kind: 'group' | 'open' | 'fill'; stop: number | null; solo_fare_cents: number | null; riders: number } | null;
  cancel_reason: string | null;
  requested_at: string;
  accepted_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
}

export interface AdminZone {
  id: string;
  name: string;
  active: boolean;
  area_km2: number;
  /** Null means the zone uses the default pricing. */
  base_fare_cents: number | null;
  per_km_cents: number | null;
  min_fare_cents: number | null;
  geojson: unknown;
}

export const TRIP_STATUS_LABEL: Record<TripStatus, string> = {
  searching: 'Searching',
  accepted: 'Driver on the way',
  arrived: 'Driver at pickup',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_drivers: 'No driver found',
};

/** Badge colour classes from globals.css. */
export const TRIP_STATUS_TONE: Record<TripStatus, string> = {
  searching: 'pending',
  accepted: 'pending',
  arrived: 'pending',
  in_progress: 'online',
  completed: 'approved',
  cancelled: 'missing',
  no_drivers: 'expired',
};

export function formatTime(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-ZA', {
    timeZone: 'Africa/Johannesburg',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
