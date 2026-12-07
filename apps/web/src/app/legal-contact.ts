import { env } from '@/lib/env';

/** The WhatsApp business number as a wa.me link and as people read it. */
export function whatsAppContact(): { href: string; label: string } | null {
  try {
    const digits = env.whatsAppBusinessNumber().replace(/\D/g, '');
    return digits ? { href: `https://wa.me/${digits}`, label: `+${digits}` } : null;
  } catch {
    return null;
  }
}
