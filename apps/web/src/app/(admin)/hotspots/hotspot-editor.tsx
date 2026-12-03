'use client';

import {
  circleRing,
  HOTSPOT_DAYS,
  HOTSPOT_MAX_RADIUS_M,
  HOTSPOT_MIN_RADIUS_M,
  hotspotDiscountText,
  hotspotOpenAt,
  hotspotWindowsText,
  type Hotspot,
  type ZoneShape,
} from '@drivers/shared';
import type { Feature, FeatureCollection } from 'geojson';
import type { GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import type { AdminZone } from '@/lib/trips';
import { deleteHotspot, saveHotspot, type HotspotResult } from './actions';

/**
 * Put a hotspot on the map: click where it is, set how far around it counts,
 * the discount and the times. Free OpenFreeMap tiles, like the zone editor.
 */

const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const CAPE_TOWN: [number, number] = [18.6, -33.95];

interface WindowRow {
  day: number;
  start: string;
  end: string;
}

const NEW_WINDOW: WindowRow = { day: 6, start: '12:00', end: '14:00' };

function circleFeature(lat: number, lng: number, radiusM: number, props: Record<string, unknown>): Feature {
  return { type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [circleRing(lat, lng, radiusM)] } };
}

function zoneFeatures(zones: AdminZone[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: zones
      .filter((z) => z.active && z.geojson)
      .map((z): Feature => ({ type: 'Feature', properties: { name: z.name }, geometry: z.geojson as ZoneShape })),
  };
}

function hotspotFeatures(hotspots: Hotspot[], skip: string | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: hotspots
      .filter((h) => h.id !== skip)
      .map((h) => circleFeature(h.lat, h.lng, h.radius_m, { name: h.name, active: h.active })),
  };
}

function boundsOf(zones: AdminZone[], hotspots: Hotspot[]): [[number, number], [number, number]] | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x: number, y: number) => {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };
  for (const z of zones)
    if (z.active && z.geojson)
      for (const poly of (z.geojson as ZoneShape).coordinates) for (const ring of poly) for (const [x, y] of ring) add(x, y);
  for (const h of hotspots) add(h.lng, h.lat);
  return Number.isFinite(minX) ? [[minX, minY], [maxX, maxY]] : null;
}

export function HotspotEditor({ hotspots, zones }: { hotspots: Hotspot[]; zones: AdminZone[] }) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [center, setCenter] = useState<{ lat: number; lng: number } | null>(null);
  const [radius, setRadius] = useState(300);
  const [kind, setKind] = useState<'pct' | 'rand'>('rand');
  const [amount, setAmount] = useState('8');
  const [active, setActive] = useState(true);
  const [windows, setWindows] = useState<WindowRow[]>([NEW_WINDOW]);
  const [result, setResult] = useState<HotspotResult | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const lib = useRef<typeof import('maplibre-gl') | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const selected = hotspots.find((h) => h.id === selectedId) ?? null;

  // ---------------------------------------------------------------- map setup
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const maplibre = await import('maplibre-gl');
        if (cancelled || !container.current) return;
        lib.current = maplibre;
        const m = new maplibre.Map({ container: container.current, style: STYLE, center: CAPE_TOWN, zoom: 9 });
        m.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
        m.on('error', (e) => console.warn('Map problem', e.error?.message));
        const slow = setTimeout(() => {
          if (!cancelled) setMapError('The map couldn’t load. Check your connection and reload the page.');
        }, 20_000);
        m.on('load', () => {
          clearTimeout(slow);
          if (cancelled) return;
          const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
          m.addSource('zones', { type: 'geojson', data: empty });
          m.addLayer({ id: 'zones-line', type: 'line', source: 'zones', paint: { 'line-color': '#0B3C5D', 'line-width': 1.5, 'line-dasharray': [2, 2] } });
          m.addSource('hotspots', { type: 'geojson', data: empty });
          m.addLayer({
            id: 'hotspots-fill', type: 'fill', source: 'hotspots',
            paint: { 'fill-color': ['case', ['get', 'active'], '#FFC72C', '#999999'], 'fill-opacity': 0.35 },
          });
          m.addLayer({ id: 'hotspots-line', type: 'line', source: 'hotspots', paint: { 'line-color': '#121212', 'line-width': 1.5 } });
          if (m.getStyle().glyphs) {
            m.addLayer({
              id: 'hotspots-label', type: 'symbol', source: 'hotspots',
              layout: { 'text-field': ['get', 'name'], 'text-size': 13, 'text-font': ['Noto Sans Regular'] },
              paint: { 'text-color': '#121212', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
            });
          }
          m.addSource('draft', { type: 'geojson', data: empty });
          m.addLayer({ id: 'draft-fill', type: 'fill', source: 'draft', paint: { 'fill-color': '#FFC72C', 'fill-opacity': 0.55 } });
          m.addLayer({ id: 'draft-line', type: 'line', source: 'draft', paint: { 'line-color': '#121212', 'line-width': 3 } });
          setMapReady(true);
        });
        map.current = m;
      } catch (e) {
        console.error(e);
        setMapError('The map couldn’t load in this browser.');
      }
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapReady || !map.current) return;
    (map.current.getSource('zones') as GeoJSONSource | undefined)?.setData(zoneFeatures(zones));
    (map.current.getSource('hotspots') as GeoJSONSource | undefined)?.setData(hotspotFeatures(hotspots, selectedId));
  }, [mapReady, zones, hotspots, selectedId]);

  const framed = useRef(false);
  useEffect(() => {
    if (!mapReady || !map.current || framed.current) return;
    framed.current = true;
    const b = boundsOf(zones, hotspots);
    if (b) map.current.fitBounds(b, { padding: 40, maxZoom: 15, duration: 0 });
  }, [mapReady, zones, hotspots]);

  // The hotspot being edited: its circle and a draggable pin in the middle.
  useEffect(() => {
    const m = map.current;
    const maplibre = lib.current;
    if (!mapReady || !m || !maplibre) return;
    (m.getSource('draft') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: center ? [circleFeature(center.lat, center.lng, radius, {})] : [],
    });
    if (!center) {
      marker.current?.remove();
      marker.current = null;
      return;
    }
    if (!marker.current) {
      const el = document.createElement('div');
      el.className = 'zone-corner';
      el.title = 'Drag to move the hotspot';
      const mk = new maplibre.Marker({ element: el, draggable: true });
      mk.on('dragend', () => {
        const ll = mk.getLngLat();
        setCenter({ lat: ll.lat, lng: ll.lng });
      });
      marker.current = mk;
    }
    marker.current.setLngLat([center.lng, center.lat]).addTo(m);
  }, [mapReady, center, radius]);

  // Clicking the map puts the hotspot there.
  useEffect(() => {
    const m = map.current;
    if (!mapReady || !m) return;
    const onClick = (e: { lngLat: { lng: number; lat: number } }) => {
      setResult(null);
      setCenter({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    };
    m.on('click', onClick);
    m.getCanvas().style.cursor = 'crosshair';
    return () => {
      m.off('click', onClick);
    };
  }, [mapReady]);

  // ---------------------------------------------------------------- actions
  const startNew = useCallback(() => {
    setSelectedId(null);
    setName('');
    setCenter(null);
    setRadius(300);
    setKind('rand');
    setAmount('8');
    setActive(true);
    setWindows([NEW_WINDOW]);
    setResult(null);
  }, []);

  function edit(h: Hotspot) {
    setSelectedId(h.id);
    setName(h.name);
    setCenter({ lat: h.lat, lng: h.lng });
    setRadius(h.radius_m);
    if (h.discount_pct !== null) {
      setKind('pct');
      setAmount(String(h.discount_pct));
    } else {
      setKind('rand');
      const r = (h.discount_cents ?? 0) / 100;
      setAmount(Number.isInteger(r) ? String(r) : r.toFixed(2));
    }
    setActive(h.active);
    setWindows(h.windows.length ? h.windows.map((w) => ({ ...w })) : [NEW_WINDOW]);
    setResult(null);
    map.current?.flyTo({ center: [h.lng, h.lat], zoom: Math.max(map.current.getZoom(), 15) });
  }

  function setWindow(i: number, change: Partial<WindowRow>) {
    setWindows((cur) => cur.map((w, j) => (j === i ? { ...w, ...change } : w)));
  }

  function addWindow() {
    setWindows((cur) => {
      const last = cur[cur.length - 1] ?? NEW_WINDOW;
      return [...cur, { ...last, day: (last.day % 7) + 1 }];
    });
  }

  /** The first time, on every day of the week. */
  function everyDay() {
    const first = windows[0] ?? NEW_WINDOW;
    setWindows(HOTSPOT_DAYS.map((d) => ({ day: d.day, start: first.start, end: first.end })));
  }

  function save() {
    startTransition(async () => {
      try {
        const r = await saveHotspot({
          id: selectedId,
          name,
          lat: center?.lat ?? null,
          lng: center?.lng ?? null,
          radius_m: radius,
          kind,
          amount: Number(amount.replace(/^R\s*/i, '').replace(',', '.')),
          active,
          windows,
        });
        setResult(r);
        if (r.ok) {
          if (!selectedId && r.id) setSelectedId(r.id);
          router.refresh();
        }
      } catch (e) {
        console.error(e);
        setResult({ ok: false, message: 'Couldn’t reach the server. Reload the page and try again.' });
      }
    });
  }

  function remove() {
    if (!selected || !window.confirm(`Delete the ${selected.name} hotspot?`)) return;
    startTransition(async () => {
      try {
        const r = await deleteHotspot(selected.id);
        if (r.ok) {
          startNew();
          router.refresh();
        }
        setResult(r);
      } catch (e) {
        console.error(e);
        setResult({ ok: false, message: 'Couldn’t reach the server. Reload the page and try again.' });
      }
    });
  }

  const now = new Date();

  return (
    <div className="zone-editor">
      <div className="zone-list">
        <button type="button" className={selectedId === null ? 'primary' : ''} onClick={startNew}>
          + New hotspot
        </button>
        {hotspots.map((h) => (
          <button
            key={h.id}
            type="button"
            className={h.id === selectedId ? 'primary' : ''}
            onClick={() => edit(h)}
            title={`${hotspotDiscountText(h)} · ${hotspotWindowsText(h.windows)}`}
          >
            {h.name}
            {!h.active ? ' (paused)' : hotspotOpenAt(h.windows, now) ? ' · on now' : ''}
          </button>
        ))}
      </div>

      {mapError ? (
        <div className="error">{mapError}</div>
      ) : (
        <>
          <div ref={container} className="zone-map" aria-label="Map for placing the hotspot" />
          <span className="muted small">
            {center
              ? 'Drag the pin to move the hotspot, or click somewhere else on the map. Dashed lines are your zones.'
              : 'Click the map where drivers wait, e.g. the Shoprite parking. Dashed lines are your zones.'}
          </span>
        </>
      )}

      <div className="zone-form">
        <div className="field">
          <label htmlFor="hotspot-name">Name riders see</label>
          <input id="hotspot-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60}
            placeholder="e.g. Shoprite Atlantis" />
        </div>
        <div className="field">
          <label htmlFor="hotspot-radius">How far around it counts (m)</label>
          <input id="hotspot-radius" type="number" min={HOTSPOT_MIN_RADIUS_M} max={HOTSPOT_MAX_RADIUS_M} step={25}
            value={radius} onChange={(e) => setRadius(Number(e.target.value) || HOTSPOT_MIN_RADIUS_M)} />
        </div>
        <div className="field">
          <label htmlFor="hotspot-amount">Off the base fare</label>
          <span style={{ display: 'flex', gap: 8 }}>
            <select aria-label="Kind of discount" value={kind} onChange={(e) => setKind(e.target.value as 'pct' | 'rand')}>
              <option value="rand">Rand (R)</option>
              <option value="pct">Percent (%)</option>
            </select>
            <input id="hotspot-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
              style={{ width: 90 }} />
          </span>
        </div>
        <label>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> On
        </label>
      </div>

      <fieldset className="hotspot-times">
        <legend>When it&apos;s on (Cape Town time)</legend>
        {windows.map((w, i) => (
          <div className="hotspot-time" key={i}>
            <select aria-label="Day" value={w.day} onChange={(e) => setWindow(i, { day: Number(e.target.value) })}>
              {HOTSPOT_DAYS.map((d) => (
                <option key={d.day} value={d.day}>
                  {d.long}
                </option>
              ))}
            </select>
            <input aria-label="From" value={w.start} onChange={(e) => setWindow(i, { start: e.target.value })}
              placeholder="12:00" inputMode="numeric" style={{ width: 90 }} />
            <span>to</span>
            <input aria-label="Until" value={w.end} onChange={(e) => setWindow(i, { end: e.target.value })}
              placeholder="14:00" inputMode="numeric" style={{ width: 90 }} />
            <button type="button" onClick={() => setWindows((cur) => cur.filter((_, j) => j !== i))}
              disabled={windows.length === 1} aria-label="Remove this time">
              Remove
            </button>
          </div>
        ))}
        <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" onClick={addWindow}>+ Add a time</button>
          <button type="button" onClick={everyDay}>Same time every day</button>
        </span>
        <span className="muted small">
          Use 24:00 for midnight at the end of a day. For a time past midnight, add two: until 24:00, and from 00:00 the
          next day.
        </span>
      </fieldset>

      <span style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="primary" onClick={save} disabled={pending}>
          {pending ? 'Saving…' : selectedId ? 'Save hotspot' : 'Add hotspot'}
        </button>
        {selected && (
          <button type="button" className="danger" onClick={remove} disabled={pending}>
            Delete
          </button>
        )}
      </span>

      {result && (
        <p className={result.ok ? 'badge approved' : 'error'} role={result.ok ? 'status' : 'alert'}>
          {result.message}
        </p>
      )}
    </div>
  );
}
