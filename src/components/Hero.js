'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Icon from './Icon';

// Student pages outside the finder get the Sunflower header (src/styles/pages.css); the finder (/) has its own.
export const STUDENT_PAGES = ['/about', '/privacy', '/terms', '/request'];

export default function Hero() {
  const pathname = usePathname();
  if (pathname === '/') return null;
  if (STUDENT_PAGES.includes(pathname)) {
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
  // The blue band on the operator pages and /demo until their redesign pass. Quicksand comes with it, so student
  // pages never fetch it.
  return (
    <div className="hero-section">
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      <link href="https://fonts.googleapis.com/css2?family=Quicksand:wght@300;400;500;600;700&display=swap" rel="stylesheet" />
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
