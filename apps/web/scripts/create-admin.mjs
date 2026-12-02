// Creates a dashboard admin.  pnpm --filter web create-admin you@example.org a-password
import { createClient } from '@supabase/supabase-js';
import { loadEnv } from './local-env.mjs';

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error('Usage: pnpm --filter web create-admin <email> <password>');
  process.exit(1);
}
const env = loadEnv();
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
if (error) throw error;
const { error: e2 } = await db.from('profiles').update({ is_admin: true }).eq('id', data.user.id);
if (e2) throw e2;
console.log(`Admin ${email} created. Sign in at http://localhost:3000/login`);
