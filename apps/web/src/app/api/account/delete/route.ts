import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/http';
import { createServiceClient } from '@/lib/supabase/service';

const BUCKET = 'driver-documents';

// "Delete my account" in both apps. Apple requires it (App Store guideline
// 5.1.1(v)). The app sends its own access token, so people can only delete
// themselves.
export async function POST(request: Request) {
  try {
    const token = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!token) return NextResponse.json({ error: 'signed_out', message: 'Sign in again.' }, { status: 401 });
    const db = createServiceClient();
    const { data: auth, error: authError } = await db.auth.getUser(token);
    if (authError || !auth.user) {
      return NextResponse.json({ error: 'signed_out', message: 'Sign in again.' }, { status: 401 });
    }
    const userId = auth.user.id;

    // Document files go after the database rows, which hold their paths.
    const { data: docs, error: docsError } = await db.from('driver_documents').select('file_path').eq('driver_id', userId);
    if (docsError) throw docsError;

    const { error } = await db.rpc('delete_account', { p_user: userId });
    if (error) {
      // The function says why in "code: message".
      const match = /^(account_[a-z_]+): (.+)$/.exec(error.message);
      if (match) return NextResponse.json({ error: match[1], message: match[2] }, { status: 409 });
      throw error;
    }

    const paths = (docs ?? []).map((d) => d.file_path as string);
    if (paths.length > 0) {
      const { error: storageError } = await db.storage.from(BUCKET).remove(paths);
      // The account is already gone; leave the files for a person to clear up.
      if (storageError) console.error(`Account ${userId} deleted, but not its document files`, storageError);
    }
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return errorResponse(err);
  }
}
