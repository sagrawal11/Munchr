const path = require('path');

const isDev = process.env.NODE_ENV !== 'production';

// Content Security Policy scoped to what the app actually loads:
// - Leaflet map tiles (OpenStreetMap) + marker images (unpkg) → img-src https:; the field check's photo preview → blob:
// - Google Fonts (Quicksand) → style-src/font-src
// - Supabase REST/Realtime/Auth → connect-src https/wss *.supabase.co, plus the configured project origin
//   (a local, self-hosted or custom-domain Supabase is otherwise blocked in the browser)
// 'unsafe-inline' is required by Next's inline bootstrap; 'unsafe-eval' only in dev
// (webpack source maps). Tightening script-src to a nonce-based CSP is a tracked follow-up.
// Only the exact configured origin is added, never a wildcard.
const supabaseOrigin = (() => {
  try { return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin; } catch { return null; }
})();
const supabaseConnect = supabaseOrigin && !supabaseOrigin.endsWith('.supabase.co')
  ? ` ${supabaseOrigin} ${supabaseOrigin.replace(/^http/, 'ws')}` : '';

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  `connect-src 'self' https://*.supabase.co wss://*.supabase.co${supabaseConnect}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'geolocation=(self), camera=(), microphone=(), payment=()' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  outputFileTracingRoot: path.join(__dirname),
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

module.exports = nextConfig;
