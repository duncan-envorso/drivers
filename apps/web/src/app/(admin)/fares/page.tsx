import { fareCents, formatRand, hoursText, type Pricing } from '@drivers/shared';
import { createClient } from '@/lib/supabase/server';
import { SectionBoundary } from '@/components/section-boundary';
import type { AdminZone } from '@/lib/trips';
import { savePricing, saveZonePricing } from './actions';
import { ZoneEditor } from './zone-editor';

const randsText = (cents: number | null | undefined) =>
  cents === undefined || cents === null
    ? ''
    : Number.isInteger(cents / 100)
      ? String(cents / 100)
      : (cents / 100).toFixed(2);

const EXAMPLE_KM = [2, 5, 10, 40];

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
  const nightOn = pricing.night_multiplier > 1;
  const peakOn = pricing.peak_multiplier > 1;
  const percent = (m: number) => `${Math.round((m - 1) * 100)}%`;

  return (
    <>
      <h1>Fares</h1>
      <p className="muted">
        A trip costs a base fare plus a rate for each kilometre on the road, never less than the minimum. Each extra
        passenger adds a fixed amount, and night and busy times can cost more. Riders see the price before they book, it
        stays fixed for the trip, and they pay the driver directly. Trips can only start and end inside an active zone;
        the zone the trip starts in can have its own rates.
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
        <p className="muted">Where we operate. Pickup and drop-off must both be inside an active zone.</p>
        <SectionBoundary label="The zone editor">
          <ZoneEditor zones={zones} />
        </SectionBoundary>
      </section>
    </>
  );
}
