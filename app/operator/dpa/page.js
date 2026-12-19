export const metadata = {
  title: 'Data Processing Agreement | Munchr for Operators',
  description: 'How Munchr processes operator data as a service provider: roles, security, subprocessors, retention, and breach notification.',
};


export default function OperatorDpaPage() {
  return (
    <div className="mn-doc">
      <h1>Data Processing Agreement</h1>
      <p className="mn-doc-date">Summary for review · Last updated: June 2026 · <a href="mailto:privacy@munchr.app">privacy@munchr.app</a></p>

      <p>
        This summarizes how Munchr (&quot;Processor&quot;) processes data on behalf of an operator customer
        (&quot;Controller&quot;). A countersigned copy is available for your records — request one at{' '}
        <a href="mailto:privacy@munchr.app">privacy@munchr.app</a>.
      </p>

      <h2>Roles &amp; instructions</h2>
      <p>You are the controller; Munchr is the processor. We process your data only on your documented instructions
        and to provide the Service — not for our own purposes (except aggregated, de-identified analytics that cannot
        identify you, your locations, or any individual).</p>

      <h2>Data &amp; subjects</h2>
      <table>
        <tbody>
          <tr><td>Operator account data</td><td>Authorized-user email, login metadata</td></tr>
          <tr><td>Catalog &amp; inventory</td><td>Machines, locations, products, availability, prices</td></tr>
          <tr><td>Sales data (optional)</td><td>Transaction quantities, prices, timestamps via CSV/Nayax</td></tr>
          <tr><td>Consumer interactions</td><td><strong>Anonymous</strong> search/tap events keyed by a random session ID — no PII</td></tr>
        </tbody>
      </table>

      <h2>Security measures</h2>
      <p>Row-level security and per-operator isolation; managed authentication with hashed passwords; TLS in transit and encryption
        at rest; input validation, rate limiting, and hardened headers; secrets kept server-side; and integration-import
        history for traceability. Full detail on our <a href="/operator/trust">Trust &amp; Security</a> page.</p>

      <h2>Subprocessors</h2>
      <p>Supabase (managed database + authentication, USA), Vercel (hosting, USA), and Nayax (telemetry source, only if
        you connect it). We give reasonable notice of changes and remain responsible for their compliance.</p>

      <h2>Retention &amp; deletion</h2>
      <p>We retain your data for the term of our agreement and, on termination, return or delete it within 30 days on
        request (except where retention is legally required). You may request deletion of specified data at any time
        via <a href="mailto:privacy@munchr.app">privacy@munchr.app</a>.</p>

      <h2>Breach notification</h2>
      <p>We notify affected customers without undue delay and within 72 hours of confirming a breach affecting your
        data, and cooperate on remediation.</p>

      <h2>Audit</h2>
      <p>On reasonable request (up to once per year, absent a breach), we provide our then-current security
        documentation and any certifications once obtained.</p>
    </div>
  );
}
