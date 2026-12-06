import { ACTIVE_TRIP_STATUSES, formatDistance, formatRand } from '@drivers/shared';
import Link from 'next/link';
import { AutoRefresh } from '@/components/auto-refresh';
import { createClient } from '@/lib/supabase/server';
import { TRIP_STATUS_LABEL, TRIP_STATUS_TONE, formatTime, type AdminTrip } from '@/lib/trips';

interface AdminFillRide {
  ride_id: string;
  hotspot: string;
  driver: { name: string | null; phone: string | null };
  seats: number;
  seats_used: number;
  riders: { name: string | null; passengers: number; fare_cents: number; to_zone: string }[];
  started_at: string;
  leave_by: string | null;
  fill_until: string;
}

const VIEWS = { live: 'Live', today: 'Last 24 hours', all: 'Recent' } as const;
type View = keyof typeof VIEWS;

export default async function TripsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view: rawView } = await searchParams;
  const view: View = rawView && rawView in VIEWS ? (rawView as View) : 'live';

  const supabase = await createClient();
  const [{ data, error }, fillRes] = await Promise.all([
    supabase.rpc('admin_trips', { p_limit: 300 }),
    supabase.rpc('admin_fill_rides'),
  ]);
  if (error) return <div className="error">Couldn&apos;t load trips: {error.message}</div>;
  // Cars filling at hotspots right now. Older databases don't have them yet.
  const filling = (fillRes.error ? [] : (fillRes.data ?? [])) as AdminFillRide[];

  const trips = (data ?? []) as AdminTrip[];
  const dayAgo = Date.now() - 86_400_000;
  const matches = (v: View, t: AdminTrip) =>
    v === 'live'
      ? ACTIVE_TRIP_STATUSES.includes(t.status)
      : v === 'today'
        ? new Date(t.requested_at).getTime() > dayAgo
        : true;
  const shown = trips.filter((t) => matches(view, t));
  const lastDay = trips.filter((t) => matches('today', t));
  const completed = lastDay.filter((t) => t.status === 'completed');

  return (
    <>
      <AutoRefresh seconds={15} />
      <h1>Trips</h1>
      <p className="muted">
        Last 24 hours: {lastDay.length} requested, {completed.length} completed,{' '}
        {lastDay.filter((t) => t.status === 'no_drivers').length} without a driver. Riders paid drivers{' '}
        {formatRand(completed.reduce((sum, t) => sum + t.fare_cents, 0))} directly.
      </p>

      <nav className="tabs" aria-label="Filter trips">
        {(Object.keys(VIEWS) as View[]).map((v) => (
          <Link key={v} className="tab" href={`/trips?view=${v}`} aria-current={v === view ? 'page' : undefined}>
            {VIEWS[v]} ({trips.filter((t) => matches(v, t)).length})
          </Link>
        ))}
      </nav>

      {filling.length > 0 && (
        <div className="card table-wrap">
          <h2>Cars filling now</h2>
          <table>
            <thead>
              <tr>
                <th>Where</th>
                <th>Seats</th>
                <th>Leaves</th>
                <th>Riders</th>
                <th>Driver</th>
              </tr>
            </thead>
            <tbody>
              {filling.map((f) => (
                <tr key={f.ride_id}>
                  <td>
                    {f.hotspot}
                    <div className="muted small">Since {formatTime(f.started_at)}</div>
                  </td>
                  <td>
                    {f.seats_used} of {f.seats} booked
                  </td>
                  <td>
                    {f.leave_by ? `When full or ${formatTime(f.leave_by)}` : `Stops at ${formatTime(f.fill_until)} if nobody books`}
                  </td>
                  <td>
                    {f.riders.length === 0 ? (
                      <span className="muted">None yet</span>
                    ) : (
                      f.riders.map((r, i) => (
                        <div key={i} className="small">
                          {r.name || 'No name'}
                          {r.passengers > 1 ? ` +${r.passengers - 1}` : ''} → {r.to_zone} · {formatRand(r.fare_cents)}
                        </div>
                      ))
                    )}
                  </td>
                  <td>
                    {f.driver.name || 'No name'}
                    <div className="muted small">{f.driver.phone}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="card table-wrap">
        {shown.length === 0 ? (
          <p className="muted">{view === 'live' ? 'No trips under way right now.' : 'No trips yet.'}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Requested</th>
                <th>Status</th>
                <th>Route</th>
                <th>Fare</th>
                <th>Rider</th>
                <th>Driver</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((t) => (
                <tr key={t.id}>
                  <td>{formatTime(t.requested_at)}</td>
                  <td>
                    <span className={`badge ${TRIP_STATUS_TONE[t.status]}`}>{TRIP_STATUS_LABEL[t.status]}</span>
                    {t.status === 'searching' && <div className="muted small">{t.offers} offered so far</div>}
                    {t.cancel_reason && <div className="muted small">{t.cancel_reason}</div>}
                  </td>
                  <td>
                    {t.from_zone} → {t.to_zone}
                    {(t.distance_m || t.passengers > 1) && (
                      <div className="muted small">
                        {t.distance_m ? formatDistance(t.distance_m) : ''}
                        {t.distance_m && t.passengers > 1 ? ' · ' : ''}
                        {t.passengers > 1 ? `${t.passengers} people` : ''}
                      </div>
                    )}
                    {t.pickup_note && <div className="muted small">Pickup: {t.pickup_note}</div>}
                    {t.shared && (
                      <div className="muted small">
                        Shared ({t.shared.kind === 'group' ? 'friends' : t.shared.kind === 'fill' ? 'filled at a hotspot' : 'strangers'}) · code {t.shared.code} ·{' '}
                        {t.shared.riders} rider{t.shared.riders === 1 ? '' : 's'}
                        {t.shared.stop ? ` · drop-off ${t.shared.stop}` : ''}
                      </div>
                    )}
                  </td>
                  <td>
                    {formatRand(t.fare_cents)}
                    {t.shared?.solo_fare_cents && t.shared.solo_fare_cents > t.fare_cents ? (
                      <div className="muted small">{formatRand(t.shared.solo_fare_cents)} alone</div>
                    ) : null}
                    <div className="muted small">
                      {t.paid_by ? `Paid by ${t.paid_by}` : t.needs_card ? 'Wants to pay by card' : ''}
                    </div>
                  </td>
                  <td>
                    {t.rider.name || 'No name'}
                    <div className="muted small">{t.rider.phone}</div>
                  </td>
                  <td>
                    {t.driver ? (
                      <>
                        {t.driver.name || 'No name'}
                        <div className="muted small">{t.driver.phone}</div>
                      </>
                    ) : (
                      <span className="muted">None</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
