'use client';

import { usePathname } from 'next/navigation';
import { isOperatorPath, useSignedIn } from './Hero';

// Operators and students care about different things, so the footer adapts to context.
// Every context links to both a Terms and a Privacy page (legal basics on every page).
const CONTACT = { href: 'mailto:hello@munchr.app', label: 'Contact' };

const CONSUMER_LINKS = [
  { href: '/about', label: 'About' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/terms', label: 'Terms' },
  CONTACT,
];

// Pre-login (prospects, login page): show the marketing About. Once an operator is logged
// in there's no need for it, so it's dropped from the authenticated set.
const OPERATOR_ABOUT = { href: '/operator/about', label: 'About' };
const OPERATOR_BASE = [
  { href: '/operator/privacy', label: 'Privacy' },
  { href: '/operator/terms', label: 'Terms' },
  { href: '/operator/trust', label: <>Trust<span className="footer-long"> &amp; Security</span></> },
  { href: '/operator/dpa', label: 'DPA' },
  CONTACT,
];

function Footer() {
  const year = new Date().getFullYear();
  const pathname = usePathname() || '';
  const isOperator = isOperatorPath(pathname);
  // Only the operator side cares about auth state; the student app is fully anonymous.
  const authed = useSignedIn(isOperator);

  let links;
  if (!isOperator) {
    links = CONSUMER_LINKS;
  } else {
    links = authed ? OPERATOR_BASE : [OPERATOR_ABOUT, ...OPERATOR_BASE];
  }

  const tagline = isOperator ? 'Demand intelligence for vending' : 'Find vending machines on campus';

  return (
    <footer className="mn-footer">
      <nav className="footer-links" aria-label="Footer">
        {links.map((l) => (
          <a key={l.href} href={l.href}>{l.label}</a>
        ))}
      </nav>
      <p className="footer-note">© {year} Munchr<span className="footer-tagline"> · {tagline}</span></p>
    </footer>
  );
}

export default Footer;
