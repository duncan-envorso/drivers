import {
  DOCUMENT_TYPES,
  documentState,
  type ComplianceStatus,
  type DocumentState,
  type DocumentType,
  type DriverDocument,
} from '@drivers/shared';

export interface DriverRow {
  user_id: string;
  compliance_status: ComplianceStatus;
  is_online: boolean;
  accepts_card: boolean;
  created_at: string;
  profiles: { full_name: string | null; phone: string | null } | null;
  vehicles: Vehicle | Vehicle[] | null;
  driver_documents: DriverDocument[];
}

export interface Vehicle {
  registration: string;
  make: string;
  model: string;
  colour: string | null;
  seats: number;
}

export const DRIVER_SELECT =
  'user_id, compliance_status, is_online, accepts_card, created_at, ' +
  'profiles(full_name, phone), vehicles(registration, make, model, colour, seats), driver_documents(*)';

export function vehicleOf(row: DriverRow): Vehicle | null {
  return Array.isArray(row.vehicles) ? (row.vehicles[0] ?? null) : row.vehicles;
}

export function statesByType(docs: DriverDocument[], today = new Date()) {
  const byType = new Map<DocumentType, DriverDocument[]>();
  for (const d of docs) byType.set(d.type, [...(byType.get(d.type) ?? []), d]);
  return DOCUMENT_TYPES.map((type) => ({
    type,
    uploads: (byType.get(type) ?? []).sort((a, b) => b.created_at.localeCompare(a.created_at)),
    state: documentState(byType.get(type) ?? [], today) as DocumentState,
  }));
}

export const COMPLIANCE_LABEL: Record<ComplianceStatus, string> = {
  incomplete: 'Incomplete',
  expired: 'Expired',
  pending_review: 'Needs review',
  approved: 'Approved',
};

export const COMPLIANCE_ADMIN_NOTE: Record<ComplianceStatus, string> = {
  incomplete: 'Blocked: a document is missing or was rejected.',
  expired: 'Blocked: an approved document has expired.',
  pending_review: 'Blocked until the documents below are reviewed.',
  approved: 'Can go online.',
};

export const STATE_LABEL: Record<DocumentState['kind'], string> = {
  missing: 'Missing',
  pending: 'Needs review',
  rejected: 'Rejected',
  approved: 'Approved',
  expiring: 'Expiring soon',
  expired: 'Expired',
};

export function formatDate(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-ZA', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Johannesburg',
  });
}
