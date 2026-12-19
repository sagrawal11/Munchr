'use client';

// Q03: health signals, so a broken feed or lost data is noticed before anyone acts on it. Founder-facing.
// ponytail: any signed-in operator of the org can open it; gate to a founder role once outside operators join.
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { fetchReportEvents, formatRate } from '../../../lib/demandReport';
import { computeHealth, HEALTH_LIMITS } from '../../../lib/health';
import '../operator.css';
import '../sources/sources.css';
import OperatorNav, { ViewStatus, useNow } from '../../../src/components/OperatorNav';
import { resolveOperatorOrg } from '../../../lib/org';
import { viewState } from '../../../lib/operatorView';

const PERIODS = [1, 7, 30];
const STATUS = { ok: 'OK', watch: 'Watch', act: 'Act now', insufficient: 'Not enough data' };
const Status = ({ s }) => <span className={`health-${s}`}>{STATUS[s]}</span>;
const limits = (k, pct = true) => {
  const [w, a] = HEALTH_LIMITS[k];
  return pct ? `watch above ${w * 100}%, act above ${a * 100}%` : `watch above ${w}, act above ${a}`;
};
const hrs = (h) => (h == null ? '—' : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`);

export default function HealthPage() {
  const router = useRouter();
  const [session, setSession] = useState(null);
  const [period, setPeriod] = useState(7);
  const [state, setState] = useState({ loading: true });
  const [org, setOrg] = useState(null);
  const [tries, setTries] = useState(0);
  const now = useNow();

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) { router.replace('/operator/login'); return; }
      setSession(session);
      resolveOperatorOrg(supabase).then(setOrg);
    });
  }, [router]);
  // A member of no organization reads nothing: RLS would return zero rows and pass for a quiet week.
  const allowed = org && (org.status === 'ok' || org.status === 'legacy');
  const signedIn = !!session;
  const retry = () => (org?.status === 'error' ? resolveOperatorOrg(supabase).then(setOrg) : setTries(n => n + 1));

  useEffect(() => {
    if (!signedIn || !allowed) return;
    let cancelled = false;
    setState({ loading: true });
    const since = new Date(Date.now() - period * 86400000).toISOString();
    // ponytail: newest 1,000 stock rows in the period, and only those count toward conflicts; page through them if a
    // pilot ever receives more, or if evidence that never expires matters from before the period.
    Promise.all([
      fetchReportEvents(supabase, { since }),
      supabase.from('observations')
        .select('machine_id,product_id,kind,source,observed_at,received_at,expires_at,remaining_count,moderation_state,superseded_by')
        .neq('source', 'backfill').gte('received_at', since).order('received_at', { ascending: false }).limit(1000),
      fetch('/api/machines').then(r => r.json()).catch(() => ({})),
    ]).then(([ev, ob, cat]) => {
      if (cancelled) return;
      if (ev.error || ob.error || !Array.isArray(cat.machines)) { setState({ error: true }); return; }
      // A part-read counts as an error here: a gap in events would read as a drop in traffic.
      setState({ health: computeHealth({ events: ev.data, observations: ob.data, machines: cat.machines, now: Date.now() }), capped: ob.data.length === 1000, at: Date.now() });
    });
    return () => { cancelled = true; };
  }, [signedIn, allowed, period, tries]);

  if (!session) return <div className="stats-loading">Loading…</div>;
  const view = viewState({ org, loading: state.loading, error: state.error, data: state.health, fetchedAt: state.at, now });
  const h = ['loading', 'denied', 'error'].includes(view) ? null : state.health;

  return (
    <div className="operator-dashboard">
      <OperatorNav current="/operator/health" />
      <div className="operator-header">
        <div>
          <h1>Health</h1>
          <p className="operator-subtitle">Signs of lost data or a misbehaving feed · last {period === 1 ? 'day' : `${period} days`}</p>
        </div>
        <div className="operator-header-right">
          <select value={period} onChange={e => setPeriod(Number(e.target.value))} aria-label="Period" className="sources-period">
            {PERIODS.map(p => <option key={p} value={p}>{p === 1 ? '1 day' : `${p} days`}</option>)}
          </select>
        </div>
      </div>

      <ViewStatus state={view} what="events, stock rows or catalog" fetchedAt={state.at} now={now} onRetry={retry} />
      {h && (
        <>
          <div className="analytics-card span-2">
            <h2>Signals</h2>
            <div className="sources-scroll" tabIndex={0} role="region" aria-label="Signals table (scrolls sideways)">
              <table className="sources-table health-table">
                <caption className="sources-caption">Health signals</caption>
                <thead>
                  <tr><th scope="col">Signal</th><th scope="col">Status</th><th scope="col">Now</th><th scope="col">What to do</th></tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Lost events</th><td><Status s={h.lostEvents.status} /></td>
                    <td>{formatRate(h.lostEvents.rate)}{h.lostEvents.linked > 0 && ` (${h.lostEvents.orphans} of ${h.lostEvents.linked} taps had no search)`}</td>
                    <td>Sends are failing or blocked. Check the host&apos;s logs for errors from /api/track. {limits('lostEvents')}.</td>
                  </tr>
                  <tr>
                    <th scope="row">Duplicate events</th><td><Status s={h.duplicates.status} /></td>
                    <td>{formatRate(h.duplicates.rate)}{h.duplicates.events > 0 && ` (${h.duplicates.duplicates} of ${h.duplicates.events.toLocaleString()} fired twice)`}</td>
                    <td>Something in the app sends twice. Find the event type in the data and fix the code that sends it. {limits('duplicates')}.</td>
                  </tr>
                  <tr>
                    <th scope="row">Conflicting reports</th><td><Status s={h.conflicts.status} /></td>
                    <td>{formatRate(h.conflicts.rate)}{h.conflicts.items > 0 && ` (${h.conflicts.conflicts} of ${h.conflicts.items} items with live reports)`}</td>
                    <td>Students see &ldquo;Recent reports disagree&rdquo;. A field check settles an item. {limits('conflicts')}.</td>
                  </tr>
                  <tr>
                    <th scope="row">Labels vs field checks</th><td><Status s={h.fieldChecks.status} /></td>
                    <td>{formatRate(h.fieldChecks.agreementRate)} agreed{h.fieldChecks.checked > 0 && ` (${h.fieldChecks.agreements} agreed, ${h.fieldChecks.contradictions} contradicted, ${h.fieldChecks.noClaim} of ${h.fieldChecks.checked} checked items had no current label)`}</td>
                    <td>What students were told just before each field check, against what the checker saw. Self-reports are on the dashboard. Contradictions: {limits('fieldContradictions')}.</td>
                  </tr>
                  <tr>
                    <th scope="row">Unresolved searches</th><td><Status s={h.unresolved.status} /></td>
                    <td>{formatRate(h.unresolved.rate)}{h.unresolved.searches > 0 && ` (${h.unresolved.unresolved} of ${h.unresolved.searches.toLocaleString()} searches)`}</td>
                    <td>Searches the catalog couldn&apos;t place. Add the names or aliases people use. {limits('unresolved')}.</td>
                  </tr>
                  <tr>
                    <th scope="row">Request failures</th><td>Not stored here</td><td>—</td>
                    <td>Server errors live in the host&apos;s logs (5xx from /api/track, /api/submit, /api/machines). Lost events above is the sign inside the app.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="analytics-card span-2">
            <h2>Stock feeds</h2>
            <div className="sources-scroll" tabIndex={0} role="region" aria-label="Stock feeds table (scrolls sideways)">
              <table className="sources-table health-table">
                <caption className="sources-caption">Stock feeds</caption>
                <thead>
                  <tr>
                    <th scope="col">Feed</th><th scope="col">Status</th><th scope="col">Rows</th><th scope="col">Newest</th>
                    <th scope="col">Median delay</th><th scope="col">Held for review</th>
                  </tr>
                </thead>
                <tbody>
                  {h.feeds.map(f => (
                    <tr key={f.source}>
                      <th scope="row">{f.source.replace('_', ' ')}</th><td><Status s={f.status} /></td>
                      <td>{f.rows.toLocaleString()}</td><td>{f.newestHours == null ? '—' : `${hrs(f.newestHours)} ago`}</td>
                      <td>{hrs(f.lagHours)}</td><td>{f.rows ? `${f.held} (${formatRate(f.heldShare)})` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="card-subtitle sources-notes">
              Held rows are counts above a slot&apos;s capacity or items outside the machine&apos;s list; the database keeps them
              out of public labels until someone reviews them. If a feed keeps sending implausible stock, hold the whole feed
              with <code>MUNCHR_HELD_SOURCES</code>: its rows stay, and labels fall back to the other sources. Feeds:{' '}
              {limits('feedAgeHours', false)} hours since the newest row; {limits('ingestLagHours', false)} hours of delay;
              held share {limits('heldShare')}. Students report when they visit, so only their held share counts.
              {state.capped && ' Only the newest 1,000 stock rows in this period are counted.'}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
