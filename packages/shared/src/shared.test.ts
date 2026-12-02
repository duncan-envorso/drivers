import { describe, expect, it } from 'vitest';
import {
  complianceFromStates,
  daysUntil,
  documentState,
  extractCode,
  generateCode,
  normalisePhone,
  parseTypedDate,
  phoneFromWhatsApp,
  whatsAppLink,
  type DriverDocument,
} from './index';

const today = new Date(2026, 11, 2); // 2 Dec 2026, local time

function doc(p: Partial<DriverDocument>): DriverDocument {
  return {
    id: Math.random().toString(36).slice(2),
    driver_id: 'd',
    type: 'prdp',
    file_path: 'd/prdp/x.jpg',
    status: 'pending',
    expires_on: null,
    rejection_reason: null,
    reviewed_by: null,
    reviewed_at: null,
    created_at: '2026-11-01T10:00:00Z',
    ...p,
  };
}

describe('normalisePhone', () => {
  it.each([
    ['082 123 4567', '+27821234567'],
    ['0821234567', '+27821234567'],
    ['27821234567', '+27821234567'],
    ['+27 (82) 123-4567', '+27821234567'],
    ['+447700900123', '+447700900123'],
  ])('%s → %s', (input, out) => expect(normalisePhone(input)).toBe(out));

  it.each(['', '12345', '0211234567', '08212345678', 'abc'])('rejects %s', (input) =>
    expect(normalisePhone(input)).toBeNull(),
  );

  it('reads WhatsApp ids', () => {
    expect(phoneFromWhatsApp('27821234567')).toBe('+27821234567');
    expect(phoneFromWhatsApp('nope')).toBeNull();
  });
});

describe('verification codes', () => {
  it('generates 6 unambiguous characters', () => {
    let i = 0;
    const bytes = (n: number) => Uint8Array.from({ length: n }, () => (i++ * 37) % 256);
    for (let k = 0; k < 50; k++) {
      expect(generateCode(bytes)).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{6}$/);
    }
  });

  it('finds the code in the pre-filled message and in variations', () => {
    expect(extractCode('DRIVE K7PQ2M')).toBe('K7PQ2M');
    expect(extractCode('drive k7pq2m')).toBe('K7PQ2M');
    expect(extractCode('  Drive: K7PQ2M thanks')).toBe('K7PQ2M');
    expect(extractCode('K7PQ2M')).toBe('K7PQ2M');
    expect(extractCode('RIDE K7PQ2M')).toBe('K7PQ2M');
    expect(extractCode('ride:K7PQ2M')).toBe('K7PQ2M');
  });

  it('ignores messages without a code', () => {
    expect(extractCode('hello')).toBeNull();
    expect(extractCode('DRIVE K7PQ2MX')).toBeNull();
    expect(extractCode('DRIVE K7PQ')).toBeNull();
  });

  it('builds a wa.me link', () => {
    expect(whatsAppLink('+27 21 000 0000', 'K7PQ2M')).toBe('https://wa.me/27210000000?text=DRIVE%20K7PQ2M');
    expect(whatsAppLink('+27 21 000 0000', 'K7PQ2M', 'rider')).toBe('https://wa.me/27210000000?text=RIDE%20K7PQ2M');
  });
});

describe('documentState', () => {
  it('is missing with no uploads', () => expect(documentState([], today).kind).toBe('missing'));

  it('is pending after upload', () => expect(documentState([doc({})], today).kind).toBe('pending'));

  it('shows the rejection reason', () => {
    const s = documentState([doc({ status: 'rejected', rejection_reason: 'Blurry' })], today);
    expect(s).toMatchObject({ kind: 'rejected', reason: 'Blurry' });
  });

  it('is approved with days left', () => {
    const s = documentState([doc({ status: 'approved', expires_on: '2027-06-01' })], today);
    expect(s).toMatchObject({ kind: 'approved', daysLeft: 181 });
  });

  it('warns 30 days ahead and keeps an early renewal', () => {
    const old = doc({ status: 'approved', expires_on: '2026-12-20' });
    const renewal = doc({ created_at: '2026-12-01T10:00:00Z' });
    const s = documentState([old, renewal], today);
    expect(s).toMatchObject({ kind: 'expiring', daysLeft: 18, renewal });
  });

  it('is still valid on its expiry day, expired the day after', () => {
    expect(documentState([doc({ status: 'approved', expires_on: '2026-12-02' })], today).kind).toBe('expiring');
    expect(documentState([doc({ status: 'approved', expires_on: '2026-12-01' })], today).kind).toBe('expired');
  });

  it('a renewal uploaded after expiry is pending', () => {
    const s = documentState(
      [doc({ status: 'approved', expires_on: '2026-11-01' }), doc({ created_at: '2026-12-01T00:00:00Z' })],
      today,
    );
    expect(s.kind).toBe('pending');
  });
});

describe('complianceFromStates', () => {
  const approved = documentState([doc({ status: 'approved', expires_on: '2027-12-01' })], today);
  it('needs everything approved', () => {
    expect(complianceFromStates([approved, approved])).toBe('approved');
    expect(complianceFromStates([approved, { kind: 'missing' }])).toBe('incomplete');
    expect(complianceFromStates([approved, documentState([doc({})], today)])).toBe('pending_review');
    expect(
      complianceFromStates([approved, documentState([doc({ status: 'approved', expires_on: '2026-01-01' })], today)]),
    ).toBe('expired');
  });
});

it('daysUntil counts calendar days', () => {
  expect(daysUntil('2026-12-03', today)).toBe(1);
  expect(daysUntil('2026-12-02', today)).toBe(0);
  expect(daysUntil('2026-11-30', today)).toBe(-2);
});

it('parseTypedDate reads SA and ISO dates', () => {
  expect(parseTypedDate('31/01/2027')).toBe('2027-01-31');
  expect(parseTypedDate('1.2.2027')).toBe('2027-02-01');
  expect(parseTypedDate('2027-01-31')).toBe('2027-01-31');
  expect(parseTypedDate('31/02/2027')).toBeNull();
  expect(parseTypedDate('01/31/2027')).toBeNull();
  expect(parseTypedDate('soon')).toBeNull();
});
