import Link from 'next/link';
import { createClient } from '@/lib/supabase/server';
import { COMPLIANCE_LABEL, DRIVER_SELECT, formatDate, statesByType, vehicleOf, type DriverRow } from '@/lib/drivers';

const VIEWS = {
  review: 'Needs review',
  expiring: 'Expiring soon',
  blocked: 'Blocked',
  approved: 'Approved',
  all: 'All drivers',
} as const;
type View = keyof typeof VIEWS;

export default async function DriversPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view: rawView } = await searchParams;
  const view: View = rawView && rawView in VIEWS ? (rawView as View) : 'review';

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('drivers')
    .select(DRIVER_SELECT)
    .order('created_at', { ascending: false })
    .returns<DriverRow[]>();

  if (error) return <div className="error">Couldn&apos;t load drivers: {error.message}</div>;

  const rows = (data ?? []).map((d) => {
    const states = statesByType(d.driver_documents);
    return {
      driver: d,
      vehicle: vehicleOf(d),
      pending: d.driver_documents.filter((doc) => doc.status === 'pending').length,
      expiring: states.filter((s) => s.state.kind === 'expiring').length,
      uploaded: states.filter((s) => s.state.kind !== 'missing').length,
      oldestPending: d.driver_documents
        .filter((doc) => doc.status === 'pending')
        .map((doc) => doc.created_at)
        .sort()[0],
    };
  });

  const matches = (v: View, r: (typeof rows)[number]) => {
    switch (v) {
      case 'review':
        return r.pending > 0;
      case 'expiring':
        return r.expiring > 0;
      case 'blocked':
        return r.driver.compliance_status === 'incomplete' || r.driver.compliance_status === 'expired';
      case 'approved':
        return r.driver.compliance_status === 'approved';
      default:
        return true;
    }
  };
  const filtered = rows.filter((r) => matches(view, r));
  // Oldest waiting first, so nobody sits in the queue for long.
  if (view === 'review') filtered.sort((a, b) => (a.oldestPending ?? '').localeCompare(b.oldestPending ?? ''));
  const count = (v: View) => rows.filter((r) => matches(v, r)).length;

  return (
    <>
      <h1>Drivers</h1>
      <p className="muted">Drivers can go online only when every document is approved and in date.</p>

      <nav className="tabs" aria-label="Filter drivers">
        {(Object.keys(VIEWS) as View[]).map((v) => (
          <Link key={v} className="tab" href={`/drivers?view=${v}`} aria-current={v === view ? 'page' : undefined}>
            {VIEWS[v]} ({count(v)})
          </Link>
        ))}
      </nav>

      <div className="card table-wrap">
        {filtered.length === 0 ? (
          <p className="muted">
            {view === 'review' ? 'Nothing waiting for review.' : 'No drivers here.'}
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Driver</th>
                <th>Vehicle</th>
                <th>Status</th>
                <th>Documents</th>
                <th>{view === 'review' ? 'Waiting since' : 'Joined'}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(({ driver, vehicle, pending, expiring, uploaded, oldestPending }) => (
                <tr key={driver.user_id}>
                  <td>
                    <Link href={`/drivers/${driver.user_id}`}>
                      {driver.profiles?.full_name || 'Name not given'}
                    </Link>
                    <div className="muted small">{driver.profiles?.phone}</div>
                  </td>
                  <td>
                    {vehicle ? (
                      <>
                        {vehicle.registration}
                        <div className="muted small">
                          {vehicle.make} {vehicle.model}
                        </div>
                      </>
                    ) : (
                      <span className="muted">Not added</span>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${driver.compliance_status}`}>
                      {COMPLIANCE_LABEL[driver.compliance_status]}
                    </span>{' '}
                    {driver.is_online && <span className="badge online">Online</span>}
                  </td>
                  <td className="small">
                    {uploaded} of 8 uploaded
                    {pending > 0 && <div>{pending} to review</div>}
                    {expiring > 0 && <div>{expiring} expiring soon</div>}
                  </td>
                  <td className="small">{formatDate((view === 'review' ? oldestPending : driver.created_at) ?? null)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
