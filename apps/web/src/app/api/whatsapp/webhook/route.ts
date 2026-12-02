import { NextResponse } from 'next/server';
import { env } from '@/lib/env';
import { confirmFromWhatsApp } from '@/lib/phone-auth';
import { supabasePhoneAuthStore } from '@/lib/phone-auth-store';
import { sendText, textMessages, verifySignature } from '@/lib/whatsapp';

// Meta calls this once when the webhook is registered.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.get('hub.mode') === 'subscribe' && params.get('hub.verify_token') === env.whatsAppVerifyToken()) {
    return new Response(params.get('hub.challenge') ?? '', { status: 200 });
  }
  return new Response('Forbidden', { status: 403 });
}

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

  const store = supabasePhoneAuthStore();
  const accessToken = env.whatsAppAccessToken();
  const phoneNumberId = env.whatsAppPhoneNumberId();

  for (const message of textMessages(payload)) {
    try {
      const confirmed = await confirmFromWhatsApp(store, message.from, message.body);
      if (confirmed && accessToken && phoneNumberId) {
        await sendText(message.from, 'Your number is confirmed. Go back to the driver app to continue.', {
          accessToken,
          phoneNumberId,
        });
      }
    } catch (err) {
      console.error('WhatsApp message handling failed', err);
    }
  }

  // Always 200 once the signature checks out, or Meta keeps retrying.
  return NextResponse.json({ ok: true });
}
