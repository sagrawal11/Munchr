'use client';

// V01–V02: supply history and demand versus sales, per machine and product, over one explicit window. Stock comes
// only from observations known at the time; sales only from imported rows, each counted once; searches only from
// the machine's building. Nothing unknown is shown as zero.
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { fetchReportEvents } from '../../../lib/demandReport';
import { demandVsSales } from '../../../lib/supply';
import { STOCK_DEFAULTS } from '../../../lib/stockState';
import { CAMPUS_TZ } from '../../../lib/hours';
import { resolveOperatorOrg } from '../../../lib/org';
import { viewState } from '../../../lib/operatorView';
import OperatorNav, { ViewStatus, useNow } from '../../../src/components/OperatorNav';
import '../operator.css';
import '../report/report.css';

const HOUR = 3_600_000;
// Evidence from just before the window can still cover its start.
const LOOKBACK = STOCK_DEFAULTS.verifiedIntervalMs + STOCK_DEFAULTS.verifiedGraceMs;
const when = (ms) => new Date(ms).toLocaleString('en-US', { timeZone: CAMPUS_TZ, dateStyle: 'medium', timeStyle: 'short' });
const iso = (ms) => new Date(ms).toISOString();
const hrs = (h) => `${Math.round(h).toLocaleString()} h`;
const money = ({ currency, amount }) => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);

// Every row, a page at a time until an empty page (the server may return fewer rows than asked for).
async function readAll(build, pageSize = 1000) {
  const out = [];
  for (;;) {
    const { data, error } = await build().order('id').range(out.length, out.length + pageSize - 1);
    if (error) return { data: out, error, incomplete: out.length > 0 };
    if (!data.length) return { data: out, error: null };
    out.push(...data);
  }
}
const flat = (rows) => rows.map(({ products, ...r }) => ({ ...r, product: products?.name }));

export default function SupplyPage() {
  const router = useRouter();
  const [session, setSession] = useState(null);
  const [org, setOrg] = useState(null);
  const [days, setDays] = useState(30);
  const [view, setView] = useState({ loading: true });
  const [tries, setTries] = useState(0);
  const now = useNow();

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) { router.replace('/operator/login'); return; }
      setSession(session);
      resolveOperatorOrg(supabase).then(setOrg);
    });
  }, [router]);

  const orgId = org?.status === 'ok' ? org.orgId : null;
  const load = useCallback(async () => {
    setView({ loading: true });
    const until = Math.floor(Date.now() / HOUR) * HOUR; // the last whole hour, so the window is exact and repeatable
    const from = until - days * 24 * HOUR;
    const machines = await supabase.from('machines').select('id,name,building').eq('org_id', orgId);
    if (machines.error) { setView({ error: machines.error, at: Date.now() }); return; }
    const [obs, sales, events] = await Promise.all([
      readAll(() => supabase.from('observations')
        .select('id,machine_id,kind,source,observed_at,received_at,remaining_count,delta,moderation_state,superseded_by,products(name)')
        .eq('org_id', orgId).gte('observed_at', iso(from - LOOKBACK)).lt('observed_at', iso(until))),
      readAll(() => supabase.from('sales')
        .select('id,machine_id,quantity,price,currency,price_basis,identity,source,source_row_id,import_id,sold_at,products(name)')
        .eq('org_id', orgId).gte('sold_at', iso(from)).lt('sold_at', iso(until))),
      fetchReportEvents(supabase, { since: iso(from), until: iso(until) }),
    ]);
    const error = obs.error || sales.error || events.error;
    const incomplete = obs.incomplete || sales.incomplete || events.incomplete;
    if (error && !incomplete) { setView({ error, at: Date.now() }); return; }
    if (error) console.error('Supply read stopped early:', error.code);
    // The window is fixed; the evidence is everything known when the page loads, so a late file about this period
    // counts once it arrives. History never reads the current catalog.
    const rows = demandVsSales({ machines: machines.data, observations: flat(obs.data), sales: flat(sales.data), events: events.data || [], from, until, asOf: Date.now() });
    setView({ rows, from, until, incomplete, count: obs.data.length + sales.data.length, at: Date.now() });
  }, [orgId, days]);
  useEffect(() => { if (orgId != null) load(); }, [orgId, load, tries]);

  if (!session) return <div className="stats-loading">Loading…</div>;
  const legacy = org?.status === 'legacy';
  const state = legacy ? 'ready' : viewState({ org, loading: view.loading, error: view.error, data: view.rows, incomplete: view.incomplete, empty: view.rows?.length === 0, fetchedAt: view.at, now });
  const retry = () => (org?.status === 'error' ? resolveOperatorOrg(supabase).then(setOrg) : setTries(n => n + 1));

  return (
    <div className="report-page">
      <OperatorNav current="/operator/supply" />
      <h1 className="publication-title">Supply and sales</h1>
      <p className="operator-subtitle">Stock over time and what sold, beside what students searched for at each machine&apos;s building.</p>
      {legacy && <p className="view-status view-status-error" role="alert">Supply history needs an organization, and this database predates them.</p>}
      {!legacy && (
        <div className="report-toolbar supply-toolbar">
          <label>Period{' '}
            <select className="report-account-select" value={days} onChange={e => setDays(Number(e.target.value))}>
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
            </select>
          </label>
          {view.from != null && <span className="report-note">{when(view.from)} to {when(view.until)}, Duke time</span>}
        </div>
      )}
      <ViewStatus state={state} what="supply records" count={view.count} emptyText="No stock evidence or sales for your machines in this period." fetchedAt={view.at} now={now} onRetry={retry} />

      {view.rows?.length > 0 && (
        <>
          <div className="finds-table-wrap" tabIndex={0} role="region" aria-label="Supply and sales by machine and product (scrolls sideways)">
            <table className="finds-table">
              <caption className="sr-only">Supply and sales by machine and product, most searched first</caption>
              <thead>
                <tr>
                  <th scope="col">Product</th><th scope="col">Machine</th><th scope="col">Searches here</th>
                  <th scope="col">Searched while out</th><th scope="col">In stock</th><th scope="col">Unknown</th>
                  <th scope="col">Stockouts</th><th scope="col">Refills</th><th scope="col">Units sold</th>
                  <th scope="col">Revenue</th><th scope="col">Sales data</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map(r => (
                  <tr key={`${r.machineId}|${r.product}`}>
                    <th scope="row">{r.product}</th>
                    <td>{r.machine}, {r.building}</td>
                    <td>{r.localSearches}</td>
                    <td>{r.unavailableSearches}{r.possibleSearches ? `, ${r.possibleSearches} possibly` : ''}{r.unavailableRate != null ? ` (${Math.round(r.unavailableRate * 100)}% of known)` : ''}</td>
                    <td>{hrs(r.inStockHours)} of {hrs(r.knownHours)} known</td>
                    <td>{hrs(r.gapHours)}</td>
                    <td>{r.stockouts}</td>
                    <td>{r.refills}</td>
                    <td>{r.units == null ? 'No sales data' : r.units.toLocaleString()}</td>
                    <td>{r.revenue.length ? r.revenue.map(money).join(' + ') : '—'}{r.revenueLeftOut ? ` (${r.revenueLeftOut} without a transaction ID left out)` : ''}</td>
                    <td>{r.salesCoverage > 0 && r.salesCoverage < 0.01 ? 'Under 1%' : `${Math.round(r.salesCoverage * 100)}%`} of the period</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="supply-notes">
            <li><strong>In stock</strong> counts verified checks, student reports and the time between checks that agree. <strong>Unknown</strong> is time nothing covered. A feed that stops shows as unknown, never as zero. A late file about this period counts once it arrives; catalog edits never change it.</li>
            <li><strong>Sales data</strong> is the part of the period between the first and last sale of each import: what the feed is known to have covered. Outside it, no sales means no data, not zero.</li>
            <li><strong>Searches here</strong> are product searches made from, or asking for, the machine&apos;s building. <strong>Searched while out</strong> counts only verified sold-out time; &ldquo;possibly&rdquo; is during a student report or unknown time. Sales can&apos;t be tied to a search.</li>
            <li>Many searches and few sales: check stock, price, access and visibility. Many searches and strong sales: protect supply. Many sales and few searches can be habit or impulse buys.</li>
          </ul>
        </>
      )}
    </div>
  );
}
