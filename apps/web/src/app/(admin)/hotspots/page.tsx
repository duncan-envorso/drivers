import { fareCents, formatRand, hotspotOffCents, type Hotspot, type Pricing } from '@drivers/shared';
import { createClient } from '@/lib/supabase/server';
import type { AdminZone } from '@/lib/trips';
import { HotspotEditor } from './hotspot-editor';

export default async function HotspotsPage() {
  const supabase = await createClient();
  const [hotspotsRes, zonesRes, pricingRes] = await Promise.all([
    supabase.rpc('admin_hotspots'),
    supabase.rpc('admin_zones'),
    supabase.rpc('admin_fare_settings'),
  ]);
  if (hotspotsRes.error) return <div className="error">Couldn&apos;t load hotspots: {hotspotsRes.error.message}</div>;
  if (zonesRes.error) return <div className="error">Couldn&apos;t load zones: {zonesRes.error.message}</div>;
  if (pricingRes.error) return <div className="error">Couldn&apos;t load pricing: {pricingRes.error.message}</div>;

  const hotspots = (hotspotsRes.data ?? []) as Hotspot[];
  const zones = (zonesRes.data ?? []) as AdminZone[];
  const raw = pricingRes.data as Record<string, number | string>;
  const pricing = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Number(v)])) as unknown as Pricing;
  // A 3 km trip at R8 off, to show what a discount does.
  const example = fareCents(3000, pricing);
  const off = hotspotOffCents(pricing.base_fare_cents, null, 800);
  const exampleOff = fareCents(3000, { ...pricing, base_fare_cents: pricing.base_fare_cents - off });

  return (
    <>
      <h1>Hotspots</h1>
      <p className="muted">
        Places and times where drivers already wait, like Shoprite around 1pm on a Saturday. A pickup inside a hotspot
        during one of its times costs less, and the rider sees &ldquo;Hotspot price&rdquo; and what they save in the app
        and on WhatsApp. The discount comes off the base fare only, because the driver is already close by; the rate per
        km and the minimum fare stay as they are, so the driver never earns less than the minimum. Where hotspots
        overlap, the bigger discount wins. Times are Cape Town time.
      </p>
      <p className="muted small">
        For example, with the default base fare of {formatRand(pricing.base_fare_cents)}, R8 off makes a 3 km trip{' '}
        {formatRand(exampleOff)} instead of {formatRand(example)}.
      </p>
      <section className="card">
        <HotspotEditor hotspots={hotspots} zones={zones} />
      </section>
    </>
  );
}
