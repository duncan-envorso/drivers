'use client';

import { useEffect } from 'react';

// Shown instead of a blank "Application error" when a dashboard page breaks.
export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const staleVersion = /server action|failed to fetch|chunk/i.test(error.message);
  return (
    <div className="card" role="alert">
      <h1>Something went wrong</h1>
      <p className="muted">
        {staleVersion
          ? 'A new version of the dashboard went live while this page was open. Reload to pick it up.'
          : 'This page hit a problem. Your other pages are fine.'}
      </p>
      {error.digest && <p className="muted small">Reference: {error.digest}</p>}
      <p style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="primary" onClick={() => window.location.reload()}>
          Reload the page
        </button>
        <button type="button" onClick={reset}>
          Try again
        </button>
      </p>
    </div>
  );
}
