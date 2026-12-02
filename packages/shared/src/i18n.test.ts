import { describe, expect, it } from 'vitest';
import { DOCUMENT_TYPES } from './documents';
import {
  LANGS,
  complianceMessage,
  documentText,
  driverStatusText,
  riderStatusText,
  tripErrorText,
} from './i18n';
import { TRIP_ERROR_MESSAGES, type TripStatus } from './trips';

const STATUSES: TripStatus[] = ['searching', 'accepted', 'arrived', 'in_progress', 'completed', 'cancelled', 'no_drivers'];

describe('Afrikaans copy', () => {
  it('covers every trip status, document, compliance state and error', () => {
    for (const lang of LANGS) {
      for (const s of STATUSES) {
        expect(riderStatusText(s, lang)).toBeTruthy();
        expect(driverStatusText(s, lang)).toBeTruthy();
      }
      for (const d of DOCUMENT_TYPES) {
        expect(documentText(d, lang).label).toBeTruthy();
        expect(documentText(d, lang).hint).toBeTruthy();
      }
      for (const c of ['incomplete', 'expired', 'pending_review', 'approved'] as const) {
        expect(complianceMessage(c, lang)).toBeTruthy();
      }
      for (const hint of Object.keys(TRIP_ERROR_MESSAGES)) {
        expect(tripErrorText(hint, lang)).toBeTruthy();
      }
    }
  });

  it('falls back to nothing for unknown hints', () => {
    expect(tripErrorText('nope', 'af')).toBeNull();
    expect(tripErrorText(null, 'en')).toBeNull();
  });
});
