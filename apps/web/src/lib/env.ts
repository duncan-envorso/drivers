import { normalisePhone } from '@drivers/shared';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

export const env = {
  supabaseUrl: () => required('NEXT_PUBLIC_SUPABASE_URL'),
  supabaseAnonKey: () => required('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
  supabaseServiceRoleKey: () => required('SUPABASE_SERVICE_ROLE_KEY'),
  whatsAppBusinessNumber: () => required('WHATSAPP_BUSINESS_NUMBER'),
  whatsAppAppSecret: () => required('WHATSAPP_APP_SECRET'),
  whatsAppVerifyToken: () => required('WHATSAPP_VERIFY_TOKEN'),
  // Optional: when both are set, the server replies on WhatsApp to confirm.
  whatsAppAccessToken: () => process.env.WHATSAPP_ACCESS_TOKEN,
  whatsAppPhoneNumberId: () => process.env.WHATSAPP_PHONE_NUMBER_ID,
  cronSecret: () => required('CRON_SECRET'),
  // The database sends this with each "trip changed" call to /api/whatsapp/trip-events.
  whatsAppHookSecret: () => process.env.WHATSAPP_HOOK_SECRET || null,
  // Signs tracking links. Falls back to the WhatsApp app secret, which is server-only too.
  trackingSecret: () => process.env.TRACKING_LINK_SECRET || required('WHATSAPP_APP_SECRET'),
  // The dashboard's public address, for links sent to riders, e.g. https://drivers-blue.vercel.app.
  // Without it the address the request came in on is used.
  publicSiteUrl: () => process.env.PUBLIC_SITE_URL || null,
  // Supabase needs an email to issue a session. Drivers never see it and no
  // mail is sent to it.
  // Sign-in for Apple's reviewers, who can't send the WhatsApp message: numbers
  // (comma separated) that may sign in with APP_REVIEW_CODE instead. Off unless
  // both are set; the code must be at least 8 characters.
  appReview: () => {
    const code = process.env.APP_REVIEW_CODE?.trim() ?? '';
    const phones = (process.env.APP_REVIEW_PHONES ?? '')
      .split(',')
      .map((p) => normalisePhone(p.trim()))
      .filter((p): p is string => !!p);
    return code.length >= 8 && phones.length > 0 ? { phones, code } : null;
  },
  phoneLoginEmailDomain: () => process.env.PHONE_LOGIN_EMAIL_DOMAIN || 'phone.invalid',
};
