import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import { createAnonClient, createServiceClient } from '@/lib/supabase/service';
import type { PhoneAuthStore, Session, Verification } from '@/lib/phone-auth';

export function supabasePhoneAuthStore(
  db: SupabaseClient = createServiceClient(),
  anon: SupabaseClient = createAnonClient(),
): PhoneAuthStore {
  return {
    async countRecentStarts(phone, since) {
      const { count, error } = await db
        .from('phone_verifications')
        .select('id', { count: 'exact', head: true })
        .eq('phone', phone)
        .gte('created_at', since.toISOString());
      if (error) throw error;
      return count ?? 0;
    },

    async insertVerification(v) {
      const { data, error } = await db.from('phone_verifications').insert(v).select('id').single();
      if (error) throw error;
      return data.id as string;
    },

    async getVerification(id) {
      const { data, error } = await db.from('phone_verifications').select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      return data as Verification | null;
    },

    async confirm(phone, code, now) {
      const { data, error } = await db
        .from('phone_verifications')
        .update({ confirmed_at: now.toISOString() })
        .eq('phone', phone)
        .eq('code', code)
        .is('confirmed_at', null)
        .gt('expires_at', now.toISOString())
        .select('id');
      if (error) throw error;
      return data.length;
    },

    async consume(id, now) {
      const { data, error } = await db
        .from('phone_verifications')
        .update({ consumed_at: now.toISOString() })
        .eq('id', id)
        .is('consumed_at', null)
        .select('id');
      if (error) throw error;
      return data.length === 1;
    },

    async sessionForPhone(phone) {
      const email = await ensureUser(db, phone);
      const { data: link, error: linkError } = await db.auth.admin.generateLink({ type: 'magiclink', email });
      if (linkError) throw linkError;
      const { data, error } = await anon.auth.verifyOtp({
        type: 'email',
        token_hash: link.properties.hashed_token,
      });
      if (error || !data.session) throw error ?? new Error('No session returned');
      const { access_token, refresh_token, expires_in } = data.session;
      return { access_token, refresh_token, expires_in } satisfies Session;
    },
  };
}

/** Finds or creates the auth user for a verified phone and returns their sign-in email. */
async function ensureUser(db: SupabaseClient, phone: string): Promise<string> {
  const syntheticEmail = `${phone.replace(/\D/g, '')}@${env.phoneLoginEmailDomain()}`;

  const { data: profile, error } = await db.from('profiles').select('id').eq('phone', phone).maybeSingle();
  if (error) throw error;

  if (!profile) {
    const { error: createError } = await db.auth.admin.createUser({
      phone,
      phone_confirm: true,
      email: syntheticEmail,
      email_confirm: true,
    });
    // A parallel request may have created the user first; that's fine.
    if (createError && !/already/i.test(createError.message)) throw createError;
    return syntheticEmail;
  }

  const { data: existing, error: getError } = await db.auth.admin.getUserById(profile.id);
  if (getError) throw getError;
  if (existing.user.email) return existing.user.email;

  const { error: updateError } = await db.auth.admin.updateUserById(profile.id, {
    email: syntheticEmail,
    email_confirm: true,
  });
  if (updateError) throw updateError;
  return syntheticEmail;
}
