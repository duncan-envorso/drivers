import { describe, expect, it } from 'vitest';
import { inShapes, normaliseZoneShape, pickupArea, shapesBbox } from './zones';

const open: [number, number][] = [
  [18.455142, -33.5910442],
  [18.4781372, -33.6053223],
  [18.5191104, -33.556558],
  [18.4802277, -33.5335595],
];
const closed = [...open, open[0]!];

const ok = (input: unknown) => {
  const r = normaliseZoneShape(input);
  if (!r.ok) throw new Error(r.error);
  return r.shape;
};
const error = (input: unknown) => {
  const r = normaliseZoneShape(input);
  if (r.ok) throw new Error('expected an error');
  return r.error;
};

describe('normaliseZoneShape', () => {
  it('accepts a polygon and returns a MultiPolygon', () => {
    expect(ok({ type: 'Polygon', coordinates: [closed] })).toEqual({ type: 'MultiPolygon', coordinates: [[closed]] });
  });

  it('closes an open ring', () => {
    expect(ok({ type: 'Polygon', coordinates: [open] }).coordinates[0]![0]).toEqual(closed);
  });

  it('closes a line traced around the area, as in the first attempt from geojson.io', () => {
    const line = [...open, [18.4543058, -33.592089]];
    const shape = ok({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }],
    });
    const ring = shape.coordinates[0]![0]!;
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(ring.length).toBe(6);
  });

  it('reads a Feature, a pasted string and several polygons, skipping markers', () => {
    expect(ok(JSON.stringify({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [closed] } }))).toBeTruthy();
    const two = ok({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Point', coordinates: [18.5, -33.5] } },
        { type: 'Feature', geometry: { type: 'Polygon', coordinates: [closed] } },
        { type: 'Feature', geometry: { type: 'Polygon', coordinates: [open] } },
      ],
    });
    expect(two.coordinates).toHaveLength(2);
  });

  it('explains what is wrong', () => {
    expect(error('')).toMatch(/Draw the zone/);
    expect(error('{nope')).toMatch(/valid JSON/);
    expect(error({ type: 'Point', coordinates: [18.5, -33.5] })).toMatch(/point, not an area/);
    expect(error({ type: 'FeatureCollection', features: [] })).toMatch(/Nothing is drawn/);
    expect(error({ type: 'Polygon', coordinates: [[[18.4, -33.5], [18.5, -33.5], [18.4, -33.5]]] })).toMatch(/3 corners/);
    expect(error({ type: 'Polygon', coordinates: [[[18.4, -33.5], ['x', -33.5], [18.5, -33.6]]] })).toMatch(/not numbers/);
    expect(error({ type: 'Polygon', coordinates: [open.map(([x, y]) => [y, x])] })).toMatch(/swapped/);
    expect(error({ type: 'Polygon', coordinates: [[[200, 0], [1, 1], [2, 2]]] })).toMatch(/off the map/);
    expect(error({ hello: 1 })).toMatch(/isn’t GeoJSON/);
  });
});

describe('the pickup area', () => {
  const square = { type: 'Polygon', coordinates: [[[18.4, -33.6], [18.5, -33.6], [18.5, -33.5], [18.4, -33.5], [18.4, -33.6]]] };
  const withHole = {
    type: 'MultiPolygon',
    coordinates: [
      [
        [[18.6, -33.6], [18.8, -33.6], [18.8, -33.4], [18.6, -33.4], [18.6, -33.6]],
        [[18.65, -33.55], [18.75, -33.55], [18.75, -33.45], [18.65, -33.45], [18.65, -33.55]],
      ],
    ],
  };

  it('knows which points are inside a zone', () => {
    expect(inShapes({ lat: -33.55, lng: 18.45 }, [square])).toBe(true);
    expect(inShapes({ lat: -33.9, lng: 18.42 }, [square])).toBe(false); // Cape Town
    expect(inShapes({ lat: -33.58, lng: 18.62 }, [square, withHole])).toBe(true);
    expect(inShapes({ lat: -33.5, lng: 18.7 }, [square, withHole])).toBe(false); // in the hole
    expect(inShapes({ lat: -33.55, lng: 18.45 }, [])).toBe(false);
  });

  it('finds the box around the zones', () => {
    expect(shapesBbox([square, withHole])).toEqual([18.4, -33.6, 18.8, -33.4]);
    expect(shapesBbox([])).toBeNull();
    expect(pickupArea([])).toBeNull();
    expect(pickupArea([square])).toEqual({ shapes: [square], bbox: [18.4, -33.6, 18.5, -33.5] });
  });
});
