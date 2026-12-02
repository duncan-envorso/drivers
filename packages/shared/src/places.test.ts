import { describe, expect, it } from 'vitest';
import { addRecentPlace, cleanQuery, parsePhoton, photonUrl, type Place } from './places';

const feature = (coords: [number, number], properties: Record<string, unknown>) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: coords },
  properties,
});

describe('place search', () => {
  it('cleans the query', () => {
    expect(cleanQuery('  atlantis   mall ')).toBe('atlantis mall');
    expect(cleanQuery('at')).toBeNull();
    expect(cleanQuery('x'.repeat(81))).toBeNull();
    expect(cleanQuery(42)).toBeNull();
  });

  it('builds the Photon request, limited to our area and rounded near the rider', () => {
    const url = new URL(photonUrl('wesfleur', { lat: -33.5712, lng: 18.4931 }));
    expect(url.host).toBe('photon.komoot.io');
    expect(url.searchParams.get('q')).toBe('wesfleur');
    expect(url.searchParams.get('bbox')).toBe('18.25,-34.4,19,-33.25');
    expect(url.searchParams.get('lat')).toBe('-33.57');
    expect(url.searchParams.get('lon')).toBe('18.49');
  });

  it('leaves out a position far away', () => {
    const url = new URL(photonUrl('wesfleur', { lat: -26.2, lng: 28.0 }));
    expect(url.searchParams.has('lat')).toBe(false);
  });

  it('reads Photon results', () => {
    const places = parsePhoton({
      features: [
        feature([18.4931, -33.5712], {
          osm_type: 'W',
          osm_id: 123,
          name: 'Atlantis Mall',
          street: 'Wesfleur Avenue',
          district: 'Wesfleur',
          city: 'Atlantis',
        }),
        feature([18.49, -33.57], {
          osm_type: 'N',
          osm_id: 9,
          housenumber: '12',
          street: 'Dahlia Street',
          city: 'Atlantis',
        }),
        // Duplicate name and area: dropped.
        feature([18.4932, -33.5713], {
          osm_type: 'N',
          osm_id: 124,
          name: 'Atlantis Mall',
          street: 'Wesfleur Avenue',
          district: 'Wesfleur',
          city: 'Atlantis',
        }),
        // Johannesburg: outside the area.
        feature([28.0, -26.2], { osm_type: 'N', osm_id: 5, name: 'Elsewhere' }),
        // No name or street: nothing to show.
        feature([18.5, -33.6], { osm_type: 'N', osm_id: 6 }),
        { geometry: null },
      ],
    });
    expect(places).toEqual([
      { id: 'W123', name: 'Atlantis Mall', detail: 'Wesfleur Avenue, Wesfleur, Atlantis', lat: -33.5712, lng: 18.4931 },
      { id: 'N9', name: '12 Dahlia Street', detail: 'Atlantis', lat: -33.57, lng: 18.49 },
    ]);
  });

  it('survives junk', () => {
    expect(parsePhoton(null)).toEqual([]);
    expect(parsePhoton({ features: 'no' })).toEqual([]);
  });

  it('keeps a short list of recent places, newest first', () => {
    const p = (id: string): Place => ({ id, name: id, detail: '', lat: -33.5, lng: 18.5 });
    let recent: Place[] = [];
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) recent = addRecentPlace(recent, p(id));
    expect(recent.map((x) => x.id)).toEqual(['g', 'f', 'e', 'd', 'c', 'b']);
    expect(addRecentPlace(recent, p('d')).map((x) => x.id)).toEqual(['d', 'g', 'f', 'e', 'c', 'b']);
  });
});
