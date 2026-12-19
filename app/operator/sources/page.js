'use client';

// A02: what each landing source (QR placement, chat link, direct) produced. Founder-facing.
// ponytail: any signed-in operator of the org can open it; gate to a founder role once outside operators join.
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { fetchReportEvents, formatRate } from '../../../lib/demandReport';
import { computeSourceReport } from '../../../lib/sourceReport';
import { CAMPUS_TZ } from '../../../lib/hours';
import manifest from '../../../public/qr/manifest.json';
import '../operator.css';
import './sources.css';
import OperatorNav, { ViewStatus, useNow } from '../../../src/components/OperatorNav';
import { resolveOperatorOrg } from '../../../lib/org';
import { viewState } from '../../../lib/operatorView';

const PERIODS = [7, 14, 30, 90];
const campusDate = (d) => d.toLocaleDateString('en-CA', { timeZone: CAMPUS_TZ }); // YYYY-MM-DD

export default function SourcesPage() {
  const router = useRouter();
  const [session, setSession] = useState(null);
  const [period, setPeriod] = useState(30);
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
    const start = new Date(Date.now() - (period - 1) * 86400000);
    fetchReportEvents(supabase, { since: new Date(Date.now() - period * 86400000).toISOString() }).then(({ data, error }) => {
      if (cancelled) return;
      if (error) { setState({ error: true }); return; }
      setState({ report: computeSourceReport(data, manifest, { since: campusDate(start), today: campusDate(new Date()) }), at: Date.now() });
    });
    return () => { cancelled = true; };
  }, [signedIn, allowed, period, tries]);

  if (!session) return <div className="stats-loading">Loading…</div>;
  const view = viewState({ org, loading: state.loading, error: state.error, data: state.report, fetchedAt: state.at, now });
  const report = ['loading', 'denied', 'error'].includes(view) ? null : state.report;
  const num = (v) => (v == null ? '—' : v.toLocaleString());

  return (
    <div className="operator-dashboard">
      <OperatorNav current="/operator/sources" />
      <div className="operator-header">
        <div>
          <h1>Sources</h1>
          <p className="operator-subtitle">What each QR placement, link and direct visit led to · last {period} days · Duke time</p>
        </div>
        <div className="operator-header-right">
          <select value={period} onChange={e => setPeriod(Number(e.target.value))} aria-label="Period" className="sources-period">
            {PERIODS.map(p => <option key={p} value={p}>{p} days</option>)}
          </select>
        </div>
      </div>

      <ViewStatus state={view} what="events" fetchedAt={state.at} now={now} onRetry={retry} />
      {report && (
        <div className="analytics-card span-2">
          <div className="sources-scroll" tabIndex={0} role="region" aria-label="Sources table (scrolls sideways)">
            <table className="sources-table num-cols">
              <caption className="sources-caption">Results by landing source</caption>
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col">Landing sessions</th>
                  <th scope="col">Searching</th>
                  <th scope="col">Directions</th>
                  <th scope="col">Requests</th>
                  <th scope="col">Prompted responses</th>
                  <th scope="col">Finds</th>
                  <th scope="col">Sessions with a find</th>
                  <th scope="col">Copies</th>
                  <th scope="col">Days up</th>
                  <th scope="col">Finds per poster-day</th>
                </tr>
              </thead>
              <tbody>
                {report.sources.map(s => (
                  <tr key={s.source}>
                    <th scope="row">{s.source}</th>
                    <td>{num(s.landing)}</td>
                    <td>{num(s.searching)}</td>
                    <td>{num(s.directions)}</td>
                    <td>{num(s.requests)}</td>
                    <td>{num(s.responses)}</td>
                    <td>{num(s.finds)}</td>
                    <td>{formatRate(s.findRate)}{s.landing > 0 && ` (${s.sessionsWithFind} of ${s.landing})`}</td>
                    <td>{num(s.copies)}</td>
                    <td>{num(s.daysDisplayed)}</td>
                    <td>{s.findsPerPosterDay == null ? 'Insufficient data' : `${s.findsPerPosterDay.toFixed(2)} (${s.finds} over ${s.posterDays})`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="card-subtitle sources-notes">
            A session is one browser tab, credited to the link or code it opened with. Finds and responses are
            &ldquo;Did you find it?&rdquo; answers as sent, before any undo. A visit is only recorded once the page
            loads, so scans that never loaded aren&apos;t counted. Copies and days come from{' '}
            <code>public/qr/manifest.json</code>; a code without them has no poster-days.
            {report.unattributed.sessions > 0 && ` ${report.unattributed.sessions.toLocaleString()} ${report.unattributed.sessions === 1 ? 'tab with no recorded landing isn\u2019t' : 'tabs with no recorded landing aren\u2019t'} credited to any source (${report.unattributed.finds} find${report.unattributed.finds === 1 ? '' : 's'}).`}
          </p>
        </div>
      )}
    </div>
  );
}
