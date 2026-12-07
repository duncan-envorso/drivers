import { NextResponse } from 'next/server';
import { env } from '@/lib/env';
import { errorResponse, readJson } from '@/lib/http';
import { completeWithReviewCode } from '@/lib/phone-auth';
import { supabasePhoneAuthStore } from '@/lib/phone-auth-store';

// Apple's reviewers sign in to the review number with a code instead of WhatsApp.
export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const result = await completeWithReviewCode(
      supabasePhoneAuthStore(),
      env.appReview(),
      body.verificationId,
      body.secret,
      body.code,
    );
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
