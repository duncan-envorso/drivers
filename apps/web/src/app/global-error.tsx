'use client';

// Last resort when even the layout fails: a plain page with a way out.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', padding: 24 }}>
        <h1>Something went wrong</h1>
        <p>Reload the page to try again. If it keeps happening, the reference below helps find the cause.</p>
        {error.digest && <p>Reference: {error.digest}</p>}
        <button type="button" onClick={() => window.location.reload()}>
          Reload the page
        </button>{' '}
        <button type="button" onClick={reset}>
          Try again
        </button>
      </body>
    </html>
  );
}
