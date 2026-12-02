import type { DocumentState } from '@drivers/shared';
import type { Tone } from '@/components/ui';

export function stateLabel(s: DocumentState): { text: string; tone: Tone } {
  switch (s.kind) {
    case 'missing':
      return { text: 'Upload needed', tone: 'warn' };
    case 'pending':
      return { text: 'Being checked', tone: 'info' };
    case 'rejected':
      return { text: 'Upload again', tone: 'bad' };
    case 'approved':
      return { text: 'Approved', tone: 'ok' };
    case 'expiring':
      return {
        text: s.renewal ? 'Renewal being checked' : `Expires in ${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'}`,
        tone: s.renewal ? 'info' : 'warn',
      };
    case 'expired':
      return { text: 'Expired', tone: 'bad' };
  }
}
