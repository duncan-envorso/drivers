'use client';

import { etaMinutes, formatRand, isActiveTrip, type Lang } from '@drivers/shared';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import type { TrackView } from '@/lib/track-view';
import { TRACK_COPY, type TrackCopy } from './copy';

const POLL_MS = 10_000;
// The map and its styles download only when the rider asks for the map.
const TripMap = dynamic(() => import('./trip-map'), { ssr: false });

function payLine(v: TrackView, t: TrackCopy): string {
  if (v.paid_by) return t.paid(v.paid_by === 'card' ? t.cardLower : t.cashLower);
  if (v.needs_card) return t.payCard;
  return v.driver?.accepts_card ? t.payEither : t.payCash;
}

export function Tracker({ token, lang, initial }: { token: string; lang: Lang; initial: TrackView }) {
  const t = TRACK_COPY[lang];
  const [view, setView] = useState<TrackView>(initial);
  const [gone, setGone] = useState(false);
  const [offline, setOffline] = useState(false);
  const [checkedAt, setCheckedAt] = useState(() => new Date());
  const [showMap, setShowMap] = useState(false);
  const active = isActiveTrip(view.status);

  useEffect(() => {
    if (!active || gone) return;
    let stopped = false;
    let last = '';
    const check = async () => {
      // Nothing to do while the phone is off, the tab is hidden or there's no signal.
      if (document.visibilityState === 'hidden') return;
      if (!navigator.onLine) return setOffline(true);
      try {
        const res = await fetch(`/api/track/${token}`, { cache: 'no-store' });
        if (stopped) return;
        if (res.status === 404) return setGone(true);
        if (!res.ok) throw new Error(String(res.status));
        // Redraw only when something changed: cheap phones notice.
        const text = await res.text();
        if (text !== last) {
          last = text;
          setView(JSON.parse(text) as TrackView);
        }
        setOffline(false);
        setCheckedAt(new Date());
      } catch {
        if (!stopped) setOffline(true);
      }
    };
    const timer = setInterval(check, POLL_MS);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, [token, active, gone]);

  if (gone) {
    return (
      <section className="track-card">
        <h1>{t.goneTitle}</h1>
        <p className="muted">{t.goneBody}</p>
      </section>
    );
  }

  const d = view.driver;
  const v = d?.vehicle;
  const car = v ? [v.colour, v.make, v.model].filter(Boolean).join(' ') : null;
  const eta =
    view.status === 'accepted' && view.driver_location && view.pickup
      ? etaMinutes(view.driver_location, view.pickup)
      : null;

  return (
    <>
      <section className={`track-status ${view.status}`} aria-live="polite">
        <h1>{t.status[view.status]}</h1>
        {view.status === 'searching' && <p>{t.searchingBody}</p>}
        {eta !== null && <p className="track-eta">{t.eta(eta)}</p>}
        {!active && <p>{view.status === 'completed' ? t.ended : null}</p>}
      </section>

      {d && active && (
        <section className="track-card track-driver">
          <div>
            <div className="track-name">{d.first_name}</div>
            {car && <div className="muted">{car}</div>}
          </div>
          {v?.registration && <div className="track-plate">{v.registration}</div>}
          {(view.status === 'accepted' || view.status === 'arrived') && <p className="track-note">{t.checkPlate}</p>}
        </section>
      )}

      {active && (
        <section className="track-card">
          <dl className="track-route">
            <dt>{t.from}</dt>
            <dd>{view.pickup_note || view.from_zone}</dd>
            <dt>{t.to}</dt>
            <dd>{view.dropoff_note || view.to_zone}</dd>
          </dl>
        </section>
      )}

      <section className="track-card track-fare">
        <div className="track-amount">{formatRand(view.fare_cents)}</div>
        <div className="muted">
          {t.fare}
          {view.passengers && view.passengers > 1 ? ` · ${t.people(view.passengers)}` : ''}
        </div>
        <div>{payLine(view, t)}</div>
      </section>

      {active && view.pickup && (
        <section className="track-map-section">
          <button type="button" className="track-button" onClick={() => setShowMap((s) => !s)}>
            {showMap ? t.hideMap : t.showMap}
          </button>
          {!showMap && <p className="muted small">{t.mapNote}</p>}
          {showMap && (
            <TripMap pickup={view.pickup} dropoff={view.dropoff ?? null} car={view.driver_location ?? null} t={t} />
          )}
        </section>
      )}

      {active && (
        <section className="track-help">
          <a className="track-button danger" href="tel:10111">
            {t.police}
          </a>
          <a className="track-button" href="tel:112">
            {t.emergency}
          </a>
        </section>
      )}

      {active && (
        <p className="muted small track-foot">
          {offline
            ? t.weak
            : t.updated(
                checkedAt.toLocaleTimeString(lang === 'af' ? 'af-ZA' : 'en-ZA', {
                  timeZone: 'Africa/Johannesburg',
                  hour: '2-digit',
                  minute: '2-digit',
                }),
              )}
        </p>
      )}
    </>
  );
}
