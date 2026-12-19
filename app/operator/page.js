'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { supabase } from '../../lib/supabase';
import { initialCatalog, loadCatalog, catalogNotice } from '../../lib/catalogClient';
import { computeDemandReport, formatRate, fetchReportEvents, emergingDemand, DEMAND_SLICES, startNote } from '../../lib/demandReport';
import { EXAM_PERIODS } from '../../lib/hours';
import EmergingCard from '../../src/components/EmergingCard';
import { pct, hourLabel } from '../../lib/chartUtils';
import ItemDrilldownCard from '../../src/components/ItemDrilldownCard';
import FindsCard from '../../src/components/FindsCard';
import DistanceCard from '../../src/components/DistanceCard';
import OperatorNav, { ViewStatus, useNow } from '../../src/components/OperatorNav';
import { resolveOperatorOrg } from '../../lib/org';
import { viewState, readScope, scopeHref } from '../../lib/operatorView';
import './operator.css';

const PERIODS = [
  { label: 'Last 7 days', value: 7 },
  { label: 'Last 14 days', value: 14 },
  { label: 'Last 30 days', value: 30 },
];

export default function OperatorDashboard() {
  const router = useRouter();
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  // The period comes from the URL (?days=7), so a link or reload keeps it. Safe to read here: the first render is
  // the loading line either way, so the server and browser markup still match.
  const [period, setPeriod] = useState(() => typeof window === 'undefined' ? 14 : readScope(new URLSearchParams(window.location.search), 14).days);
  const [events, setEvents] = useState(null);
  const [insight, setInsight] = useState(0);
  const [statsLoading, setStatsLoading] = useState(false);
  const [org, setOrg] = useState(null);
  const [fetched, setFetched] = useState(null); // { error, incomplete, count, days, until, at } of the last read
  const now = useNow();
  const latest = useRef(0); // only the newest read may set the page: a slow 7-day answer mustn't land under "30 days"
  const [catalog, setCatalog] = useState(initialCatalog);
  const machines = catalog.machines;

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) { router.replace('/operator/login'); return; }
      setSession(session); setLoading(false);
      resolveOperatorOrg(supabase).then(setOrg);
    });
  }, [router]);

  useEffect(() => { window.history.replaceState(null, '', scopeHref('/operator', { days: period })); }, [period]);

  // Live catalog (for unmet-demand cross-reference), static fallback.
  useEffect(() => {
    let cancelled = false;
    loadCatalog().then(c => { if (!cancelled) setCatalog(c); });
    return () => { cancelled = true; };
  }, []);

  const fetchStats = useCallback(async () => {
    const mine = ++latest.current;
    setStatsLoading(true);
    // Twice the period: the period before is what "What's growing" compares against (O02).
    const until = Date.now();
    const since = new Date(until - 2 * period * 86400000).toISOString();
    const { data: events, error, incomplete } = await fetchReportEvents(supabase, { since });
    if (mine !== latest.current) return;
    if (error) console.error('Error fetching analytics:', error.code);
    setEvents(events);
    setFetched({ error, incomplete, count: events?.length || 0, days: period, until, at: Date.now() });
    setStatsLoading(false);
  }, [period]);
  // The live catalog arriving recomputes from the events already read; it doesn't read them again.
  const current = useMemo(() => {
    if (!events) return null;
    const start = new Date(fetched.until - fetched.days * 86400000).toISOString();
    return events.filter(e => e.timestamp >= start);
  }, [events, fetched]);
  const report = useMemo(() => (current ? computeDemandReport(current, machines) : null), [current, machines]);
  const emerging = useMemo(() => {
    if (!events) return null;
    const opts = { days: fetched.days, now: fetched.until, exams: EXAM_PERIODS, incomplete: fetched.incomplete };
    return Object.fromEntries(Object.keys(DEMAND_SLICES).map(k => [k, emergingDemand(events, machines, { ...opts, slice: k })]));
  }, [events, fetched, machines]);

  // A member of no organization, or an org lookup that failed, reads nothing: RLS would return zero rows and the
  // page would pass for "no demand".
  const allowed = org && (org.status === 'ok' || org.status === 'legacy');
  const signedIn = !!session; // not the session object: a re-read session must not start another read
  useEffect(() => { if (signedIn && allowed) fetchStats(); }, [signedIn, allowed, fetchStats]);
  const retry = () => (org?.status === 'error' ? resolveOperatorOrg(supabase).then(setOrg) : fetchStats());


  if (loading) return <div className="stats-loading">Loading…</div>;

  const h = report?.headline;
  const state = viewState({
    org, loading: statsLoading || (allowed && !fetched), error: fetched?.error, data: report,
    incomplete: fetched?.incomplete, empty: current?.length === 0, fetchedAt: fetched?.at, now,
  });

  return (
    <div className="operator-dashboard">
      <OperatorNav current="/operator" scope={{ days: period }} />
      <div className="operator-header">
        <div>
          <h1>Overview</h1>
          {startNote(period) && <p className="operator-subtitle">{startNote(period)}</p>}
          {catalogNotice(catalog) && <p className="catalog-notice" role="status">Catalog: {catalogNotice(catalog)}</p>}
        </div>
        <div className="operator-header-right">
          <div className="period-selector">
            {PERIODS.map(p => (
              <button key={p.value} className={`period-btn ${period === p.value ? 'active' : ''}`} aria-pressed={period === p.value} onClick={() => setPeriod(p.value)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <ViewStatus state={state} what="events" count={fetched?.count} fetchedAt={fetched?.at} now={now} onRetry={retry} />
      {!report || ['loading', 'denied', 'error'].includes(state) ? null : (
        <>
          <div className="stats-grid">
            <StatCard label="Est. demand lost" value={`$${h.estimatedLostRevenue.toLocaleString()}`} />
            <StatCard label="Total searches" value={h.totalSearches.toLocaleString()} />
            <StatCard label="Sessions (browser tabs)" value={h.uniqueSessions.toLocaleString()} />
            <StatCard label="No-result rate" value={formatRate(h.noResultRate)} />
          </div>

          <div className="analytics-grid">
            <div className="analytics-card unmet-demand">
              <h2>Unmet demand</h2>
              <p className="card-subtitle">Searched for but not found: a missed sale</p>
              <BarList
                items={report.unmetProducts.map(i => ({ label: i.product, value: i.count, note: i.machinesStocking === 0 ? 'not stocked' : `in ${i.machinesStocking}` }))}
                emptyText="No zero-result searches. Great coverage!"
                alert
              />
            </div>

            <div className="analytics-card">
              <h2>Top product searches</h2>
              <p className="card-subtitle">What students are looking for most</p>
              <BarList items={report.topSearches.map(i => ({ label: i.product, value: i.count }))} emptyText="No searches recorded yet" />
            </div>

            <div className="analytics-card requests-card">
              <h2>Direct requests</h2>
              <p className="card-subtitle">Asked for with the QR code on the machine: explicit demand</p>
              <BarList
                items={report.topRequests.map(i => ({ label: i.product, value: i.count, note: i.machinesStocking === 0 ? 'not stocked' : `in ${i.machinesStocking}` }))}
                emptyText="No direct requests yet. Add a 'request what you want' QR code to your machines."
              />
            </div>
          </div>

          {/* The other views, one at a time: the three above are what an operator acts on first. */}
          <section className="insights" aria-labelledby="insights-title">
            <h2 id="insights-title" className="insights-title">More insights</h2>
            {(() => {
              const views = [
                ['When people search', () => (
                  <div className="analytics-card">
                    <h2>When people search</h2>
                    <p className="card-subtitle">Searches by hour, Duke time (America/New_York)</p>
                    <HourHistogram byHour={report.byHour} />
                  </div>
                )],
                ['By building', () => (
                  <div className="analytics-card">
                    <h2>Demand by building</h2>
                    <p className="card-subtitle">Where students look for machines</p>
                    <BarList items={report.topBuildings.map(i => ({ label: i.building, value: i.count }))} emptyText="No machine views recorded yet" />
                  </div>
                )],
                ['Searched together', () => (
                  <div className="analytics-card pairs-card">
                    <h2>Searched together</h2>
                    <p className="card-subtitle">
                      Exploratory: products searched in the same session. Lift above 1 means together more often than chance. A pair
                      supports placing them together only with {report.affinity.minSessions}+ sessions on {report.affinity.minDays}+ days.
                    </p>
                    <BarList
                      items={report.affinity.pairs.map(p => ({ label: `${p.a} + ${p.b}`, value: p.sessions, note: `lift ${p.lift.toFixed(1)}${p.supported ? '' : ' · too little support'}` }))}
                      emptyText="No products searched together yet"
                    />
                  </div>
                )],
                ['Engagement', () => (
                  <div className="analytics-card span-2">
                    <h2>Engagement funnel</h2>
                    <p className="card-subtitle">Each search counts once, however many machines it opened ({h.engagement.mapOnly.toLocaleString()} map taps without a search are left out)</p>
                    <div className="funnel">
                      <FunnelStep label="Searches" value={h.totalSearches} />
                      <span className="funnel-arrow">→</span>
                      <FunnelStep label="Searches with a view or directions" value={h.engagement.engaged} />
                      <div className="funnel-rate">
                        <span className="funnel-rate-value">{formatRate(h.engagement.rate)}</span>
                        <span className="funnel-rate-label">engaged · view {formatRate(h.engagement.viewRate)} · directions {formatRate(h.engagement.directionsRate)}</span>
                      </div>
                    </div>
                  </div>
                )],
                ["What's growing", () => (
                  <EmergingCard bySlice={emerging} />
                )],
                ['Item deep-dive', () => (
                  <ItemDrilldownCard items={report.itemBreakdowns} />
                )],
                ['Did people find it?', () => (
                  <FindsCard finds={report.finds} volume={report.headline.volume} localGap={report.localGap} reliability={report.reliability} recovery={report.recovery} alternatives={report.alternatives} />
                )],
                ['How far people go', () => (
                  <DistanceCard distance={report.distance} />
                )],
                ['Most wanted', () => (
                  <div className="analytics-card callout span-2">
                    <h2>Most wanted, by count</h2>
                    <p className="card-subtitle">Unmet searches plus requests, by count alone: the baseline. Suggestions tied to a building, with their evidence and score, are on <Link href="/operator/suggestions">Suggestions</Link>.</p>
                    {report.recommendations.length === 0 ? (
                      <p className="empty-state">{report.recommendationsOff ? 'Recommendations are switched off for now.' : 'Not enough signal yet for confident recommendations.'}</p>
                    ) : (
                      <ul className="reco-list">
                        {report.recommendations.map((r, i) => <li key={i}>{r.text}</li>)}
                      </ul>
                    )}
                  </div>
                )],
              ];
              const [, view] = views[Math.min(insight, views.length - 1)];
              return (
                <>
                  <div className="period-selector insights-picker" role="group" aria-label="Pick an insight">
                    {views.map(([label], k) => (
                      <button key={label} type="button" className={`period-btn ${k === insight ? 'active' : ''}`} aria-pressed={k === insight} onClick={() => setInsight(k)}>
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="insight-view">{view()}</div>
                </>
              );
            })()}
          </section>
        </>
      )}
    </div>
  );
}

function FunnelStep({ label, value }) {
  return (
    <div className="funnel-step">
      <span className="funnel-value">{(value ?? 0).toLocaleString()}</span>
      <span className="funnel-label">{label}</span>
    </div>
  );
}

function StatCard({ label, value }) {
  return (
    <div className="stat-card">
      <span className="stat-value">{value ?? '—'}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

function BarList({ items, emptyText, alert }) {
  if (!items || items.length === 0) return <p className="empty-state">{emptyText}</p>;
  const max = Math.max(...items.map(i => i.value));
  return (
    <div className="bar-list">
      {items.map((item, i) => (
        <div key={item.label + i} className="bar-row">
          <span className="bar-label" title={item.label}>{item.label}</span>
          <div className="bar-track">
            <div className={`bar-fill ${alert ? 'alert' : ''}`} style={{ width: `${pct(item.value, max)}%` }} />
          </div>
          <span className="bar-value">{item.value}{item.note ? <em> · {item.note}</em> : null}</span>
        </div>
      ))}
    </div>
  );
}

function HourHistogram({ byHour }) {
  const max = Math.max(...byHour.map(b => b.count), 0);
  if (max === 0) return <p className="empty-state">No search timing data yet</p>;
  return (
    <div className="hour-histogram">
      {byHour.map(b => (
        <div key={b.hour} className="hour-col" title={`${hourLabel(b.hour)}: ${b.count}`}>
          <div className="hour-bar" style={{ height: `${pct(b.count, max)}%` }} />
          {b.hour % 6 === 0 && <span className="hour-tick">{hourLabel(b.hour)}</span>}
        </div>
      ))}
    </div>
  );
}
