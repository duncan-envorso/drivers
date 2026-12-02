import { NextResponse } from 'next/server';
import { PhoneAuthError } from '@/lib/phone-auth';

export function errorResponse(err: unknown) {
  if (err instanceof PhoneAuthError) {
    return NextResponse.json({ error: err.code, message: err.message }, { status: err.status });
  }
  console.error(err);
  return NextResponse.json({ error: 'server_error', message: 'Something went wrong. Try again.' }, { status: 500 });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
