import { describe, expect, it } from 'vitest';
import { tripIdFromToken, trackingToken, trackingUrl } from './tracking';

const TRIP = '3f2a1b4c-5d6e-4f70-8a9b-0c1d2e3f4a5b';

describe('tracking links', () => {
  it('round-trips a trip id', () => {
    const token = trackingToken(TRIP, 'secret');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tripIdFromToken(token, 'secret')).toBe(TRIP);
  });

  it('refuses a token made with another secret, or changed', () => {
    const token = trackingToken(TRIP, 'secret');
    expect(tripIdFromToken(token, 'other')).toBeNull();
    const flipped = token.slice(0, 5) + (token[5] === 'A' ? 'B' : 'A') + token.slice(6);
    expect(tripIdFromToken(flipped, 'secret')).toBeNull();
    expect(tripIdFromToken('not-a-token', 'secret')).toBeNull();
    expect(tripIdFromToken(undefined, 'secret')).toBeNull();
  });

  it('builds the page address in the rider’s language', () => {
    expect(trackingUrl('https://hamba.test/', TRIP, 's', 'af')).toMatch(/^https:\/\/hamba\.test\/t\/[A-Za-z0-9_-]{43}\?l=af$/);
  });
});
