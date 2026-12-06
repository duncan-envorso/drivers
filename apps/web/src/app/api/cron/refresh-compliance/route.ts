import { NextResponse } from 'next/server';
import { env } from '@/lib/env';
import { createServiceClient } from '@/lib/supabase/service';

// Daily (see vercel.json). Blocks drivers whose documents expired and takes
// them offline. Going online already checks today's date, so this keeps the
// stored status and the dashboard accurate. Also closes trip searches nobody
// is watching any more, deletes old location trails and old road distances.
export async function GET(request: Request) {
  if (request.headers.get('authorization') !== `Bearer ${env.cronSecret()}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  const db = createServiceClient();
  const { data, error } = await db.rpc('refresh_all_driver_compliance');
  if (error) {
    console.error(error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const { data: trips, error: tripsError } = await db.rpc('close_stale_trips');
  if (tripsError) {
    console.error(tripsError);
    return NextResponse.json({ changed: data, error: tripsError.message }, { status: 500 });
  }
  // Road distances older than 30 days are no longer used.
  const { error: roadsError } = await db.rpc('prune_road_distances');
  if (roadsError) console.error('pruning road distances failed', roadsError.message);
  return NextResponse.json({ changed: data, trips });
}
