import { createClient } from '@/lib/supabase/server';
import { geojsonIoLink, type AdminZone } from '@/lib/trips';
import { saveFares, saveZone } from './actions';

const randsText = (cents: number | undefined) =>
  cents === undefined ? '' : Number.isInteger(cents / 100) ? String(cents / 100) : (cents / 100).toFixed(2);

export default async function FaresPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { error: actionError, saved } = await searchParams;
  const supabase = await createClient();
  const [zonesRes, rulesRes] = await Promise.all([
    supabase.rpc('admin_zones'),
    supabase.from('fare_rules').select('from_zone, to_zone, price_cents'),
  ]);
  if (zonesRes.error) return <div className="error">Couldn&apos;t load zones: {zonesRes.error.message}</div>;
  if (rulesRes.error) return <div className="error">Couldn&apos;t load fares: {rulesRes.error.message}</div>;

  const zones = (zonesRes.data ?? []) as AdminZone[];
  const price = new Map((rulesRes.data ?? []).map((r) => [`${r.from_zone}:${r.to_zone}`, r.price_cents as number]));
  const pairs = zones.flatMap((a, i) => zones.slice(i).map((b) => [a, b] as const));

  return (
    <>
      <h1>Fares</h1>
      <p className="muted">
        Riders see a fixed fare before they book, based on the zone they are picked up in and the zone they go to,
        and pay the driver directly. A trip can only be booked between two active zones that have a fare.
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
        <h2>Fares between zones</h2>
        {zones.length === 0 ? (
          <p className="muted">Add a zone below first.</p>
        ) : (
          <form action={saveFares}>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>From</th>
                    <th>To</th>
                    <th>Fare (rand, both ways)</th>
                  </tr>
                </thead>
                <tbody>
                  {pairs.map(([a, b]) => {
                    const key = `${a.id}:${b.id}`;
                    const current = randsText(price.get(key));
                    return (
                      <tr key={key}>
                        <td>{a.name}</td>
                        <td>{a.id === b.id ? <span className="muted">Within {a.name}</span> : b.name}</td>
                        <td>
                          <input type="hidden" name={`before:${key}`} value={current} />
                          <input
                            name={`fare:${key}`}
                            defaultValue={current}
                            inputMode="decimal"
                            placeholder="No trips"
                            aria-label={`Fare from ${a.name} to ${b.name}`}
                            style={{ width: 120 }}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p>
              <button className="primary" type="submit">
                Save fares
              </button>
            </p>
          </form>
        )}
      </section>

      <section className="card">
        <h2>Zones</h2>
        {zones.length > 0 && (
          <div className="table-wrap" style={{ marginBottom: 16 }}>
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Size</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {zones.map((z) => (
                  <tr key={z.id}>
                    <td>
                      <details>
                        <summary>{z.name}</summary>
                        <ZoneForm zone={z} />
                      </details>
                    </td>
                    <td>{z.area_km2} km²</td>
                    <td>
                      <span className={`badge ${z.active ? 'approved' : 'missing'}`}>
                        {z.active ? 'Active' : 'Paused'}
                      </span>
                    </td>
                    <td>
                      <a href={geojsonIoLink(z.geojson)} target="_blank" rel="noreferrer">
                        View on map
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <h2>Add a zone</h2>
        <p className="muted small">
          Draw the area on{' '}
          <a href="https://geojson.io" target="_blank" rel="noreferrer">
            geojson.io
          </a>{' '}
          with the polygon tool, then copy everything in the JSON panel on the right and paste it here. Where zones
          overlap, the smaller one wins.
        </p>
        <ZoneForm />
      </section>
    </>
  );
}

function ZoneForm({ zone }: { zone?: AdminZone }) {
  return (
    <form action={saveZone} className="grid" style={{ gridTemplateColumns: '1fr', marginTop: 8 }}>
      {zone && <input type="hidden" name="id" value={zone.id} />}
      <div className="field">
        <label htmlFor={`name-${zone?.id ?? 'new'}`}>Name riders see</label>
        <input id={`name-${zone?.id ?? 'new'}`} name="name" defaultValue={zone?.name} required maxLength={60} />
      </div>
      <div className="field">
        <label htmlFor={`geojson-${zone?.id ?? 'new'}`}>Shape (GeoJSON)</label>
        <textarea
          id={`geojson-${zone?.id ?? 'new'}`}
          name="geojson"
          required
          rows={zone ? 4 : 6}
          defaultValue={zone ? JSON.stringify(zone.geojson) : undefined}
          placeholder='{"type": "FeatureCollection", "features": [ ... ] }'
        />
      </div>
      <label>
        <input type="checkbox" name="active" defaultChecked={zone?.active ?? true} /> Riders can book trips here
      </label>
      <div>
        <button className="primary" type="submit">
          {zone ? 'Save zone' : 'Add zone'}
        </button>
      </div>
    </form>
  );
}
