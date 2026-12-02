import { createHmac, timingSafeEqual } from 'node:crypto';

/** Checks Meta's X-Hub-Signature-256 header against the raw request body. */
export function verifySignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody, 'utf8').digest();
  let given: Buffer;
  try {
    given = Buffer.from(header.slice('sha256='.length), 'hex');
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export interface IncomingText {
  from: string;
  body: string;
}

/** Pulls text messages out of a WhatsApp Cloud API webhook payload. */
export function textMessages(payload: unknown): IncomingText[] {
  const out: IncomingText[] = [];
  const entries = (payload as { entry?: unknown[] })?.entry;
  if (!Array.isArray(entries)) return out;
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown[] })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const messages = (change as { value?: { messages?: unknown[] } })?.value?.messages;
      if (!Array.isArray(messages)) continue;
      for (const m of messages) {
        const msg = m as { type?: string; from?: string; text?: { body?: string } };
        if (msg.type === 'text' && typeof msg.from === 'string' && typeof msg.text?.body === 'string') {
          out.push({ from: msg.from, body: msg.text.body });
        }
      }
    }
  }
  return out;
}

/**
 * Replies inside the 24-hour window the driver opened by messaging us. These
 * service replies are free for the first 1,000 a month.
 */
export async function sendText(
  to: string,
  body: string,
  opts: { accessToken: string; phoneNumberId: string },
): Promise<void> {
  const res = await fetch(`https://graph.facebook.com/v21.0/${opts.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body } }),
  });
  if (!res.ok) {
    console.error('WhatsApp reply failed', res.status, await res.text().catch(() => ''));
  }
}

/**
 * The reply once a sign-in code checks out: the Hamba welcome in English and
 * Afrikaans (we don't know the person's language yet), with the safety line
 * from the brand guide. isiXhosa copy needs a first-language writer, so only
 * the greeting the brand guide gives is used.
 */
export const SIGNED_IN_REPLY = [
  'You’re in. Welcome to Hamba. Go back to the app to carry on.',
  'Jy’s in. Welkom by Hamba! Gaan terug na die app. · Wamkelekile!',
  '',
  'Hamba will never phone you to ask for a code. If someone does, it isn’t us.',
].join('\n');
