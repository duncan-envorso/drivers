'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

async function review(formData: FormData, approve: boolean) {
  const driverId = String(formData.get('driverId') ?? '');
  const documentId = String(formData.get('documentId') ?? '');
  const expiresOn = String(formData.get('expiresOn') ?? '') || null;
  const reason = String(formData.get('reason') ?? '') || null;

  const supabase = await createClient();
  const { error } = await supabase.rpc('review_document', {
    p_document_id: documentId,
    p_approve: approve,
    p_expires_on: approve ? expiresOn : null,
    p_reason: approve ? null : reason,
  });

  revalidatePath(`/drivers/${driverId}`);
  revalidatePath('/drivers');
  if (error) redirect(`/drivers/${driverId}?error=${encodeURIComponent(error.message)}`);
  redirect(`/drivers/${driverId}`);
}

export async function approveDocument(formData: FormData) {
  await review(formData, true);
}

export async function rejectDocument(formData: FormData) {
  await review(formData, false);
}
