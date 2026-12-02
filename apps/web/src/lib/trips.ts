import type { PaymentMethod, TripStatus } from '@drivers/shared';

export interface AdminTrip {
  id: string;
  status: TripStatus;
  fare_cents: number;
  paid_by: PaymentMethod | null;
  needs_card: boolean;
  from_zone: string;
  to_zone: string;
  pickup_note: string | null;
  rider: { name: string | null; phone: string | null };
  driver: { name: string | null; phone: string | null } | null;
  offers: number;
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

/** Opens the shape on geojson.io, a free map editor, to view or redraw it. */
export function geojsonIoLink(geojson: unknown): string {
  return `https://geojson.io/#data=data:application/json,${encodeURIComponent(JSON.stringify(geojson))}`;
}
