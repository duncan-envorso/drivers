import { NextResponse } from 'next/server';
import { errorResponse, readJson } from '@/lib/http';
import { complete } from '@/lib/phone-auth';
import { supabasePhoneAuthStore } from '@/lib/phone-auth-store';

// The app polls this every few seconds until the driver has sent the WhatsApp message.
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const result = await complete(supabasePhoneAuthStore(), body.verificationId, body.secret);
    return NextResponse.json(result, { status: result.status === 'waiting' ? 202 : 200 });
  } catch (err) {
    return errorResponse(err);
  }
}
