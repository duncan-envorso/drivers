import type { Metadata, Viewport } from 'next';
import { Mark } from '@/components/brand';
import { trackView } from '@/lib/track-view';
import { TRACK_COPY } from './copy';
import { Tracker } from './tracker';
import '../track.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: { absolute: 'Your Hamba ride' },
  description: 'Follow your Hamba ride',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const viewport: Viewport = { themeColor: '#FFC72C', width: 'device-width', initialScale: 1 };

/**
 * The live tracking page a WhatsApp rider gets a link to (and can share).
 * Text first, map only when asked for: it's built for cheap phones on
 * prepaid data. The link is signed and stops working an hour after the ride.
 */
export default async function TrackPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ l?: string }>;
}) {
  const { token } = await params;
  const lang = (await searchParams).l === 'af' ? 'af' : 'en';
  const t = TRACK_COPY[lang];
  const view = await trackView(token).catch((err) => {
    console.error('tracking page failed', err);
    return null;
  });

  return (
    <main className="track" lang={lang}>
      <header className="track-head">
        <Mark size={30} bg="#121212" fg="#FFC72C" />
        <span className="wordmark">hamba</span>
      </header>
      {view ? (
        <Tracker token={token} lang={lang} initial={view} />
      ) : (
        <section className="track-card">
          <h1>{t.goneTitle}</h1>
          <p className="muted">{t.goneBody}</p>
        </section>
      )}
    </main>
  );
}
