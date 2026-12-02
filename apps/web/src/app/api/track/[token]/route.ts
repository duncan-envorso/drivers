import { NextResponse } from 'next/server';
import { trackView } from '@/lib/track-view';

/** The tracking page checks here every 10 seconds while the trip is on. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  try {
    const view = await trackView(token);
    if (!view) return NextResponse.json({ error: 'expired' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    return NextResponse.json(view, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('tracking view failed', err);
    return NextResponse.json({ error: 'server_error' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}
