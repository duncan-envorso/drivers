import { NextResponse } from 'next/server';
import { env } from '@/lib/env';
import { errorResponse, readJson } from '@/lib/http';
import { start } from '@/lib/phone-auth';
import { supabasePhoneAuthStore } from '@/lib/phone-auth-store';

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const result = await start(
      supabasePhoneAuthStore(),
      body.phone,
      env.whatsAppBusinessNumber(),
      new Date(),
      body.app,
      env.appReview(),
    );
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
