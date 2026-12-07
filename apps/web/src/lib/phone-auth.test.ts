import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_STARTS_PER_HOUR,
  PhoneAuthError,
  complete,
  completeWithReviewCode,
  confirmFromWhatsApp,
  start,
  type PhoneAuthStore,
  type Verification,
} from './phone-auth';
import { textMessages, verifySignature } from './whatsapp';

function memoryStore() {
  const rows: (Verification & { created_at: Date })[] = [];
  const sessionForPhone = vi.fn(async (phone: string) => ({
    access_token: `token-for-${phone}`,
    refresh_token: 'r',
    expires_in: 3600,
  }));
  const store: PhoneAuthStore = {
    async countRecentStarts(phone, since) {
      return rows.filter((r) => r.phone === phone && r.created_at >= since).length;
    },
    async insertVerification(v) {
      const id = crypto.randomUUID();
      rows.push({ ...v, id, confirmed_at: null, consumed_at: null, created_at: new Date() });
      return id;
    },
    async getVerification(id) {
      return rows.find((r) => r.id === id) ?? null;
    },
    async confirm(phone, code, now) {
      const hits = rows.filter(
        (r) => r.phone === phone && r.code === code && !r.confirmed_at && new Date(r.expires_at) > now,
      );
      hits.forEach((r) => (r.confirmed_at = now.toISOString()));
      return hits.length;
    },
    async consume(id, now) {
      const r = rows.find((x) => x.id === id);
      if (!r || r.consumed_at) return false;
      r.consumed_at = now.toISOString();
      return true;
    },
    sessionForPhone,
  };
  return { store, rows, sessionForPhone };
}

const BUSINESS = '+27 21 000 0000';

describe('WhatsApp phone sign-in', () => {
  it('signs in after the driver sends the code from their own number', async () => {
    const { store, sessionForPhone } = memoryStore();
    const s = await start(store, '082 123 4567', BUSINESS);
    expect(s.phone).toBe('+27821234567');
    expect(s.whatsappUrl).toBe(`https://wa.me/27210000000?text=DRIVE%20${s.code}`);

    expect(await complete(store, s.verificationId, s.secret)).toEqual({ status: 'waiting' });

    expect(await confirmFromWhatsApp(store, '27821234567', `DRIVE ${s.code}`)).toBe('+27821234567');

    const done = await complete(store, s.verificationId, s.secret);
    expect(done).toMatchObject({ status: 'verified', session: { access_token: 'token-for-+27821234567' } });
    expect(sessionForPhone).toHaveBeenCalledTimes(1);
  });

  it('asks riders to send RIDE and confirms it the same way', async () => {
    const { store } = memoryStore();
    const s = await start(store, '0821234567', BUSINESS, new Date(), 'rider');
    expect(s.whatsappUrl).toBe(`https://wa.me/27210000000?text=RIDE%20${s.code}`);
    expect(await confirmFromWhatsApp(store, '27821234567', `RIDE ${s.code}`)).toBe('+27821234567');
    // Unknown apps fall back to the driver wording.
    expect((await start(store, '0821234568', BUSINESS, new Date(), 'nope')).whatsappUrl).toContain('DRIVE');
  });

  it('ignores the code when it comes from a different number', async () => {
    const { store } = memoryStore();
    const s = await start(store, '0821234567', BUSINESS);
    expect(await confirmFromWhatsApp(store, '27829999999', `DRIVE ${s.code}`)).toBeNull();
    expect(await complete(store, s.verificationId, s.secret)).toEqual({ status: 'waiting' });
  });

  it('refuses a wrong secret', async () => {
    const { store } = memoryStore();
    const s = await start(store, '0821234567', BUSINESS);
    await confirmFromWhatsApp(store, '27821234567', s.code);
    await expect(complete(store, s.verificationId, 'guess')).rejects.toMatchObject({ status: 404 });
  });

  it('hands out a session only once', async () => {
    const { store } = memoryStore();
    const s = await start(store, '0821234567', BUSINESS);
    await confirmFromWhatsApp(store, '27821234567', s.code);
    await complete(store, s.verificationId, s.secret);
    await expect(complete(store, s.verificationId, s.secret)).rejects.toMatchObject({ status: 409 });
  });

  it('expires unconfirmed codes', async () => {
    const { store } = memoryStore();
    const s = await start(store, '0821234567', BUSINESS);
    const later = new Date(Date.now() + 11 * 60_000);
    expect(await confirmFromWhatsApp(store, '27821234567', s.code, later)).toBeNull();
    await expect(complete(store, s.verificationId, s.secret, later)).rejects.toMatchObject({ status: 410 });
  });

  it('rate limits starts per number', async () => {
    const { store } = memoryStore();
    for (let i = 0; i < MAX_STARTS_PER_HOUR; i++) await start(store, '0821234567', BUSINESS);
    await expect(start(store, '0821234567', BUSINESS)).rejects.toMatchObject({ status: 429 });
  });

  it('rejects bad input', async () => {
    const { store } = memoryStore();
    await expect(start(store, '123', BUSINESS)).rejects.toBeInstanceOf(PhoneAuthError);
    await expect(start(store, undefined, BUSINESS)).rejects.toMatchObject({ status: 400 });
    await expect(complete(store, 'x', 'y')).rejects.toMatchObject({ status: 400 });
  });
});

describe('WhatsApp webhook helpers', () => {
  it('verifies the signature', () => {
    const body = '{"a":1}';
    const sig = 'sha256=' + createHmac('sha256', 'secret').update(body).digest('hex');
    expect(verifySignature(body, sig, 'secret')).toBe(true);
    expect(verifySignature(body + ' ', sig, 'secret')).toBe(false);
    expect(verifySignature(body, sig, 'other')).toBe(false);
    expect(verifySignature(body, null, 'secret')).toBe(false);
    expect(verifySignature(body, 'sha256=zz', 'secret')).toBe(false);
  });

  it('extracts text messages and skips everything else', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  { from: '27821234567', type: 'text', text: { body: 'DRIVE ABC234' } },
                  { from: '27821234567', type: 'image', image: {} },
                ],
                statuses: [{ status: 'delivered' }],
              },
            },
          ],
        },
      ],
    };
    expect(textMessages(payload)).toEqual([{ from: '27821234567', body: 'DRIVE ABC234' }]);
    expect(textMessages({})).toEqual([]);
    expect(textMessages(null)).toEqual([]);
  });
});

describe('App Review sign-in', () => {
  const review = { phones: ['+27600000001'], code: 'review-1234' };

  it('signs the review number in with the review code', async () => {
    const { store, sessionForPhone } = memoryStore();
    const s = await start(store, '060 000 0001', BUSINESS, new Date(), 'rider', review);
    expect(s.review).toBe(true);
    const res = await completeWithReviewCode(store, review, s.verificationId, s.secret, ' review-1234 ');
    expect(res.status).toBe('verified');
    expect(sessionForPhone).toHaveBeenCalledWith('+27600000001');
  });

  it('never offers the review code to other numbers', async () => {
    const { store } = memoryStore();
    const s = await start(store, '082 123 4567', BUSINESS, new Date(), 'rider', review);
    expect(s.review).toBe(false);
    await expect(completeWithReviewCode(store, review, s.verificationId, s.secret, 'review-1234')).rejects.toMatchObject({
      code: 'not_review',
    });
  });

  it('is off when not configured', async () => {
    const { store } = memoryStore();
    const s = await start(store, '060 000 0001', BUSINESS, new Date(), 'rider', null);
    expect(s.review).toBe(false);
    await expect(completeWithReviewCode(store, null, s.verificationId, s.secret, 'review-1234')).rejects.toMatchObject({
      code: 'not_review',
    });
  });

  it('allows one guess per code shown', async () => {
    const { store, sessionForPhone } = memoryStore();
    const s = await start(store, '060 000 0001', BUSINESS, new Date(), 'rider', review);
    await expect(completeWithReviewCode(store, review, s.verificationId, s.secret, 'wrong')).rejects.toMatchObject({
      code: 'wrong_review_code',
    });
    await expect(completeWithReviewCode(store, review, s.verificationId, s.secret, 'review-1234')).rejects.toMatchObject({
      code: 'already_used',
    });
    expect(sessionForPhone).not.toHaveBeenCalled();
  });

  it('needs the secret only the app holds', async () => {
    const { store } = memoryStore();
    const s = await start(store, '060 000 0001', BUSINESS, new Date(), 'rider', review);
    await expect(completeWithReviewCode(store, review, s.verificationId, 'nope', 'review-1234')).rejects.toBeInstanceOf(
      PhoneAuthError,
    );
  });
});
