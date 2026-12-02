import { NextResponse } from 'next/server';
import { env } from '@/lib/env';
import { createServiceClient } from '@/lib/supabase/service';

// Daily (see vercel.json). Blocks drivers whose documents expired and takes
// them offline. Going online already checks today's date, so this keeps the
// stored status and the dashboard accurate.
export async function GET(request: Request) {
  if (request.headers.get('authorization') !== `Bearer ${env.cronSecret()}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  const { data, error } = await createServiceClient().rpc('refresh_all_driver_compliance');
  if (error) {
    console.error(error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ changed: data });
}
