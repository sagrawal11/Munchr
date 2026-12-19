'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

// The blue logo band. The finder (/) has its own Sunflower header; other pages keep this until their redesign pass.
export default function Hero() {
  if (usePathname() === '/') return null;
  return (
    <div className="hero-section">
      <div className="container">
        <div className="hero-logo">
          <Link href="/">
            <img src="/munchrlogo.png" alt="Munchr Logo" className="hero-logo-image" width="500" height="116" fetchPriority="high" />
          </Link>
        </div>
        <p className="hero-description">Your Guide to Vending Machines on Campus</p>
      </div>
    </div>
  );
}
