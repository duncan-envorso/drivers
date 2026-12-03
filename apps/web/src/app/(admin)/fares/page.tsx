import { fareCents, formatRand, hoursText, returnCents, sharePlan, shareWithinCap, type Pricing } from '@drivers/shared';
import { createClient } from '@/lib/supabase/server';
import { SectionBoundary } from '@/components/section-boundary';
import type { AdminZone } from '@/lib/trips';
import { saveFilling, saveLongTrips, savePricing, saveSharing, saveZonePricing } from './actions';
import { ZoneEditor } from './zone-editor';

const randsText = (cents: number | null | undefined) =>
  cents === undefined || cents === null
    ? ''
    : Number.isInteger(cents / 100)
      ? String(cents / 100)
      : (cents / 100).toFixed(2);

const EXAMPLE_KM = [2, 5, 10, 40];

/**
 * Atlantis to places riders go: road distance there, and the drive back to
 * the edge of Atlantis (roughly), for the long trip example.
 */
const LONG_TRIP_EXAMPLES = [
  { to: 'Cape Town city centre', km: 50, backKm: 47 },
  { to: 'Cape Town airport', km: 55, backKm: 52 },
  { to: 'Malmesbury', km: 45, backKm: 42 },
];

/** Four riders from one gym, all heading the same way, for the shared ride example. */
const SHARE_EXAMPLE_KM = [2, 4, 6, 9];

interface Sharing {
  share_enabled: boolean;
  share_stop_cents: number;
  share_min_cents: number;
  share_cap_pct: number;
  share_max_seats: number;
  share_wait_seconds: number;
}

export default async function FaresPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { error: actionError, saved } = await searchParams;
  const supabase = await createClient();
  const [zonesRes, pricingRes] = await Promise.all([supabase.rpc('admin_zones'), supabase.rpc('admin_fare_settings')]);
  if (zonesRes.error) return <div className="error">Couldn&apos;t load zones: {zonesRes.error.message}</div>;
  if (pricingRes.error) return <div className="error">Couldn&apos;t load pricing: {pricingRes.error.message}</div>;

  const zones = (zonesRes.data ?? []) as AdminZone[];
  const raw = pricingRes.data as Record<string, number | string>;
  const pricing = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Number(v)])) as unknown as Pricing;
  const sharing = { ...(pricing as unknown as Sharing), share_enabled: raw.share_enabled as unknown as boolean };
  const shareSettings = { ...pricing, ...sharing };
  const shareRiders = SHARE_EXAMPLE_KM.map((km) => ({ distanceM: km * 1000, soloCents: fareCents(km * 1000, pricing) }));
  const sharePlanExample = sharePlan(
    shareRiders,
    (a, b) => Math.abs(SHARE_EXAMPLE_KM[a]! - SHARE_EXAMPLE_KM[b]!) * 1000,
    shareSettings,
  );
  const maxTripKm = pricing.max_trip_km ?? 80;
  const returnPct = pricing.return_pct ?? 0;
  const nightOn = pricing.night_multiplier > 1;
  const peakOn = pricing.peak_multiplier > 1;
  const percent = (m: number) => `${Math.round((m - 1) * 100)}%`;

  return (
    <>
      <h1>Fares</h1>
      <p className="muted">
        A trip costs a base fare plus a rate for each kilometre on the road, never less than the minimum. Each extra
        passenger adds a fixed amount, and night and busy times can cost more. Riders see the price before they book, it
        stays fixed for the trip, and they pay the driver directly. Trips must start inside an active zone but can end
        anywhere, up to the longest trip below; the zone the trip starts in can have its own rates.
      </p>

      {actionError && (
        <div className="error" role="alert">
          {actionError}
        </div>
      )}
      {saved && (
        <p className="badge approved" role="status">
          {saved}
        </p>
      )}

      <section className="card">
        <h2>Pricing</h2>
        <form action={savePricing} className="pricing-form">
          <label>
            Base fare (R)
            <input
              name="base_fare_cents"
              defaultValue={randsText(pricing.base_fare_cents)}
              inputMode="decimal"
              required
            />
          </label>
          <label>
            Per km (R)
            <input name="per_km_cents" defaultValue={randsText(pricing.per_km_cents)} inputMode="decimal" required />
          </label>
          <label>
            Minimum fare (R)
            <input
              name="min_fare_cents"
              defaultValue={randsText(pricing.min_fare_cents)}
              inputMode="decimal"
              required
            />
          </label>
          <label>
            Each extra passenger (R)
            <input
              name="extra_passenger_cents"
              defaultValue={randsText(pricing.extra_passenger_cents)}
              inputMode="decimal"
              required
            />
          </label>
          <label>
            Night multiplier
            <input name="night_multiplier" defaultValue={pricing.night_multiplier} inputMode="decimal" required />
          </label>
          <label>
            Night from (hour)
            <input name="night_start_hour" defaultValue={pricing.night_start_hour} inputMode="numeric" required />
          </label>
          <label>
            Night until (hour)
            <input name="night_end_hour" defaultValue={pricing.night_end_hour} inputMode="numeric" required />
          </label>
          <label>
            Busy-time multiplier
            <input name="peak_multiplier" defaultValue={pricing.peak_multiplier} inputMode="decimal" required />
          </label>
          <p className="muted small full">
            A multiplier of 1 means no extra charge; 1.2 is 20% more. Night is{' '}
            {nightOn
              ? `${hoursText(pricing.night_start_hour, pricing.night_end_hour)}, ${percent(pricing.night_multiplier)} more`
              : 'off'}
            . Busy times are weekdays 06:00 to 09:00 and 16:00 to 19:00,{' '}
            {peakOn ? `${percent(pricing.peak_multiplier)} more` : 'currently off'}. The minimum applies before extra
            passengers are added.
          </p>
          <p className="full">
            <button className="primary" type="submit">
              Save pricing
            </button>
          </p>
        </form>

        <h3>What riders pay</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Trip</th>
                <th>1 person</th>
                <th>3 people</th>
                {nightOn && <th>1 person at night</th>}
              </tr>
            </thead>
            <tbody>
              {EXAMPLE_KM.map((km) => (
                <tr key={km}>
                  <td>{km} km</td>
                  <td>{formatRand(fareCents(km * 1000, pricing))}</td>
                  <td>{formatRand(fareCents(km * 1000, pricing, 3))}</td>
                  {nightOn && <td>{formatRand(fareCents(km * 1000, pricing, 1, pricing.night_multiplier))}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Trips out of our areas</h2>
        <p className="muted">
          Riders are only picked up inside an active zone, but they can be dropped anywhere, for example in Cape Town.
          Those trips cost the same base fare and rate per km. The driver then drives back empty, so you can add a charge
          for that: a share of the rate per km on the distance from the drop-off back to the nearest zone. It&apos;s
          added after the minimum, isn&apos;t raised at night or busy times, and riders see it in the price before they
          book. On a shared ride it&apos;s charged once, from the last drop-off, and split like the rest of the fare.
        </p>
        <form action={saveLongTrips} className="pricing-form">
          <label>
            Longest trip (km)
            <input name="max_trip_km" defaultValue={maxTripKm} inputMode="numeric" required />
          </label>
          <label>
            Drive back (% of the rate per km)
            <input name="return_pct" defaultValue={returnPct} inputMode="numeric" required />
          </label>
          <p className="muted small full">
            The longest trip counts the road distance riders are charged for. 0% switches the drive-back charge off;
            50% means the rider pays half of the driver&apos;s empty kilometres back, 100% all of them.
          </p>
          <p className="full">
            <button className="primary" type="submit">
              Save out-of-area trips
            </button>
          </p>
        </form>

        <h3>Example: from Atlantis</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>To</th>
                <th>Trip</th>
                <th>Drive back</th>
                <th>Rider pays</th>
              </tr>
            </thead>
            <tbody>
              {LONG_TRIP_EXAMPLES.map((e) => {
                const back = returnCents(e.backKm * 1000, pricing.per_km_cents, returnPct);
                return (
                  <tr key={e.to}>
                    <td>
                      {e.to} · about {e.km} km
                    </td>
                    <td>{e.km > maxTripKm ? 'Too far' : formatRand(fareCents(e.km * 1000, pricing))}</td>
                    <td>{e.km > maxTripKm ? '' : back ? `${formatRand(back)} for ${e.backKm} km` : 'Off'}</td>
                    <td>{e.km > maxTripKm ? '' : formatRand(fareCents(e.km * 1000, pricing) + back)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Shared rides</h2>
        <p className="muted">
          Riders picked up at the same place ride together and each is dropped at their own stop. A rider can share with
          strangers going their way (they see first names before booking), or start a ride friends join with a 4-digit
          code. The driver is paid for the whole route plus each extra stop; that total is split in proportion to what
          each rider would pay alone, so everyone saves the same share. Someone can only join if nobody already in the
          ride pays more, and everyone pays at most the cap below. Night and busy-time rates apply as usual.
        </p>
        <form action={saveSharing} className="pricing-form">
          <label className="full check">
            <input type="checkbox" name="share_enabled" defaultChecked={sharing.share_enabled} /> Riders can share rides
          </label>
          <label>
            Each extra stop (R)
            <input
              name="share_stop_cents"
              defaultValue={randsText(sharing.share_stop_cents)}
              inputMode="decimal"
              required
            />
          </label>
          <label>
            Smallest share (R)
            <input name="share_min_cents" defaultValue={randsText(sharing.share_min_cents)} inputMode="decimal" required />
          </label>
          <label>
            Most a share can be (% of riding alone)
            <input name="share_cap_pct" defaultValue={sharing.share_cap_pct} inputMode="numeric" required />
          </label>
          <label>
            Most people in one ride
            <input name="share_max_seats" defaultValue={sharing.share_max_seats} inputMode="numeric" required />
          </label>
          <label>
            Wait for strangers to join (minutes)
            <input
              name="share_wait_minutes"
              defaultValue={Math.round((sharing.share_wait_seconds / 60) * 10) / 10}
              inputMode="decimal"
              required
            />
          </label>
          <p className="muted small full">
            A rider sharing with strangers waits this long for others before a driver is asked; if nobody joins, they
            ride alone at the solo price. Friends with a code get up to 10 minutes, or until the rider who started it
            taps &ldquo;Find a driver now&rdquo;. Strangers count as the same pickup within 250 m.
          </p>
          <p className="full">
            <button className="primary" type="submit">
              Save shared rides
            </button>
          </p>
        </form>

        <h3>Example: four riders from one gym</h3>
        <p className="muted small">
          Going {SHARE_EXAMPLE_KM.join(', ')} km the same way, at the default pricing. The shared route is{' '}
          {sharePlanExample.routeM / 1000} km and the driver collects {formatRand(sharePlanExample.totalCents)} for it
          {shareWithinCap(sharePlanExample, shareRiders, sharing.share_cap_pct)
            ? '.'
            : `; with these settings someone would pay more than ${sharing.share_cap_pct}% of riding alone, so they wouldn't be matched.`}
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Rider</th>
                <th>Alone</th>
                <th>Shared</th>
                <th>Saves</th>
              </tr>
            </thead>
            <tbody>
              {shareRiders.map((r, i) => (
                <tr key={i}>
                  <td>
                    Drop-off {sharePlanExample.order.indexOf(i) + 1} · {SHARE_EXAMPLE_KM[i]} km
                  </td>
                  <td>{formatRand(r.soloCents)}</td>
                  <td>{formatRand(sharePlanExample.shares[i]!)}</td>
                  <td>{Math.round((1 - sharePlanExample.shares[i]! / r.soloCents) * 100)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Filling cars at hotspots</h2>
        <p className="muted">
          A driver parked at a hotspot while it&apos;s on can tap &ldquo;Fill my car&rdquo; and open seats. Riders who
          ask for a ride near the car (inside the hotspot, within 1 km) book at the ride-alone price as usual, then get
          asked: &ldquo;Wait for others and pay at most R&nbsp;X?&rdquo; X is the cap above ({sharing.share_cap_pct}% of
          riding alone), even if nobody else books. As seats fill, everyone&apos;s price follows the shared split and only
          goes down. The car leaves as soon as it&apos;s full, after the wait below, or when the driver taps &ldquo;Leave
          now&rdquo;. A driver filling their car gets no other requests.
        </p>
        <form action={saveFilling} className="pricing-form">
          <label className="full check">
            <input type="checkbox" name="fill_enabled" defaultChecked={raw.fill_enabled as unknown as boolean} /> Drivers
            can fill their cars at hotspots
          </label>
          <label>
            Leave after the first booking (minutes)
            <input name="fill_wait_minutes" defaultValue={Number(raw.fill_wait_minutes)} inputMode="numeric" required />
          </label>
          <label>
            Stop filling if nobody books (minutes)
            <input name="fill_empty_minutes" defaultValue={Number(raw.fill_empty_minutes)} inputMode="numeric" required />
          </label>
          <label>
            Extra for riding alone next to a filling car (%)
            <input name="fill_alone_pct" defaultValue={Number(raw.fill_alone_pct)} inputMode="numeric" required />
          </label>
          <p className="muted small full">
            The extra is added to the ride-alone price only while a car with free seats is filling at the rider&apos;s
            pickup. 0 means riding alone costs what it always does, and waiting is the cheaper choice.
          </p>
          <p className="full">
            <button className="primary" type="submit">
              Save filling cars
            </button>
          </p>
        </form>
      </section>

      <section className="card">
        <h2>Zone rates</h2>
        {zones.length === 0 ? (
          <p className="muted">Add a zone below first.</p>
        ) : (
          <form action={saveZonePricing}>
            <p className="muted">
              Leave a box blank to use the pricing above. Rates go by the zone the trip starts in.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Zone</th>
                    <th>Base fare (R)</th>
                    <th>Per km (R)</th>
                    <th>Minimum (R)</th>
                    <th>5 km trip</th>
                  </tr>
                </thead>
                <tbody>
                  {zones.map((z) => {
                    const fields = [
                      ['base_fare_cents', 'Base fare', pricing.base_fare_cents],
                      ['per_km_cents', 'Per km', pricing.per_km_cents],
                      ['min_fare_cents', 'Minimum', pricing.min_fare_cents],
                    ] as const;
                    const own = {
                      ...pricing,
                      base_fare_cents: z.base_fare_cents ?? pricing.base_fare_cents,
                      per_km_cents: z.per_km_cents ?? pricing.per_km_cents,
                      min_fare_cents: z.min_fare_cents ?? pricing.min_fare_cents,
                    };
                    return (
                      <tr key={z.id}>
                        <td>
                          {z.name}
                          {!z.active && <div className="muted small">Paused</div>}
                          <input type="hidden" name="zone" value={z.id} />
                          <input type="hidden" name={`name:${z.id}`} value={z.name} />
                        </td>
                        {fields.map(([f, label, fallback]) => (
                          <td key={f}>
                            <input type="hidden" name={`before:${f}:${z.id}`} value={randsText(z[f])} />
                            <input
                              name={`${f}:${z.id}`}
                              defaultValue={randsText(z[f])}
                              placeholder={randsText(fallback)}
                              inputMode="decimal"
                              aria-label={`${label} in ${z.name}`}
                              style={{ width: 90 }}
                            />
                          </td>
                        ))}
                        <td>{formatRand(fareCents(5000, own))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p>
              <button className="primary" type="submit">
                Save zone rates
              </button>
            </p>
          </form>
        )}
      </section>

      <section className="card">
        <h2>Zones</h2>
        <p className="muted">
          Where we pick up. Pickups must be inside an active zone; drop-offs can be anywhere up to the longest trip.
        </p>
        <SectionBoundary label="The zone editor">
          <ZoneEditor zones={zones} />
        </SectionBoundary>
      </section>
    </>
  );
}
