import { timingSafeEqual } from 'node:crypto';
import { NextResponse, after } from 'next/server';
import { env } from '@/lib/env';
import { sendTripEvents, siteOrigin } from '@/lib/ride-chat/server';
import { createServiceClient } from '@/lib/supabase/service';

/**
 * The database calls this (through pg_net) when a WhatsApp trip changes
 * status, and every 10 seconds while an update is still waiting. It sends the
 * rider what changed. The body is empty: the updates wait in the database.
 */
export const maxDuration = 60;

function authorised(request: Request): boolean {
  const secret = env.whatsAppHookSecret();
  const given = request.headers.get('authorization') ?? '';
  if (!secret) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!authorised(request)) return new Response('Unauthorized', { status: 401 });
  const accessToken = env.whatsAppAccessToken();
  const phoneNumberId = env.whatsAppPhoneNumberId();
  if (!accessToken || !phoneNumberId) {
    return NextResponse.json({ error: 'WhatsApp sending is not set up' }, { status: 503 });
  }
  const origin = siteOrigin(request);
  // Answer pg_net straight away; it only waits a few seconds.
  after(async () => {
    try {
      await sendTripEvents(createServiceClient(), { accessToken, phoneNumberId }, origin);
    } catch (err) {
      console.error('WhatsApp trip updates failed', err);
    }
  });
  return NextResponse.json({ ok: true }, { status: 202 });
}
