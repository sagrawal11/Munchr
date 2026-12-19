'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { supabase } from '../../lib/supabase';
import Icon from './Icon';

export const isOperatorPath = (pathname) => pathname.startsWith('/operator') || pathname === '/demo';

// Whether an operator is signed in, kept current. Only operator pages pass enabled, so the anonymous student app never
// touches Supabase auth.
export function useSignedIn(enabled) {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    supabase.auth.getSession().then(({ data }) => { if (active) setSignedIn(!!data?.session); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => { if (active) setSignedIn(!!session); });
    return () => { active = false; sub?.subscription?.unsubscribe(); };
  }, [enabled]);
  return signedIn;
}

// The finder (/) draws its own header. Operator pages and /demo get the charcoal bar, every other page the cream one
// (styles in src/styles/pages.css).
export default function Hero() {
  const pathname = usePathname() || '';
  const router = useRouter();
  const operator = isOperatorPath(pathname);
  const signedIn = useSignedIn(operator);
  if (pathname === '/') return null;

  if (operator) {
    const demo = pathname === '/demo';
    const signOut = async () => { await supabase.auth.signOut(); router.push('/operator/login'); };
    return (
      <header className="op-top">
        <Link href={demo ? '/operator/about' : '/operator'} className="op-top-home" aria-label={demo ? 'About Munchr for operators' : 'Munchr dashboard'}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a small static wordmark; next/image adds nothing here */}
          <img src="/brand/munchr-wordmark-white.png" alt="" width="500" height="116" fetchPriority="high" />
        </Link>
        <span className="op-top-label">{demo ? 'Sample dashboard' : 'Operators'}</span>
        {signedIn && !demo && <button type="button" className="op-signout" onClick={signOut}>Sign out</button>}
      </header>
    );
  }

  return (
    <header className="mn-top">
      <Link href="/" className="mn-top-home" aria-label="Munchr home">
        {/* eslint-disable-next-line @next/next/no-img-element -- a small static wordmark; next/image adds nothing here */}
        <img src="/brand/munchr-wordmark-dark.png" alt="" width="500" height="116" fetchPriority="high" />
      </Link>
      <Link href="/" className="mn-secondary"><Icon name="search" size={18} /> Find snacks</Link>
    </header>
  );
}
