import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { signOut } from '../login/actions';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: isAdmin } = await supabase.rpc('is_admin');
  if (!isAdmin) {
    return (
      <main className="login">
        <h1>No admin access</h1>
        <p className="muted">
          {user.email} is signed in but isn&apos;t an admin. Ask an existing admin to grant access.
        </p>
        <form action={signOut}>
          <button type="submit">Sign out</button>
        </form>
      </main>
    );
  }

  return (
    <>
      <header className="topbar">
        <strong>Admin</strong>
        <nav>
          <Link href="/drivers">Drivers</Link>
          <Link href="/trips">Trips</Link>
          <Link href="/fares">Fares</Link>
          <span className="muted small">{user.email}</span>
          <form action={signOut}>
            <button className="link" type="submit">Sign out</button>
          </form>
        </nav>
      </header>
      <div className="shell">{children}</div>
    </>
  );
}
