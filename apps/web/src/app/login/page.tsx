'use client';

import { useActionState } from 'react';
import { Mark } from '@/components/brand';
import { signIn } from './actions';

export default function LoginPage() {
  const [{ error, email }, action, pending] = useActionState(signIn, { error: null, email: '' });
  return (
    <main className="login">
      <div className="brand">
        <Mark size={48} />
        <span className="wordmark" style={{ fontSize: 40 }}>
          hamba
        </span>
        <span className="tag">ADMIN</span>
      </div>
      <h1>Sign in</h1>
      <p className="muted">Use your Hamba admin account.</p>
      <form action={action}>
        {error && <div className="error" role="alert">{error}</div>}
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" name="email" type="email" autoComplete="email" defaultValue={email} required />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
        </div>
        <button className="primary" type="submit" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}
