'use client';

import type { LatLng } from '@drivers/shared';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import type { TrackCopy } from './copy';

const STYLE = 'https://tiles.openfreemap.org/styles/liberty';

/** Loaded only when the rider asks for it. */
export default function TripMap({ pickup, dropoff, car, t }: { pickup: LatLng; dropoff: LatLng | null; car: LatLng | null; t: TrackCopy }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const carMarker = useRef<Marker | null>(null);
  const lib = useRef<typeof import('maplibre-gl') | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const maplibre = await import('maplibre-gl');
      if (cancelled || !box.current) return;
      lib.current = maplibre;
      const m = new maplibre.Map({
        container: box.current,
        style: STYLE,
        center: [pickup.lng, pickup.lat],
        zoom: 14,
        attributionControl: { compact: true },
      });
      const pin = (cls: string, label: string) => {
        const el = document.createElement('div');
        el.className = `track-pin ${cls}`;
        el.setAttribute('aria-label', label);
        el.title = label;
        return el;
      };
      new maplibre.Marker({ element: pin('pickup', t.you) }).setLngLat([pickup.lng, pickup.lat]).addTo(m);
      if (dropoff) new maplibre.Marker({ element: pin('dropoff', t.dropoff) }).setLngLat([dropoff.lng, dropoff.lat]).addTo(m);
      carMarker.current = new maplibre.Marker({ element: pin('car', t.car) });
      map.current = m;
      setReady(true);
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
    // The pickup and drop-off don't move during a trip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    const maplibre = lib.current;
    if (!ready || !m || !maplibre) return;
    if (car) {
      carMarker.current?.setLngLat([car.lng, car.lat]).addTo(m);
      const bounds = new maplibre.LngLatBounds([pickup.lng, pickup.lat], [pickup.lng, pickup.lat]).extend([car.lng, car.lat]);
      m.fitBounds(bounds, { padding: 48, maxZoom: 16, duration: 0 });
    } else {
      carMarker.current?.remove();
    }
  }, [ready, car, pickup]);

  return <div ref={box} className="track-map" />;
}
