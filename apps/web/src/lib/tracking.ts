import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Links to the live tracking page, /t/<token>, sent to WhatsApp riders.
 *
 * The token is the trip id and a signature over it made with a server-only
 * secret, so it can't be guessed or made up, and nothing needs storing. What
 * the page shows is decided by the database (track_trip): everything while
 * the trip is on, only the outcome for an hour after it ends, then nothing.
 */

const SIG_BYTES = 16;

function key(secret: string): Buffer {
  return createHmac('sha256', secret).update('hamba-tracking-link-v1').digest();
}

function signature(tripId: string, secret: string): Buffer {
  return createHmac('sha256', key(secret)).update(tripId.toLowerCase()).digest().subarray(0, SIG_BYTES);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 43 URL-safe characters: 16 bytes of trip id, then 16 of signature. */
export function trackingToken(tripId: string, secret: string): string {
  if (!UUID.test(tripId)) throw new Error('Not a trip id');
  const id = Buffer.from(tripId.replace(/-/g, ''), 'hex');
  return Buffer.concat([id, signature(tripId, secret)]).toString('base64url');
}

/** The trip id in a genuine token, or null. */
export function tripIdFromToken(token: unknown, secret: string): string | null {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const raw = Buffer.from(token, 'base64url');
  if (raw.length !== 16 + SIG_BYTES) return null;
  const hex = raw.subarray(0, 16).toString('hex');
  const tripId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return timingSafeEqual(raw.subarray(16), signature(tripId, secret)) ? tripId : null;
}

/** The page in the rider's language: /t/<token>, or /t/<token>?l=af. */
export function trackingUrl(origin: string, tripId: string, secret: string, lang: 'en' | 'af' = 'en'): string {
  return `${origin.replace(/\/$/, '')}/t/${trackingToken(tripId, secret)}${lang === 'af' ? '?l=af' : ''}`;
}
