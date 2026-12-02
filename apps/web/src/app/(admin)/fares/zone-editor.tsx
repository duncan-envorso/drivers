'use client';

import { normaliseZoneShape, type Position, type ZoneShape } from '@drivers/shared';
import type { Feature, FeatureCollection } from 'geojson';
import type { GeoJSONSource, Map as MapLibreMap, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import type { AdminZone } from '@/lib/trips';
import { deleteZone, saveZone, type ZoneResult } from './actions';

/**
 * Draw a zone by clicking its corners on the map. Free OpenFreeMap tiles, no
 * key. Pasting GeoJSON from geojson.io still works as a fallback.
 */

const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const CAPE_TOWN: [number, number] = [18.6, -33.95];
const ACCENT = '#121212';

type Mode = 'draw' | 'paste';

function zoneFeatures(zones: AdminZone[], skip: string | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: zones
      .filter((z) => z.id !== skip && z.geojson)
      .map((z): Feature => ({
        type: 'Feature',
        properties: { name: z.name, active: z.active },
        geometry: z.geojson as ZoneShape,
      })),
  };
}

function draftFeatures(points: Position[], fixed: ZoneShape | null): FeatureCollection {
  if (fixed) return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: fixed }] };
  const features: Feature[] = [];
  if (points.length >= 3) {
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [[...points, points[0]!]] },
    });
  } else if (points.length === 2) {
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points } });
  }
  return { type: 'FeatureCollection', features };
}

/** Corners of a simple zone, so it can be edited by dragging. Null for zones with holes or several parts. */
function editableCorners(shape: ZoneShape): Position[] | null {
  if (shape.coordinates.length !== 1 || shape.coordinates[0]!.length !== 1) return null;
  return shape.coordinates[0]![0]!.slice(0, -1);
}

function boundsOf(shapes: ZoneShape[]): [[number, number], [number, number]] | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of shapes)
    for (const poly of s.coordinates)
      for (const ring of poly)
        for (const [x, y] of ring) {
          minX = Math.min(minX, x); minY = Math.min(minY, y);
          maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        }
  return Number.isFinite(minX) ? [[minX, minY], [maxX, maxY]] : null;
}

export function ZoneEditor({ zones }: { zones: AdminZone[] }) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [active, setActive] = useState(true);
  const [mode, setMode] = useState<Mode>('draw');
  const [points, setPoints] = useState<Position[]>([]);
  const [fixedShape, setFixedShape] = useState<ZoneShape | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [result, setResult] = useState<ZoneResult | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const [mapReady, setMapReady] = useState(false);
  const lib = useRef<typeof import('maplibre-gl') | null>(null);

  const selected = zones.find((z) => z.id === selectedId) ?? null;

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
        // No map after 20 seconds usually means the tile server can't be reached.
        const slow = setTimeout(() => {
          if (cancelled) return;
          setMapError('The map couldn’t load. Check your connection, or paste the shape as GeoJSON instead.');
          setMode('paste');
        }, 20_000);
        m.on('load', () => {
          clearTimeout(slow);
          if (cancelled) return;
          m.addSource('zones', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
          m.addLayer({ id: 'zones-fill', type: 'fill', source: 'zones', paint: { 'fill-color': '#0B3C5D', 'fill-opacity': 0.12 } });
          m.addLayer({ id: 'zones-line', type: 'line', source: 'zones', paint: { 'line-color': '#0B3C5D', 'line-width': 1.5 } });
          // Labels need the map's fonts; the zones still show without them.
          if (m.getStyle().glyphs) {
            m.addLayer({
              id: 'zones-label', type: 'symbol', source: 'zones',
              layout: { 'text-field': ['get', 'name'], 'text-size': 13, 'text-font': ['Noto Sans Regular'] },
              paint: { 'text-color': '#0B3C5D', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
            });
          }
          m.addSource('draft', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
          m.addLayer({ id: 'draft-fill', type: 'fill', source: 'draft', paint: { 'fill-color': '#FFC72C', 'fill-opacity': 0.4 } });
          m.addLayer({ id: 'draft-line', type: 'line', source: 'draft', paint: { 'line-color': ACCENT, 'line-width': 2.5 } });
          setMapReady(true);
        });
        map.current = m;
      } catch (e) {
        console.error(e);
        setMapError('The map couldn’t load in this browser. Paste the shape as GeoJSON instead.');
        setMode('paste');
      }
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  // Existing zones, minus the one being edited.
  useEffect(() => {
    if (!mapReady || !map.current) return;
    (map.current.getSource('zones') as GeoJSONSource | undefined)?.setData(zoneFeatures(zones, selectedId));
  }, [mapReady, zones, selectedId]);

  // Frame all zones once, when the map first loads.
  const framed = useRef(false);
  useEffect(() => {
    if (!mapReady || !map.current || framed.current) return;
    framed.current = true;
    const b = boundsOf(zones.map((z) => z.geojson as ZoneShape).filter(Boolean));
    if (b) map.current.fitBounds(b, { padding: 40, maxZoom: 14, duration: 0 });
  }, [mapReady, zones]);

  // The zone being drawn, and a draggable handle on each corner.
  useEffect(() => {
    const m = map.current;
    const maplibre = lib.current;
    if (!mapReady || !m || !maplibre) return;
    (m.getSource('draft') as GeoJSONSource | undefined)?.setData(draftFeatures(points, fixedShape));
    markers.current.forEach((mk) => mk.remove());
    markers.current = points.map((p, i) => {
      const el = document.createElement('div');
      el.className = 'zone-corner';
      el.title = i === 0 ? 'First corner' : `Corner ${i + 1}`;
      const mk = new maplibre.Marker({ element: el, draggable: true }).setLngLat(p).addTo(m);
      mk.on('dragend', () => {
        const ll = mk.getLngLat();
        setPoints((cur) => cur.map((q, j) => (j === i ? [ll.lng, ll.lat] : q)));
      });
      return mk;
    });
  }, [mapReady, points, fixedShape]);

  // Clicking the map adds a corner.
  useEffect(() => {
    const m = map.current;
    if (!mapReady || !m) return;
    const onClick = (e: { lngLat: { lng: number; lat: number } }) => {
      if (mode !== 'draw' || fixedShape) return;
      setResult(null);
      setPoints((cur) => [...cur, [e.lngLat.lng, e.lngLat.lat]]);
    };
    m.on('click', onClick);
    m.getCanvas().style.cursor = mode === 'draw' && !fixedShape ? 'crosshair' : '';
    return () => {
      m.off('click', onClick);
    };
  }, [mapReady, mode, fixedShape]);

  // ---------------------------------------------------------------- actions
  const startNew = useCallback(() => {
    setSelectedId(null);
    setName('');
    setActive(true);
    setPoints([]);
    setFixedShape(null);
    setPasteText('');
    setResult(null);
  }, []);

  function edit(zone: AdminZone) {
    const shape = zone.geojson as ZoneShape;
    const corners = editableCorners(shape);
    setSelectedId(zone.id);
    setName(zone.name);
    setActive(zone.active);
    setPoints(corners ?? []);
    setFixedShape(corners ? null : shape);
    setPasteText(JSON.stringify(shape));
    setResult(null);
    const b = boundsOf([shape]);
    if (b) map.current?.fitBounds(b, { padding: 60, maxZoom: 15 });
  }

  function currentShape(): unknown {
    if (mode === 'paste') return pasteText;
    if (fixedShape) return fixedShape;
    return { type: 'Polygon', coordinates: [points] };
  }

  function save() {
    const check = normaliseZoneShape(currentShape());
    if (!check.ok) {
      setResult({ ok: false, message: check.error });
      return;
    }
    startTransition(async () => {
      try {
        const r = await saveZone({ id: selectedId, name, shape: check.shape, active });
        setResult(r);
        if (r.ok) {
          if (!selectedId) startNew();
          setResult(r);
          router.refresh();
        }
      } catch (e) {
        console.error(e);
        // Usually a new version of the dashboard went live while this page was open.
        setResult({ ok: false, message: 'Couldn’t reach the server. Reload the page and try again.' });
      }
    });
  }

  function remove() {
    if (!selected || !window.confirm(`Delete ${selected.name} and its fares?`)) return;
    startTransition(async () => {
      try {
        const r = await deleteZone(selected.id);
        setResult(r);
        if (r.ok) {
          startNew();
          setResult(r);
          router.refresh();
        }
      } catch (e) {
        console.error(e);
        setResult({ ok: false, message: 'Couldn’t reach the server. Reload the page and try again.' });
      }
    });
  }

  const drawHint = fixedShape
    ? 'This zone has several parts or holes, so its corners can’t be dragged. Redraw it to change the shape.'
    : points.length === 0
      ? 'Click the map to place the first corner of the zone.'
      : points.length < 3
        ? `Keep clicking round the edge (${3 - points.length} more corner${points.length === 2 ? '' : 's'} at least).`
        : 'Keep clicking to add corners, drag a corner to move it, then save.';

  return (
    <div className="zone-editor">
      <div className="zone-list">
        <button type="button" className={selectedId === null ? 'primary' : ''} onClick={startNew}>
          + New zone
        </button>
        {zones.map((z) => (
          <button
            key={z.id}
            type="button"
            className={z.id === selectedId ? 'primary' : ''}
            onClick={() => edit(z)}
            title={`${z.area_km2} km²`}
          >
            {z.name}
            {!z.active && ' (paused)'}
          </button>
        ))}
      </div>

      <div className="tabs" role="tablist" aria-label="How to give the shape">
        <button type="button" role="tab" className="tab" aria-current={mode === 'draw' ? 'page' : undefined}
          onClick={() => setMode('draw')} disabled={!!mapError}>
          Draw on the map
        </button>
        <button type="button" role="tab" className="tab" aria-current={mode === 'paste' ? 'page' : undefined}
          onClick={() => setMode('paste')}>
          Paste GeoJSON
        </button>
      </div>

      {mapError ? (
        <div className="error">{mapError}</div>
      ) : (
        <>
          <div ref={container} className="zone-map" aria-label="Map for drawing the zone" />
          {mode === 'draw' && (
            <div className="zone-tools">
              <span className="muted small">{drawHint}</span>
              <span style={{ display: 'flex', gap: 8 }}>
                <button type="button" onClick={() => setPoints((p) => p.slice(0, -1))} disabled={!points.length || !!fixedShape}>
                  Undo corner
                </button>
                <button type="button" onClick={() => { setPoints([]); setFixedShape(null); setResult(null); }}
                  disabled={!points.length && !fixedShape}>
                  {selectedId ? 'Redraw' : 'Clear'}
                </button>
              </span>
            </div>
          )}
        </>
      )}

      {mode === 'paste' && (
        <div className="field" style={{ marginTop: 8 }}>
          <label htmlFor="zone-geojson">
            Shape as GeoJSON: draw it on{' '}
            <a href="https://geojson.io" target="_blank" rel="noreferrer">geojson.io</a>{' '}
            with the polygon tool and copy everything in the JSON panel.
          </label>
          <textarea id="zone-geojson" rows={5} value={pasteText} onChange={(e) => setPasteText(e.target.value)}
            placeholder='{"type": "FeatureCollection", "features": [ ... ] }' />
        </div>
      )}

      <div className="zone-form">
        <div className="field">
          <label htmlFor="zone-name">Name riders see</label>
          <input id="zone-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60}
            placeholder="e.g. Atlantis" />
        </div>
        <label>
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Riders can book
          trips here
        </label>
        <span style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="primary" onClick={save} disabled={pending}>
            {pending ? 'Saving…' : selectedId ? 'Save zone' : 'Add zone'}
          </button>
          {selected && (
            <button type="button" className="danger" onClick={remove} disabled={pending}>
              Delete
            </button>
          )}
        </span>
      </div>

      {result && (
        <p className={result.ok ? 'badge approved' : 'error'} role={result.ok ? 'status' : 'alert'}>
          {result.message}
        </p>
      )}
      <p className="muted small">Where zones overlap, the smaller one wins.</p>
    </div>
  );
}
