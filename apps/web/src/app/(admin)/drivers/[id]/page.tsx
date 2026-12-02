import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DOCUMENT_INFO, type DriverDocument } from '@drivers/shared';
import { createClient } from '@/lib/supabase/server';
import {
  COMPLIANCE_ADMIN_NOTE,
  COMPLIANCE_LABEL,
  DRIVER_SELECT,
  STATE_LABEL,
  formatDate,
  statesByType,
  vehicleOf,
  type DriverRow,
} from '@/lib/drivers';
import { approveDocument, rejectDocument } from './actions';

const BUCKET = 'driver-documents';

export default async function DriverPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error: actionError } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const supabase = await createClient();
  const { data: driver, error } = await supabase
    .from('drivers')
    .select(DRIVER_SELECT)
    .eq('user_id', id)
    .maybeSingle<DriverRow>();
  if (error) return <div className="error">Couldn&apos;t load driver: {error.message}</div>;
  if (!driver) notFound();

  const vehicle = vehicleOf(driver);
  const types = statesByType(driver.driver_documents);

  // Short-lived links to the private files, only for an admin session.
  const paths = driver.driver_documents.map((d) => d.file_path);
  const { data: signed } = paths.length
    ? await supabase.storage.from(BUCKET).createSignedUrls(paths, 15 * 60)
    : { data: [] };
  const urlFor = new Map((signed ?? []).map((s) => [s.path, s.signedUrl ?? undefined]));

  return (
    <>
      <p className="small">
        <Link href="/drivers">← All drivers</Link>
      </p>
      <h1>{driver.profiles?.full_name || 'Name not given'}</h1>
      <p className="muted">
        {driver.profiles?.phone} · joined {formatDate(driver.created_at)}
      </p>

      {actionError && (
        <div className="error" role="alert">
          {actionError}
        </div>
      )}

      <div className="card grid">
        <div>
          <div className="muted small">Status</div>
          <span className={`badge ${driver.compliance_status}`}>{COMPLIANCE_LABEL[driver.compliance_status]}</span>{' '}
          {driver.is_online && <span className="badge online">Online</span>}
          <div className="small muted">{COMPLIANCE_ADMIN_NOTE[driver.compliance_status]}</div>
        </div>
        <div>
          <div className="muted small">Vehicle</div>
          {vehicle ? (
            <>
              <div>{vehicle.registration}</div>
              <div className="small muted">
                {[vehicle.colour, vehicle.make, vehicle.model].filter(Boolean).join(' ')} · {vehicle.seats} seats
              </div>
            </>
          ) : (
            <span className="muted">Not added yet</span>
          )}
        </div>
        <div>
          <div className="muted small">Takes card</div>
          <div>{driver.accepts_card ? 'Yes' : 'Cash only'}</div>
        </div>
      </div>

      {types.map(({ type, uploads, state }) => {
        const info = DOCUMENT_INFO[type];
        const pending = uploads.filter((u) => u.status === 'pending');
        const history = uploads.filter((u) => u.status !== 'pending');
        return (
          <section key={type} className="card" aria-labelledby={`doc-${type}`}>
            <h2 id={`doc-${type}`}>
              {info.label} <span className={`badge ${state.kind}`}>{STATE_LABEL[state.kind]}</span>
            </h2>
            {state.kind === 'missing' && <p className="muted">Not uploaded yet.</p>}
            {(state.kind === 'approved' || state.kind === 'expiring') && (
              <p className="small muted">
                {state.document.expires_on
                  ? `Valid until ${formatDate(state.document.expires_on)} (${state.daysLeft} days left)`
                  : 'No expiry date'}
              </p>
            )}
            {state.kind === 'rejected' && (
              <p className="small">
                Rejected {formatDate(state.document.reviewed_at)}: “{state.reason}”. Waiting for the driver to upload
                it again.
              </p>
            )}
            {state.kind === 'expired' && (
              <p className="small">
                Expired {formatDate(state.document.expires_on)}. Waiting for the driver to upload the renewal.
              </p>
            )}

            {pending.map((doc) => (
              <PendingDocument
                key={doc.id}
                doc={doc}
                url={urlFor.get(doc.file_path)}
                expiryRequired={info.expiryRequired}
              />
            ))}

            {history.length > 0 && (
              <details>
                <summary className="small">Upload history ({history.length})</summary>
                <ul className="small">
                  {history.map((doc) => (
                    <li key={doc.id}>
                      {formatDate(doc.created_at)}: <span className={`badge ${doc.status}`}>{doc.status}</span>
                      {doc.expires_on && ` · expires ${formatDate(doc.expires_on)}`}
                      {doc.rejection_reason && ` · “${doc.rejection_reason}”`}
                      {urlFor.get(doc.file_path) && (
                        <>
                          {' · '}
                          <a href={urlFor.get(doc.file_path)} target="_blank" rel="noreferrer">
                            View file
                          </a>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        );
      })}
    </>
  );
}

function PendingDocument({
  doc,
  url,
  expiryRequired,
}: {
  doc: DriverDocument;
  url: string | undefined;
  expiryRequired: boolean;
}) {
  const isPdf = doc.file_path.toLowerCase().endsWith('.pdf');
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="doc">
      <div>
        {url ? (
          isPdf ? (
            <a className="preview-pdf" href={url} target="_blank" rel="noreferrer">
              Open PDF
            </a>
          ) : (
            <a href={url} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element -- signed URL to a private bucket */}
              <img className="preview" src={url} alt="Uploaded document" />
            </a>
          )
        ) : (
          <div className="preview-pdf muted">File not found</div>
        )}
      </div>
      <div>
        <p className="small muted">
          Uploaded {formatDate(doc.created_at)}
          {doc.expires_on && ` · driver says it expires ${formatDate(doc.expires_on)}`}
        </p>
        <div className="review-forms">
          <form action={approveDocument}>
            <input type="hidden" name="driverId" value={doc.driver_id} />
            <input type="hidden" name="documentId" value={doc.id} />
            <div className="field">
              <label htmlFor={`exp-${doc.id}`}>Expiry date{expiryRequired ? '' : ' (if any)'}</label>
              <input
                id={`exp-${doc.id}`}
                type="date"
                name="expiresOn"
                min={today}
                defaultValue={doc.expires_on ?? ''}
                required={expiryRequired}
              />
            </div>
            <button className="primary" type="submit">
              Approve
            </button>
          </form>
          <form action={rejectDocument}>
            <input type="hidden" name="driverId" value={doc.driver_id} />
            <input type="hidden" name="documentId" value={doc.id} />
            <div className="field">
              <label htmlFor={`reason-${doc.id}`}>Reason, shown to the driver</label>
              <input id={`reason-${doc.id}`} name="reason" placeholder="e.g. Photo is blurry" required />
            </div>
            <button className="danger" type="submit">
              Reject
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
