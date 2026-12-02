import { NextResponse, after } from 'next/server';
import { extractCode } from '@drivers/shared';
import { env } from '@/lib/env';
import { confirmFromWhatsApp } from '@/lib/phone-auth';
import { supabasePhoneAuthStore } from '@/lib/phone-auth-store';
import { firstDelivery, runChat, siteOrigin } from '@/lib/ride-chat/server';
import { CHAT_COPY } from '@/lib/ride-chat/copy';
import { createServiceClient } from '@/lib/supabase/service';
import { SIGNED_IN_REPLY, incomingMessages, sendText, verifySignature } from '@/lib/whatsapp';

// Meta calls this once when the webhook is registered.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.get('hub.mode') === 'subscribe' && params.get('hub.verify_token') === env.whatsAppVerifyToken()) {
    return new Response(params.get('hub.challenge') ?? '', { status: 200 });
  }
  return new Response('Forbidden', { status: 403 });
}

// Looking up places and prices can take a few seconds; the work carries on
// after Meta has had its 200.
export const maxDuration = 60;

/** "DRIVE K7PQ2M" or "RIDE K7PQ2M": a sign-in code from one of the apps. */
const looksLikeSignIn = (text: string) => /^\s*(DRIVE|RIDE)\b/i.test(text) && extractCode(text) !== null;

export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifySignature(raw, request.headers.get('x-hub-signature-256'), env.whatsAppAppSecret())) {
    return new Response('Invalid signature', { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }

  const messages = incomingMessages(payload);
  if (messages.length === 0) return NextResponse.json({ ok: true });

  const store = supabasePhoneAuthStore();
  const accessToken = env.whatsAppAccessToken();
  const phoneNumberId = env.whatsAppPhoneNumberId();
  const sender = accessToken && phoneNumberId ? { accessToken, phoneNumberId } : null;
  const origin = siteOrigin(request);

  // Sign-in codes are confirmed before answering Meta, as before, so the app
  // that's waiting signs in as fast as it did.
  const forChat: typeof messages = [];
  for (const message of messages) {
    if (message.content.type !== 'text') {
      forChat.push(message);
      continue;
    }
    try {
      const confirmed = await confirmFromWhatsApp(store, message.from, message.content.text);
      if (confirmed) {
        if (sender) after(() => sendText(message.from, SIGNED_IN_REPLY, sender));
        continue;
      }
    } catch (err) {
      console.error('WhatsApp sign-in handling failed', err);
    }
    forChat.push(message);
  }

  // Everything else is the ride chat. It needs to send replies, so it's off
  // until the access token and phone number id are set.
  if (sender && forChat.length > 0) {
    after(async () => {
      const db = createServiceClient();
      for (const message of forChat) {
        try {
          if (!(await firstDelivery(db, message.id))) continue;
          if (message.content.type === 'text' && looksLikeSignIn(message.content.text)) {
            await sendText(message.from, `${CHAT_COPY.en.codeDidntWork}\n\n${CHAT_COPY.af.codeDidntWork}`, sender);
            continue;
          }
          await runChat(db, message, sender, origin);
        } catch (err) {
          console.error('WhatsApp chat failed', message.id, err);
        }
      }
    });
  }

  // Always 200 once the signature checks out, or Meta keeps retrying.
  return NextResponse.json({ ok: true });
}
