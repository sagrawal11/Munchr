'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';

export default function OperatorLogin() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    const { error: authError } = await supabase.auth.signInWithPassword({ email, password });

    if (authError) {
      // Generic message: don't echo provider errors that can distinguish account states
      // (account enumeration). Full detail is available in Supabase's auth logs. A network failure says
      // nothing about the account, so it gets its own message instead of a misleading "wrong password".
      setError(authError.name === 'AuthRetryableFetchError'
        ? "Couldn't reach the sign-in service. Check your connection and try again."
        : 'Invalid email or password.');
      setLoading(false);
    } else {
      router.push('/operator');
    }
  };

  return (
    <div className="op-login">
      <div className="op-login-card">
        <h1>Operator sign in</h1>
        <p>Sign in to see your demand dashboard.</p>
        <form onSubmit={handleLogin}>
          <label htmlFor="login-email">Email</label>
          <input id="login-email" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required
            placeholder="operator@example.com" aria-describedby={error ? 'login-error' : undefined} />
          <label htmlFor="login-password">Password</label>
          <input id="login-password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required
            placeholder="••••••••" aria-describedby={error ? 'login-error' : undefined} />
          {error && <p id="login-error" className="op-login-error" role="alert">{error}</p>}
          <button type="submit" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </div>
    </div>
  );
}
