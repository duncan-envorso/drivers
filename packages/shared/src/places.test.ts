import { describe, expect, it } from 'vitest';
import {
  addRecentPlace,
  cleanQuery,
  googleAutocompleteBody,
  isResolvedPlace,
  canAskGoogle,
  leadingHouseNumber,
  needsGoogle,
  storedPlace,
  parseGoogleAutocomplete,
  parseGoogleDetails,
  parsePhoton,
  photonUrl,
  type Place,
} from './places';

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

  it('searches only the pickup area when given one', () => {
    const url = new URL(photonUrl('mall', null, 20, [18.40001, -33.65, 18.55, -33.5]));
    expect(url.searchParams.get('bbox')).toBe('18.4,-33.65,18.55,-33.5');
    expect(url.searchParams.get('limit')).toBe('20');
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

describe('Google fallback', () => {
  const photonPlace = (name: string): Place => ({ id: name, name, detail: '', lat: -33.9, lng: 18.6 });

  it('spots a house number at the start', () => {
    expect(leadingHouseNumber('5 Loerie Ave, Robinvale')).toBe('5');
    expect(leadingHouseNumber('12A Dahlia Street')).toBe('12a');
    expect(leadingHouseNumber('Loerie Ave 7349')).toBeNull();
    expect(leadingHouseNumber('Atlantis Mall')).toBeNull();
  });

  it('asks Google only when OpenStreetMap falls short', () => {
    expect(needsGoogle('atlantis mall', [photonPlace('Atlantis Mall')])).toBe(false);
    // Not an address: the rider taps "Search more" if they want Google.
    expect(needsGoogle('somewhere odd', [])).toBe(false);
    expect(needsGoogle('5 Lo', [])).toBe(false);
    expect(canAskGoogle('abc')).toBe(false);
    expect(canAskGoogle('abcd')).toBe(true);
    expect(needsGoogle('5 Loerie Ave', [photonPlace('Loerie Avenue')])).toBe(true);
    expect(needsGoogle('5 Loerie Ave', [photonPlace('5 Loerie Avenue')])).toBe(false);
  });

  it('builds the autocomplete request for South Africa near the rider', () => {
    const body = googleAutocompleteBody('5 Loerie Ave', { lat: -33.57, lng: 18.49 }, 'tok');
    expect(body.includedRegionCodes).toEqual(['za']);
    expect(body.sessionToken).toBe('tok');
    expect(body.locationBias!.circle.center).toEqual({ latitude: -33.57, longitude: 18.49 });
    expect(googleAutocompleteBody('x', { lat: -26.2, lng: 28 }, 't').locationBias!.circle.center.latitude).toBe(-33.8);
  });

  it('keeps pickup suggestions inside the pickup area', () => {
    const body = googleAutocompleteBody('mall', { lat: -33.57, lng: 18.49 }, 'tok', [18.4, -33.65, 18.55, -33.5]);
    expect(body.locationBias).toBeUndefined();
    expect(body.locationRestriction!.rectangle).toEqual({
      low: { latitude: -33.65, longitude: 18.4 },
      high: { latitude: -33.5, longitude: 18.55 },
    });
  });

  it('reads autocomplete suggestions', () => {
    expect(
      parseGoogleAutocomplete({
        suggestions: [
          {
            placePrediction: {
              placeId: 'abc',
              text: { text: '5 Loerie Ave, Robinvale, Cape Town, 7349, South Africa' },
              structuredFormat: {
                mainText: { text: '5 Loerie Ave' },
                secondaryText: { text: 'Robinvale, Cape Town, 7349, South Africa' },
              },
            },
          },
          { queryPrediction: { text: { text: 'loerie' } } },
        ],
      }),
    ).toEqual([{ id: 'Gabc', name: '5 Loerie Ave', detail: 'Robinvale, Cape Town, 7349', googlePlaceId: 'abc' }]);
    expect(parseGoogleAutocomplete({})).toEqual([]);
  });

  it('reads the position from place details', () => {
    expect(parseGoogleDetails({ id: 'abc', location: { latitude: -33.58, longitude: 18.5 } })).toEqual({
      lat: -33.58,
      lng: 18.5,
    });
    expect(parseGoogleDetails({ id: 'abc' })).toBeNull();
  });

  it('forgets a Google position after 30 days but keeps the place', () => {
    const day = 86_400_000;
    const g: Place = { id: 'Gabc', name: '5 Loerie Ave', detail: '', lat: -33.9, lng: 18.6, googlePlaceId: 'abc', savedAt: 0 };
    expect(storedPlace(g, 29 * day)).toBe(g);
    expect(storedPlace(g, 31 * day)).toEqual({ id: 'Gabc', name: '5 Loerie Ave', detail: '', googlePlaceId: 'abc' });
    const osm = photonPlace('Atlantis Mall');
    expect(storedPlace(osm, 400 * day)).toBe(osm);
  });

  it('tells resolved places from suggestions', () => {
    expect(isResolvedPlace(photonPlace('x'))).toBe(true);
    expect(isResolvedPlace({ id: 'G1', name: 'x', detail: '', googlePlaceId: '1' })).toBe(false);
  });
});
