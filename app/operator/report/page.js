'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { initialCatalog, loadCatalog, catalogNotice } from '../../../lib/catalogClient';
import { computeDemandReport, formatRate, fetchReportEvents, scopeToBuilding } from '../../../lib/demandReport';
import { CAMPUS_TZ } from '../../../lib/hours';
import { sourceMix, MIN_GROUP_TABS } from '../../../lib/sourceReport';
import '../operator.css';
import './report.css';

const PERIODS = [
  { label: '7 days', value: 7 },
  { label: '14 days', value: 14 },
  { label: '30 days', value: 30 },
];

export default function DemandReportPage() {
  const router = useRouter();
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState(30);
  const [report, setReport] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [events, setEvents] = useState(null);
  // Account scope: 'all' fleet-wide, or a single building (for a per-account report).
  const [building, setBuilding] = useState('all');
  // Catalog: static fallback, swapped for live Supabase data once loaded.
  const [catalog, setCatalog] = useState(initialCatalog);
  const machines = catalog.machines;

  useEffect(() => {
    let cancelled = false;
    loadCatalog().then(c => { if (!cancelled) setCatalog(c); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) {
        router.replace('/operator/login');
      } else {
        setSession(session);
        setLoading(false);
      }
    });
  }, [router]);

  useEffect(() => {
    if (!session) return;
    fetchEvents();
  }, [session, period]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchEvents = async () => {
    setReportLoading(true);
    const since = new Date(Date.now() - period * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await fetchReportEvents(supabase, { since });

    if (error) {
      console.error('Error fetching analytics:', error);
      setReportLoading(false);
      return;
    }
    setEvents(data || []);
    setReportLoading(false);
  };

  // Recompute whenever the events, account scope, or catalog change. Scoping to a building
  // filters both the events (by building_id) and the catalog, so machinesStocking and the
  // direct-requests list reflect that single account.
  useEffect(() => {
    if (!events) return;
    // One building's report holds searches made there or asking for it, never ones whose first result was there (B07).
    const scoped = building === 'all' ? { events, unplaced: 0 } : scopeToBuilding(events, building);
    const scopedMachines = building === 'all' ? machines : machines.filter(m => m.building === building);
    setReport({
      ...computeDemandReport(scoped.events, scopedMachines),
      unplaced: scoped.unplaced,
      mix: building === 'all' ? null : sourceMix(events, scoped.events), // A04
    });
  }, [events, building, machines]);

  if (loading) {
    return <div className="report-center">Loading…</div>;
  }

  const periodLabel = PERIODS.find(p => p.value === period)?.label || `${period} days`;
  const buildings = [...new Set(machines.map(m => m.building).filter(Boolean))].sort();
  const scopedMachineCount = building === 'all' ? machines.length : machines.filter(m => m.building === building).length;

  return (
    <div className="report-page">
      {/* Toolbar — hidden when printing */}
      <div className="report-toolbar no-print">
        <button className="report-back" onClick={() => router.push('/operator')}>← Dashboard</button>
        <div className="period-selector">
          {PERIODS.map(p => (
            <button
              key={p.value}
              className={`period-btn ${period === p.value ? 'active' : ''}`}
              onClick={() => setPeriod(p.value)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <select
          className="report-account-select"
          value={building}
          onChange={e => setBuilding(e.target.value)}
          aria-label="Account / location scope"
        >
          <option value="all">All locations (fleet)</option>
          {buildings.map(b => <option key={b} value={b}>{b}</option>)}
        </select>
        <button className="report-print" onClick={() => window.print()}>Print / Save as PDF</button>
      </div>
      {/* Printed too: a report built on the fallback catalog must say so. */}
      {catalogNotice(catalog) && <p className="catalog-notice" role="status">Catalog: {catalogNotice(catalog)}</p>}

      {reportLoading || !report ? (
        <div className="report-center">Building report…</div>
      ) : (
        <ReportBody
          report={report}
          periodLabel={periodLabel}
          machineCount={scopedMachineCount}
          accountName={building === 'all' ? null : building}
        />
      )}
    </div>
  );
}

function ReportBody({ report, periodLabel, machineCount, accountName }) {
  const { headline, topSearches, unmetProducts, topRequests, byHour, recommendations, config } = report;
  // A building's report shows where its searches led (views or directions); the fleet shows machine views.
  const topBuildings = accountName ? report.destinations : report.topBuildings;
  const hasData = headline.totalSearches > 0 || headline.totalRequests > 0;
  const peakHour = byHour.reduce((a, b) => (b.count > a.count ? b : a), byHour[0]);
  const cutoff = new Date().toLocaleString('en-US', { timeZone: CAMPUS_TZ, dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="report-sheet">
      {/* Header */}
      <header className="report-head">
        <div>
          <h1>{accountName ? `${accountName} — Demand Report` : 'Duke Vending Demand Report'}</h1>
          <p className="report-meta">
            {accountName ? 'Account report' : 'Search demand'} · last {periodLabel} ·{' '}
            {machineCount} machine{machineCount !== 1 ? 's' : ''} {accountName ? 'at this location' : 'tracked'}
          </p>
          <p className="report-meta">Data through {cutoff} · times in Duke time (America/New_York) · a session is one browser tab, not a person</p>
        </div>
        <div className="report-brand">Munchr</div>
      </header>

      <p className="report-lede">
        Sales data shows what people <em>bought</em>. This report shows what they <strong>searched for, requested, and couldn&apos;t find</strong> —
        unmet demand that walked away from the machines.
      </p>

      {!hasData ? (
        <div className="report-center" style={{ padding: '3rem 0' }}>
          {accountName && report.unplaced > 0
            ? `No searches placed at ${accountName} in this window. ${report.unplaced.toLocaleString()} had no known place, so they aren\u2019t counted for any one building.`
            : 'No search data in this window yet. Drive student usage (QR codes near machines, dorm channels), then this report fills in automatically.'}
        </div>
      ) : (
        <>
          {/* Headline numbers */}
          <div className="report-kpis">
            <Kpi value={`$${headline.estimatedLostRevenue.toLocaleString()}`} label="Est. demand lost" emphasis />
            <Kpi value={headline.totalSearches.toLocaleString()} label="Searches" />
            <Kpi value={headline.uniqueSessions.toLocaleString()} label="Sessions (browser tabs)" />
            <Kpi value={formatRate(headline.noResultRate)} label={`No-result rate (of ${headline.totalSearches.toLocaleString()})`} />
            {headline.totalRequests > 0 && (
              <Kpi value={headline.totalRequests.toLocaleString()} label="Direct requests" />
            )}
          </div>

          <p className="report-formula">
            Estimated demand lost = {headline.totalUnmetSearches.toLocaleString()} no-result searches
            × ${config.avgVendPrice.toFixed(2)} avg vend price × {Math.round(config.conversionRate * 100)}% conservative conversion.
            Figures are directional estimates of <em>post-search demand</em>, not guaranteed sales.
          </p>

          <div className="report-cols">
            {/* Unmet demand — the headline insight */}
            <section className="report-section highlight">
              <h2>What students wanted but couldn&apos;t find</h2>
              {unmetProducts.length === 0 ? (
                <p className="report-empty">No zero-result searches — strong coverage.</p>
              ) : (
                <ol className="report-list">
                  {unmetProducts.map(item => (
                    <li key={item.product}>
                      <span className="ri-label">{item.product}</span>
                      <span className="ri-count">
                        {item.count} missed
                        {item.machinesStocking === 0 ? ' · not stocked anywhere' : ` · in ${item.machinesStocking} machine${item.machinesStocking !== 1 ? 's' : ''}`}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            {/* Direct requests — explicit "I want this" submissions via on-machine QR */}
            {topRequests && topRequests.length > 0 && (
              <section className="report-section highlight">
                <h2>Directly requested</h2>
                <ol className="report-list">
                  {topRequests.map(item => (
                    <li key={item.product}>
                      <span className="ri-label">{item.product}</span>
                      <span className="ri-count">
                        {item.count} request{item.count !== 1 ? 's' : ''}
                        {item.machinesStocking === 0 ? ' · not stocked' : ` · in ${item.machinesStocking}`}
                      </span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {/* Top demand */}
            <section className="report-section">
              <h2>Top searched products</h2>
              <ol className="report-list">
                {topSearches.map(item => (
                  <li key={item.product}>
                    <span className="ri-label">{item.product}</span>
                    <span className="ri-count">{item.count}</span>
                  </li>
                ))}
              </ol>
            </section>

            {/* Where demand concentrates */}
            <section className="report-section">
              <h2>{accountName ? 'Where these searches led' : 'Where people opened machines'}</h2>
              {topBuildings.length === 0 ? (
                <p className="report-empty">No machine views recorded yet.</p>
              ) : (
                <ol className="report-list">
                  {topBuildings.map(item => (
                    <li key={item.building}>
                      <span className="ri-label">{item.building}</span>
                      <span className="ri-count">{item.count} {accountName ? (item.count === 1 ? "search" : "searches") : "views"}</span>
                    </li>
                  ))}
                </ol>
              )}
              <p className="report-note">Peak search hour: {formatHour(peakHour.hour)} ({peakHour.count} searches).</p>
              {report.mix && (report.mix.searches.length > 0 || report.mix.requests.length > 0) && (
                <>
                  <h3 className="report-subhead">Where this demand came from</h3>
                  {[['Searches here', report.mix.searches], ['Requests for here', report.mix.requests]].filter(([, rows]) => rows.length).map(([label, rows]) => (
                    <div key={label}>
                      <p className="report-note">{label}, by the link or code the tab opened with:</p>
                      <ol className="report-list">
                        {rows.map(g => (
                          <li key={g.source}>
                            <span className="ri-label">{g.source}</span>
                            <span className="ri-count">{Math.round(g.share * 100)}% · {g.count} from {g.tabs} tab{g.tabs === 1 ? '' : 's'}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))}
                  <p className="report-note">
                    A sticker on a machine draws its own crowd, so compare it with other sources before reading it as this
                    building&apos;s demand. Sources with fewer than {MIN_GROUP_TABS} tabs are grouped together.
                  </p>
                </>
              )}
              {accountName && report.unplaced > 0 && (
                <p className="report-note">
                  {report.unplaced.toLocaleString()} search{report.unplaced === 1 ? '' : 'es'} in this period had no known place
                  and {report.unplaced === 1 ? 'isn\u2019t' : 'aren\u2019t'} in any one building&apos;s report.
                </p>
              )}
            </section>

            {/* Recommendations */}
            <section className="report-section reco">
              <h2>Recommended actions</h2>
              {recommendations.length === 0 ? (
                <p className="report-empty">{report.recommendationsOff ? 'Recommendations are switched off for now.' : 'Not enough signal yet for confident recommendations.'}</p>
              ) : (
                <ul className="report-reco-list">
                  {recommendations.map((r, i) => (
                    <li key={i}>{r.text}</li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}

      <footer className="report-foot">
        Generated by Munchr · Demand intelligence for campus vending · munchr.app
      </footer>
    </div>
  );
}

function Kpi({ value, label, emphasis }) {
  return (
    <div className={`report-kpi ${emphasis ? 'emph' : ''}`}>
      <span className="report-kpi-value">{value}</span>
      <span className="report-kpi-label">{label}</span>
    </div>
  );
}

function formatHour(h) {
  const period = h < 12 ? 'AM' : 'PM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12} ${period}`;
}
