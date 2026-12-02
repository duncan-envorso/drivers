import type { DocumentState } from '@drivers/shared';
import type { Tone } from '@/components/ui';
import type { Copy } from './copy';

export function stateLabel(s: DocumentState, c: Copy): { text: string; tone: Tone } {
  switch (s.kind) {
    case 'missing':
      return { text: c.stateMissing, tone: 'warn' };
    case 'pending':
      return { text: c.statePending, tone: 'info' };
    case 'rejected':
      return { text: c.stateRejected, tone: 'bad' };
    case 'approved':
      return { text: c.stateApproved, tone: 'ok' };
    case 'expiring':
      return s.renewal ? { text: c.stateRenewal, tone: 'info' } : { text: c.stateExpiring(s.daysLeft), tone: 'warn' };
    case 'expired':
      return { text: c.stateExpired, tone: 'bad' };
  }
}
