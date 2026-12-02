export const DOCUMENT_TYPES = [
  'id_or_work_permit',
  'drivers_licence',
  'prdp',
  'police_clearance',
  'operating_licence',
  'vehicle_licence_disc',
  'roadworthy',
  'passenger_insurance',
] as const;

export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export type DocumentStatus = 'pending' | 'approved' | 'rejected';
export type ComplianceStatus = 'incomplete' | 'expired' | 'pending_review' | 'approved';

/** Mirrors the document_requirements table seeded by the migration. */
export const DOCUMENT_INFO: Record<
  DocumentType,
  { label: string; expiryRequired: boolean; hint: string }
> = {
  id_or_work_permit: {
    label: 'SA ID or work permit',
    expiryRequired: false,
    hint: 'Both sides of your ID card, or the photo page of your ID book. Foreign nationals: your valid work permit.',
  },
  drivers_licence: {
    label: "Driver's licence",
    expiryRequired: true,
    hint: 'The front of your licence card.',
  },
  prdp: {
    label: 'Professional driving permit (PrDP)',
    expiryRequired: true,
    hint: 'Your PrDP, category P. It is printed on your licence card.',
  },
  police_clearance: {
    label: 'Police clearance certificate',
    expiryRequired: false,
    hint: 'Issued by SAPS within the last 6 months.',
  },
  operating_licence: {
    label: 'Operating licence',
    expiryRequired: true,
    hint: 'The operating licence for your vehicle, issued by the Provincial Regulatory Entity.',
  },
  vehicle_licence_disc: {
    label: 'Vehicle licence disc',
    expiryRequired: true,
    hint: 'A clear photo of the disc on your windscreen.',
  },
  roadworthy: {
    label: 'Roadworthy certificate',
    expiryRequired: true,
    hint: 'Your most recent roadworthy certificate for this vehicle.',
  },
  passenger_insurance: {
    label: 'Passenger liability insurance',
    expiryRequired: true,
    hint: 'The schedule page that shows passenger liability cover.',
  },
};

export const EXPIRING_SOON_DAYS = 30;

export interface DriverDocument {
  id: string;
  driver_id: string;
  type: DocumentType;
  file_path: string;
  status: DocumentStatus;
  expires_on: string | null;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

/** What a driver needs to know about one required document. */
export type DocumentState =
  | { kind: 'missing' }
  | { kind: 'pending'; document: DriverDocument }
  | { kind: 'rejected'; document: DriverDocument; reason: string }
  | { kind: 'approved'; document: DriverDocument; daysLeft: number | null }
  | { kind: 'expiring'; document: DriverDocument; daysLeft: number; renewal?: DriverDocument }
  | { kind: 'expired'; document: DriverDocument };

/** Whole days from `today` to an ISO date (YYYY-MM-DD). Negative once past. */
export function daysUntil(isoDate: string, today: Date = new Date()): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  const target = Date.UTC(y!, m! - 1, d!);
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target - start) / 86_400_000);
}

function isValid(doc: DriverDocument, today: Date) {
  return doc.status === 'approved' && (doc.expires_on === null || daysUntil(doc.expires_on, today) >= 0);
}

/**
 * Same rules as compute_driver_compliance in the database: an approved,
 * in-date document counts even when a newer upload is waiting for review.
 * `docs` may hold every upload of this type, in any order.
 */
export function documentState(docs: DriverDocument[], today: Date = new Date()): DocumentState {
  const sorted = [...docs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const latest = sorted[0];
  if (!latest) return { kind: 'missing' };

  const valid = sorted.find((d) => isValid(d, today));
  if (valid) {
    const daysLeft = valid.expires_on ? daysUntil(valid.expires_on, today) : null;
    const renewal = latest !== valid && latest.status === 'pending' ? latest : undefined;
    if (daysLeft !== null && daysLeft <= EXPIRING_SOON_DAYS) {
      return { kind: 'expiring', document: valid, daysLeft, renewal };
    }
    return { kind: 'approved', document: valid, daysLeft };
  }
  if (latest.status === 'pending') return { kind: 'pending', document: latest };
  if (latest.status === 'rejected') {
    return { kind: 'rejected', document: latest, reason: latest.rejection_reason ?? '' };
  }
  return { kind: 'expired', document: latest };
}

/** Overall status from per-document states, matching the database. */
export function complianceFromStates(states: DocumentState[]): ComplianceStatus {
  if (states.some((s) => s.kind === 'missing' || s.kind === 'rejected')) return 'incomplete';
  if (states.some((s) => s.kind === 'expired')) return 'expired';
  if (states.some((s) => s.kind === 'pending')) return 'pending_review';
  return 'approved';
}

export const COMPLIANCE_MESSAGES: Record<ComplianceStatus, string> = {
  incomplete: 'Upload the documents marked below before you can drive.',
  expired: 'A document has expired. Upload the renewed one to drive again.',
  pending_review: 'Thanks! We are checking your documents. This usually takes a day.',
  approved: 'You are approved to drive.',
};

/**
 * Reads a date typed by a driver: 31/01/2027, 31-01-2027, 31.01.2027 or
 * 2027-01-31. Returns ISO YYYY-MM-DD, or null if it isn't a real date.
 */
export function parseTypedDate(input: string): string | null {
  const s = input.trim();
  let y: number, m: number, d: number;
  let match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else if ((match = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)))
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}
