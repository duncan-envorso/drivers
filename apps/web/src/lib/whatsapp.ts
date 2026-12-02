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
 * Replies inside the 24-hour window the person opened by messaging us.
 * Service replies like these are free.
 */
export async function sendText(
  to: string,
  body: string,
  opts: { accessToken: string; phoneNumberId: string },
): Promise<void> {
  await sendMessage(to, { type: 'text', text: { body, preview_url: false } }, opts);
}

/** Sends one Cloud API message. Returns false (and logs why) when Meta refuses it. */
export async function sendMessage(
  to: string,
  message: Record<string, unknown>,
  opts: { accessToken: string; phoneNumberId: string },
): Promise<boolean> {
  const res = await fetch(`https://graph.facebook.com/v21.0/${opts.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${opts.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, ...message }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    console.error('WhatsApp reply failed', res.status, await res.text().catch(() => ''));
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Everything a rider can send the ride chat
// ---------------------------------------------------------------------------

export type IncomingContent =
  | { type: 'text'; text: string }
  | { type: 'location'; lat: number; lng: number; name: string | null; address: string | null }
  /** A tap on a reply button or a list row. */
  | { type: 'reply'; id: string; title: string }
  /** A photo, voice note, sticker and so on. */
  | { type: 'other' };

export interface IncomingMessage {
  id: string;
  from: string;
  /** The name on the sender's WhatsApp profile, when Meta sends it. */
  profileName: string | null;
  content: IncomingContent;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Every message in a WhatsApp Cloud API webhook payload, in order. Delivery receipts are skipped. */
export function incomingMessages(payload: unknown): IncomingMessage[] {
  const out: IncomingMessage[] = [];
  const entries = (payload as { entry?: unknown[] })?.entry;
  if (!Array.isArray(entries)) return out;
  for (const entry of entries) {
    const changes = (entry as { changes?: unknown[] })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = (change as { value?: { messages?: unknown[]; contacts?: unknown[] } })?.value;
      if (!Array.isArray(value?.messages)) continue;
      const names = new Map<string, string>();
      for (const c of Array.isArray(value.contacts) ? value.contacts : []) {
        const contact = c as { wa_id?: unknown; profile?: { name?: unknown } };
        const waId = str(contact.wa_id);
        const name = str(contact.profile?.name);
        if (waId && name) names.set(waId, name);
      }
      for (const m of value.messages) {
        const msg = m as {
          id?: unknown;
          from?: unknown;
          type?: unknown;
          text?: { body?: unknown };
          location?: { latitude?: unknown; longitude?: unknown; name?: unknown; address?: unknown };
          interactive?: {
            type?: unknown;
            button_reply?: { id?: unknown; title?: unknown };
            list_reply?: { id?: unknown; title?: unknown };
          };
          button?: { payload?: unknown; text?: unknown };
        };
        const from = str(msg.from);
        if (!from) continue;
        let content: IncomingContent = { type: 'other' };
        if (msg.type === 'text' && typeof msg.text?.body === 'string') {
          content = { type: 'text', text: msg.text.body };
        } else if (msg.type === 'location') {
          const lat = Number(msg.location?.latitude);
          const lng = Number(msg.location?.longitude);
          if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
            content = { type: 'location', lat, lng, name: str(msg.location?.name), address: str(msg.location?.address) };
          }
        } else if (msg.type === 'interactive') {
          const reply = msg.interactive?.button_reply ?? msg.interactive?.list_reply;
          const id = str(reply?.id);
          if (id) content = { type: 'reply', id, title: str(reply?.title) ?? '' };
        }
        out.push({
          id: str(msg.id) ?? `${from}:${out.length}:${Date.now()}`,
          from,
          profileName: names.get(from) ?? null,
          content,
        });
      }
    }
  }
  return out;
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
