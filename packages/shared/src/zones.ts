/**
 * Turns whatever an admin draws or pastes into the one shape a fare zone is
 * stored as: a GeoJSON MultiPolygon with closed rings, in [longitude,
 * latitude] order. Accepts a Polygon, a MultiPolygon, a Feature or a
 * FeatureCollection (as geojson.io exports), and a line traced around the
 * area, which is closed into a polygon.
 */

export type Position = [number, number];
export type Ring = Position[];

export interface ZoneShape {
  type: 'MultiPolygon';
  coordinates: Ring[][];
}

export type ZoneShapeResult = { ok: true; shape: ZoneShape } | { ok: false; error: string };

const fail = (error: string): ZoneShapeResult => ({ ok: false, error });

function isPosition(p: unknown): p is number[] {
  return Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number';
}

function samePoint(a: Position, b: Position) {
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

/** Closes the ring and drops repeated points. Returns an error message or the ring. */
function cleanRing(raw: unknown): Ring | string {
  if (!Array.isArray(raw) || !raw.every(isPosition)) return 'Some points in the shape are not numbers.';
  const ring: Ring = [];
  for (const p of raw as number[][]) {
    const pos: Position = [p[0]!, p[1]!];
    if (!Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) return 'Some points in the shape are not numbers.';
    if (pos[0] < -180 || pos[0] > 180 || pos[1] < -90 || pos[1] > 90) {
      return 'Some points are off the map. Coordinates must be longitude first, then latitude.';
    }
    if (!ring.length || !samePoint(ring[ring.length - 1]!, pos)) ring.push(pos);
  }
  if (ring.length > 1 && samePoint(ring[0]!, ring[ring.length - 1]!)) ring.pop();
  if (ring.length < 3) return 'A zone needs at least 3 corners.';
  ring.push([ring[0]![0], ring[0]![1]]);
  return ring;
}

/** Polygons (each a list of rings) found in one GeoJSON object. */
function polygonsOf(g: unknown, depth = 0): unknown[][] | string {
  if (!g || typeof g !== 'object' || depth > 3) return 'That isn’t GeoJSON.';
  const obj = g as { type?: unknown; coordinates?: unknown; geometry?: unknown; features?: unknown; geometries?: unknown };
  switch (obj.type) {
    case 'Polygon':
      return Array.isArray(obj.coordinates) ? [obj.coordinates] : 'The polygon has no coordinates.';
    case 'MultiPolygon':
      return Array.isArray(obj.coordinates) ? (obj.coordinates as unknown[][]) : 'The polygon has no coordinates.';
    case 'LineString':
      // A line drawn around the area: close it.
      return Array.isArray(obj.coordinates) ? [[obj.coordinates]] : 'The line has no coordinates.';
    case 'Feature':
      return polygonsOf(obj.geometry, depth + 1);
    case 'FeatureCollection':
    case 'GeometryCollection': {
      const items = (obj.type === 'FeatureCollection' ? obj.features : obj.geometries) as unknown;
      if (!Array.isArray(items) || items.length === 0) return 'Nothing is drawn in that GeoJSON.';
      const all: unknown[][] = [];
      for (const item of items) {
        const found = polygonsOf(item, depth + 1);
        if (typeof found === 'string') {
          // Skip markers and other things that aren't areas, as long as something is.
          continue;
        }
        all.push(...found);
      }
      return all.length ? all : 'Nothing in that GeoJSON is an area. Draw the zone with the polygon tool.';
    }
    case 'Point':
    case 'MultiPoint':
      return 'That is a point, not an area. Draw the zone with the polygon tool.';
    default:
      return 'That isn’t GeoJSON. Copy everything in the JSON panel on geojson.io.';
  }
}

export function normaliseZoneShape(input: unknown): ZoneShapeResult {
  let value = input;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return fail('Draw the zone on the map first.');
    try {
      value = JSON.parse(text);
    } catch {
      return fail('That isn’t valid JSON. Copy everything in the JSON panel on geojson.io.');
    }
  }
  const polygons = polygonsOf(value);
  if (typeof polygons === 'string') return fail(polygons);

  const coordinates: Ring[][] = [];
  for (const rings of polygons) {
    if (!Array.isArray(rings) || rings.length === 0) return fail('The polygon has no coordinates.');
    const cleaned: Ring[] = [];
    for (const r of rings) {
      const ring = cleanRing(r);
      if (typeof ring === 'string') return fail(ring);
      cleaned.push(ring);
    }
    coordinates.push(cleaned);
  }

  // Coordinates the wrong way round put a Cape Town zone in the Antarctic sea.
  const first = coordinates[0]![0]![0]!;
  if (first[0] < -20 && first[0] > -40 && first[1] > 10 && first[1] < 40) {
    return fail('The coordinates look swapped. GeoJSON puts longitude first, e.g. [18.6, -34.0].');
  }
  return { ok: true, shape: { type: 'MultiPolygon', coordinates } };
}

// ---------------------------------------------------------------------------
// Where we pick up: the active zones as GeoJSON, for limiting pickup search.
// ---------------------------------------------------------------------------

/** West, south, east, north. */
export type Bbox = [number, number, number, number];

/** The active zones' outlines, as public.pickup_areas() returns them. */
export interface PickupArea {
  shapes: unknown[];
  bbox: Bbox;
}

/** Each polygon of a Polygon or MultiPolygon: its outer ring, then any holes. */
function areaPolygons(shape: unknown): Ring[][] {
  const s = shape as { type?: unknown; coordinates?: unknown };
  if (s?.type === 'Polygon' && Array.isArray(s.coordinates)) return [s.coordinates as Ring[]];
  if (s?.type === 'MultiPolygon' && Array.isArray(s.coordinates)) return s.coordinates as Ring[][];
  return [];
}

function inRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether a point is inside any of the shapes (holes excluded). */
export function inShapes(p: { lat: number; lng: number }, shapes: unknown[]): boolean {
  return shapes.some((shape) =>
    areaPolygons(shape).some(
      ([outer, ...holes]) => !!outer && inRing(p.lng, p.lat, outer) && !holes.some((h) => inRing(p.lng, p.lat, h)),
    ),
  );
}

/** The box around all the shapes, or null when there are none. */
export function shapesBbox(shapes: unknown[]): Bbox | null {
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const shape of shapes) {
    for (const polygon of areaPolygons(shape)) {
      for (const [lng, lat] of polygon[0] ?? []) {
        w = Math.min(w, lng);
        e = Math.max(e, lng);
        s = Math.min(s, lat);
        n = Math.max(n, lat);
      }
    }
  }
  return Number.isFinite(w) ? [w, s, e, n] : null;
}

/** The pickup area from public.pickup_areas()'s answer, or null when no zone is active. */
export function pickupArea(shapes: unknown): PickupArea | null {
  const list = Array.isArray(shapes) ? shapes : [];
  const bbox = shapesBbox(list);
  return bbox ? { shapes: list, bbox } : null;
}
