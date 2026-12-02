import { NextResponse } from 'next/server';
import { cleanSession, googlePlacePosition } from '@/lib/google-places';

/**
 * The position of a Google suggestion the rider picked:
 * GET /api/places/details?id=<Google place id>, with the same X-Search-Session
 * header as the searches, which closes Google's billing session.
 */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id');
  if (!id || !/^[A-Za-z0-9_-]{10,300}$/.test(id)) {
    return NextResponse.json({ error: 'Unknown place.' }, { status: 400 });
  }
  try {
    const position = await googlePlacePosition(id, cleanSession(request.headers.get('x-search-session')));
    if (!position) throw new Error('no position');
    return NextResponse.json(position, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('google place details failed', err);
    return NextResponse.json(
      { error: 'Couldn’t find that place on the map. Try another result, or tap the map.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
