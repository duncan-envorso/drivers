import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Mark } from '@/components/brand';
import { NavLinks } from '@/components/nav-links';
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
        <div className="brand">
          <Mark size={40} />
          <span className="wordmark">hamba</span>
        </div>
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
        <div className="topbar-inner">
          <Link href="/drivers" className="brand" aria-label="Hamba admin home">
            <Mark size={34} />
            <span className="wordmark">hamba</span>
            <span className="tag">ADMIN</span>
          </Link>
          <NavLinks />
          <div className="who">
            <span className="muted small">{user.email}</span>
            <form action={signOut}>
              <button className="link" type="submit">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <div className="shell">{children}</div>
    </>
  );
}
