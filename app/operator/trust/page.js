export const metadata = {
  title: 'Trust & Security | Munchr for Operators',
  description: 'How Munchr secures operator data: privacy-by-design, row-level security, per-operator isolation, encryption, and an honest compliance roadmap.',
};


export default function OperatorTrustPage() {
  return (
    <div className="mn-doc">
      <h1>Trust &amp; Security</h1>
      <p className="mn-doc-date">Last updated: June 2026 · Questions: <a href="mailto:security@munchr.app">security@munchr.app</a></p>

      <p>
        Munchr is built with privacy and security in mind. We don&apos;t ask students for names, emails, accounts or
        student IDs, we keep each operator&apos;s data separate, and the database enforces access with row-level
        security. We test these controls with automated tests and an internal security review. This page covers what
        we have today and what&apos;s still on the roadmap.
      </p>

      <h2>Data we handle</h2>
      <ul>
        <li><strong>No student accounts.</strong> Student searches are keyed to a random, per-session ID, and we never ask for names, emails, accounts or student IDs. Exact location, if shared, stays in the browser; only approximate context, like the nearest building, is sent with a search.</li>
        <li><strong>Your operator data is yours.</strong> Catalog, inventory, and optional sales data are used only to deliver your analytics.</li>
        <li><strong>Per-operator isolation.</strong> Row-level security is designed to keep each operator&apos;s data visible only to that operator.</li>
        <li><strong>Integration credentials</strong> (e.g., a Nayax token) are handled server-side and scoped to your organization.</li>
      </ul>

      <h2>How we protect it</h2>
      <div className="op-note">
        <ul>
          <li><strong>Access control:</strong> PostgreSQL row-level security on every table; operator allowlist; per-operator isolation.</li>
          <li><strong>Authentication:</strong> managed auth with salted and hashed passwords.</li>
          <li><strong>Encryption:</strong> HTTPS/TLS in transit (HSTS enforced); encryption at rest via our managed database provider.</li>
          <li><strong>Application hardening:</strong> input validation and allowlists, rate limiting, and hardened HTTP security headers (CSP, X-Frame-Options, and more).</li>
          <li><strong>Secrets:</strong> never committed to source control; privileged keys live only in server-side environment variables.</li>
          <li><strong>Integration history:</strong> every data import is recorded with counts for traceability.</li>
        </ul>
      </div>

      <h2>Infrastructure &amp; subprocessors</h2>
      <p>
        Munchr runs on <strong>Supabase</strong> (managed Postgres + authentication) and <strong>Vercel</strong>
        (application hosting). If you connect <strong>Nayax</strong>, it acts as a data
        source for your telemetry. These are our subprocessors; details are in our Data Processing Agreement.
      </p>

      <h2>Compliance status</h2>
      <p><strong>In place today:</strong> privacy by design, row-level security, an internal security review with no
        open critical or high findings, and a documented threat model.</p>
      <p><strong>On the roadmap (planned, not yet obtained):</strong> multi-factor authentication, SOC 2 Type II, an independent penetration test,
        globally-durable rate limiting, nonce-based CSP, HTTP-only cookie sessions, and expanded operator-action
        audit logging. We&apos;re happy to share our
        security &amp; compliance roadmap and internal audit summary under NDA.</p>

      <h2>Data processing &amp; your rights</h2>
      <p>
        We act as a data processor for the operator data you entrust to us. We return or delete your data on request
        after termination, support data-deletion requests, and notify you promptly in the unlikely event of a breach.
        Request our <strong>Data Processing Agreement</strong> or <strong>Security Overview</strong> at{' '}
        <a href="mailto:security@munchr.app">security@munchr.app</a>. See also our{' '}
        <a href="/operator/privacy">Privacy Policy</a> and <a href="/operator/terms">Terms of Service</a>.
      </p>

      <h2>Responsible disclosure</h2>
      <p className="mn-doc-note">
        Found a vulnerability? Email <a href="mailto:security@munchr.app">security@munchr.app</a> with details and
        steps to reproduce. We&apos;ll get back to you as soon as we can, and we ask that you not disclose it publicly
        until we&apos;ve had a chance to fix it.
      </p>
    </div>
  );
}
