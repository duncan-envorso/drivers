import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  VERIFICATION_TTL_MINUTES,
  CODE_PREFIXES,
  extractCode,
  generateCode,
  normalisePhone,
  phoneFromWhatsApp,
  whatsAppLink,
} from '@drivers/shared';

/**
 * Phone sign-in over WhatsApp, with no SMS costs:
 *
 * 1. The app sends the person's number to `start`. We return a short code and
 *    a wa.me link that opens WhatsApp with "DRIVE <code>" (or "RIDE <code>"
 *    from the rider app) ready to send.
 * 2. The driver taps send. Meta calls our webhook; `confirmFromWhatsApp`
 *    marks the verification confirmed if the sender's number and code match.
 *    Incoming messages are free.
 * 3. The app polls `complete` with the secret only it holds. Once confirmed,
 *    we find or create the Supabase user and return a session.
 *
 * App Review: Apple's reviewers can't send a WhatsApp message from the review
 * number, so for the numbers in APP_REVIEW_PHONES `start` says `review: true`
 * and the app asks for the review code (APP_REVIEW_CODE) instead. One guess
 * per code shown, and `start` allows five an hour, so it can't be guessed.
 */

export const MAX_STARTS_PER_HOUR = 5;

export interface Verification {
  id: string;
  phone: string;
  code: string;
  secret_hash: string;
  confirmed_at: string | null;
  consumed_at: string | null;
  expires_at: string;
}

export interface Session {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

/** Storage and Supabase Auth, behind an interface so the flow can be tested. */
export interface PhoneAuthStore {
  countRecentStarts(phone: string, since: Date): Promise<number>;
  insertVerification(v: Omit<Verification, 'id' | 'confirmed_at' | 'consumed_at'>): Promise<string>;
  getVerification(id: string): Promise<Verification | null>;
  /** Confirms a live, unconfirmed verification. Returns how many matched. */
  confirm(phone: string, code: string, now: Date): Promise<number>;
  /** Marks consumed only if not already consumed. Returns true if this call won. */
  consume(id: string, now: Date): Promise<boolean>;
  sessionForPhone(phone: string): Promise<Session>;
}

/** Sign-in for Apple's reviewers, from the environment. Null when switched off. */
export interface AppReview {
  phones: string[];
  code: string;
}

export class PhoneAuthError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');

export async function start(
  store: PhoneAuthStore,
  rawPhone: unknown,
  businessNumber: string,
  now = new Date(),
  rawApp: unknown = 'driver',
  review: AppReview | null = null,
) {
  const app = typeof rawApp === 'string' && rawApp in CODE_PREFIXES ? (rawApp as keyof typeof CODE_PREFIXES) : 'driver';
  const phone = typeof rawPhone === 'string' ? normalisePhone(rawPhone) : null;
  if (!phone) throw new PhoneAuthError(400, 'invalid_phone', 'Enter a valid cellphone number.');

  const recent = await store.countRecentStarts(phone, new Date(now.getTime() - 3_600_000));
  if (recent >= MAX_STARTS_PER_HOUR) {
    throw new PhoneAuthError(429, 'too_many_attempts', 'Too many attempts. Try again in an hour.');
  }

  const code = generateCode((n) => randomBytes(n));
  const secret = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + VERIFICATION_TTL_MINUTES * 60_000);
  const id = await store.insertVerification({
    phone,
    code,
    secret_hash: hash(secret),
    expires_at: expiresAt.toISOString(),
  });

  return {
    verificationId: id,
    secret,
    phone,
    code,
    whatsappUrl: whatsAppLink(businessNumber, code, app),
    expiresAt: expiresAt.toISOString(),
    review: isReviewPhone(review, phone),
  };
}

const isReviewPhone = (review: AppReview | null, phone: string) => !!review && review.phones.includes(phone);

/** Checks the app's secret and returns the live verification, or throws. */
async function liveVerification(store: PhoneAuthStore, verificationId: unknown, secret: unknown) {
  if (typeof verificationId !== 'string' || typeof secret !== 'string' || !/^[0-9a-f-]{36}$/i.test(verificationId)) {
    throw new PhoneAuthError(400, 'invalid_request', 'Missing verification details.');
  }
  const v = await store.getVerification(verificationId);
  const given = Buffer.from(hash(secret), 'hex');
  if (!v || !timingSafeEqual(given, Buffer.from(v.secret_hash, 'hex'))) {
    throw new PhoneAuthError(404, 'not_found', 'Verification not found. Start again.');
  }
  if (v.consumed_at) throw new PhoneAuthError(409, 'already_used', 'This code was already used. Start again.');
  return v;
}

/** App Review sign-in: the review code stands in for the WhatsApp message. */
export async function completeWithReviewCode(
  store: PhoneAuthStore,
  review: AppReview | null,
  verificationId: unknown,
  secret: unknown,
  rawCode: unknown,
  now = new Date(),
): Promise<{ status: 'verified'; session: Session }> {
  const v = await liveVerification(store, verificationId, secret);
  if (!review || !isReviewPhone(review, v.phone)) {
    throw new PhoneAuthError(403, 'not_review', 'Send the code on WhatsApp to sign in.');
  }
  if (new Date(v.expires_at) <= now) throw new PhoneAuthError(410, 'expired', 'The code expired. Start again.');
  // Any answer uses up this verification, so each guess needs a new start.
  if (!(await store.consume(v.id, now))) {
    throw new PhoneAuthError(409, 'already_used', 'This code was already used. Start again.');
  }
  const code = typeof rawCode === 'string' ? rawCode.trim() : '';
  const a = Buffer.from(hash(code), 'hex');
  const b = Buffer.from(hash(review.code), 'hex');
  if (!timingSafeEqual(a, b)) throw new PhoneAuthError(401, 'wrong_review_code', 'That review code is wrong. Start again.');
  return { status: 'verified', session: await store.sessionForPhone(v.phone) };
}

/** Handles one incoming WhatsApp text. Returns the sender's phone if it confirmed a sign-in. */
export async function confirmFromWhatsApp(
  store: PhoneAuthStore,
  from: string,
  body: string,
  now = new Date(),
): Promise<string | null> {
  const phone = phoneFromWhatsApp(from);
  const code = extractCode(body);
  if (!phone || !code) return null;
  return (await store.confirm(phone, code, now)) > 0 ? phone : null;
}

export async function complete(
  store: PhoneAuthStore,
  verificationId: unknown,
  secret: unknown,
  now = new Date(),
): Promise<{ status: 'waiting' } | { status: 'verified'; session: Session }> {
  const v = await liveVerification(store, verificationId, secret);
  if (!v.confirmed_at) {
    if (new Date(v.expires_at) <= now) {
      throw new PhoneAuthError(410, 'expired', 'The code expired. Start again.');
    }
    return { status: 'waiting' };
  }
  if (!(await store.consume(v.id, now))) {
    throw new PhoneAuthError(409, 'already_used', 'This code was already used. Start again.');
  }
  return { status: 'verified', session: await store.sessionForPhone(v.phone) };
}
