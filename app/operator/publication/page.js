'use client';

// O04: monthly publication. Make a dated draft of a finished campus month from the same report layer, store it as an
// immutable snapshot, read it, and mark it reviewed before anyone shares it. Print and CSV come from the stored
// snapshot, so they reproduce exactly. Data: report_snapshots, written only via save_report_snapshot and
// review_report_snapshot (supabase/migrations/20261219000100_report_snapshots.sql).
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { initialCatalog, loadCatalog, catalogNotice } from '../../../lib/catalogClient';
import { fetchReportEvents, explainEvidence } from '../../../lib/demandReport';
import { monthWindow, monthlyPublication, publicationScope } from '../../../lib/publication';
import { reportCsv } from '../../../lib/reportCsv';
import { EXAM_PERIODS, CAMPUS_TZ } from '../../../lib/hours';
import { hourLabel } from '../../../lib/chartUtils';
import { resolveOperatorOrg } from '../../../lib/org';
import { viewState } from '../../../lib/operatorView';
import OperatorNav, { ViewStatus, useNow } from '../../../src/components/OperatorNav';
import '../operator.css';
import '../report/report.css';

const LIST_COLS = 'id,month,created_at,created_by,status,reviewed_by,reviewed_at';
const monthName = (m) => new Date(`${m.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
const when = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: CAMPUS_TZ, dateStyle: 'medium', timeStyle: 'short' });
// The last twelve finished campus months, newest first.
function finishedMonths(now) {
  const [y, m] = new Date(now).toLocaleDateString('en-CA', { timeZone: CAMPUS_TZ }).split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(y, m - 2 - i, 1)).toISOString().slice(0, 7));
}

export default function PublicationPage() {
  const router = useRouter();
  const [session, setSession] = useState(null);
  const [org, setOrg] = useState(null);
  const [catalog, setCatalog] = useState(initialCatalog);
  const [list, setList] = useState({ loading: true });
  const [open, setOpen] = useState(null); // the snapshot row being read
  const [month, setMonth] = useState(() => finishedMonths(Date.now())[0]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [checked, setChecked] = useState(false);
  const [tries, setTries] = useState(0);
  const now = useNow();

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) { router.replace('/operator/login'); return; }
      setSession(session);
      resolveOperatorOrg(supabase).then(setOrg);
    });
    let cancelled = false;
    loadCatalog().then(c => { if (!cancelled) setCatalog(c); });
    return () => { cancelled = true; };
  }, [router]);

  const allowed = org && (org.status === 'ok' || org.status === 'legacy');
  const signedIn = !!session;
  const loadList = useCallback(async () => {
    const { data, error } = await supabase.from('report_snapshots').select(LIST_COLS)
      .order('month', { ascending: false }).order('created_at', { ascending: false });
    if (error) console.error('Error loading snapshots:', error.code);
    setList({ rows: data, error, at: Date.now() });
    return data;
  }, []);
  useEffect(() => { if (signedIn && allowed) loadList(); }, [signedIn, allowed, loadList, tries]);
  const retry = () => (org?.status === 'error' ? resolveOperatorOrg(supabase).then(setOrg) : setTries(n => n + 1));

  const read = async (id) => {
    setChecked(false);
    const { data, error } = await supabase.from('report_snapshots').select('*').eq('id', id).single();
    if (error) { setMsg({ type: 'error', text: "Couldn't open that snapshot. Try again." }); return; }
    setOpen(data);
  };

  const generate = async () => {
    setBusy(true); setMsg(null);
    const w = monthWindow(month);
    // The month and the same length of time before it, which "Changes" compares against.
    const since = new Date(Date.parse(w.from) - w.days * 86400000).toISOString();
    const [{ data, error, incomplete }, trials] = await Promise.all([
      fetchReportEvents(supabase, { since, until: w.to }),
      supabase.from('trials').select('product_added,machine_id,outcome,outcome_at').gte('outcome_at', w.from).lt('outcome_at', w.to).limit(500),
    ]);
    if (!data || trials.error) {
      setBusy(false);
      setMsg({ type: 'error', text: `Couldn't read ${monthName(month)}'s ${data ? 'trials' : 'events'} (${(error || trials.error)?.code || 'error'}). Nothing was saved.` });
      return;
    }
    const pub = monthlyPublication(data, catalog.machines, {
      month, generatedAt: new Date().toISOString(), complete: !incomplete, eventsRead: data.length, exams: EXAM_PERIODS, catalogNote: catalogNotice(catalog),
      trials: trials.data,
    });
    const { data: id, error: saveError } = await supabase.rpc('save_report_snapshot', { p_month: `${month}-01`, p_data: pub });
    setBusy(false);
    if (saveError) { setMsg({ type: 'error', text: `Couldn't save the draft (${saveError.code}). Nothing was saved.` }); return; }
    setMsg({ type: 'success', text: `Saved a draft for ${monthName(month)}. Read it, then mark it reviewed before sharing.` });
    await loadList();
    read(id);
  };

  const review = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('review_report_snapshot', { p_id: open.id });
    setBusy(false);
    if (error) { setMsg({ type: 'error', text: error.code === '55000' ? 'Someone already reviewed this snapshot.' : `Couldn't mark it reviewed (${error.code}).` }); }
    else setMsg({ type: 'success', text: 'Marked reviewed. It can be printed and downloaded for sharing.' });
    await loadList();
    read(open.id);
  };

  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([reportCsv(open.data.report, publicationScope(open.data))], { type: 'text/csv;charset=utf-8' }));
    a.download = `munchr-publication-${open.data.month}-reviewed.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 0);
  };

  if (!session) return <div className="stats-loading">Loading…</div>;
  const state = viewState({ org, loading: list.loading, error: list.error, data: list.rows, empty: list.rows?.length === 0, fetchedAt: list.at, now });

  return (
    <div className="report-page">
      <OperatorNav current="/operator/publication" />
      <div className="no-print">
        <h1 className="publication-title">Monthly publication</h1>
        <p className="operator-subtitle">A dated draft of one finished month, saved as it was made. Nothing should be shared until someone reviews it.</p>
        {allowed && (
          <div className="report-toolbar publication-make">
            <label>Month{' '}
              <select className="report-account-select" value={month} onChange={e => setMonth(e.target.value)}>
                {finishedMonths(now).map(m => <option key={m} value={m}>{monthName(m)}</option>)}
              </select>
            </label>
            <button className="report-print" onClick={generate} disabled={busy}>{busy ? 'Working…' : 'Make a draft'}</button>
          </div>
        )}
        {msg && <p className={`view-status ${msg.type === 'error' ? 'view-status-error' : ''}`} role={msg.type === 'error' ? 'alert' : 'status'}>{msg.text}</p>}
        <ViewStatus state={state} what="snapshots" emptyText="No snapshots yet. Make a draft for a finished month." fetchedAt={list.at} now={now} onRetry={retry} />
        {list.rows?.length > 0 && (
          <div className="finds-table-wrap" tabIndex={0} role="region" aria-label="Saved snapshots (scrolls sideways)">
            <table className="finds-table">
              <caption>Saved snapshots, newest month first. A snapshot never changes; a newer draft is a new row.</caption>
              <thead><tr><th scope="col">Month</th><th scope="col">Made</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead>
              <tbody>
                {list.rows.map(s => (
                  <tr key={s.id}>
                    <th scope="row">{monthName(s.month)}</th>
                    <td>{when(s.created_at)} by {s.created_by}</td>
                    <td>{s.status === 'reviewed' ? `Reviewed by ${s.reviewed_by}` : 'Draft'}</td>
                    <td><button type="button" className="link-btn" onClick={() => read(s.id)} aria-current={open?.id === s.id ? 'true' : undefined}>Read</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {open && (
        <>
          <PublicationSheet row={open} />
          <div className="report-toolbar no-print publication-actions">
            {open.status === 'draft' ? (
              <div className="publication-review">
                <label>
                  <input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />{' '}
                  I&apos;ve read every section and the limitations, and it names no person and holds no private text.
                </label>
                <button className="report-print" onClick={review} disabled={!checked || busy}>Mark reviewed</button>
              </div>
            ) : <span />}
            <div className="publication-buttons">
              <button className="report-print secondary" onClick={() => window.print()}>Print{open.status === 'draft' ? ' draft' : ''}</button>
              <button className="report-print secondary" onClick={download} disabled={open.status !== 'reviewed'} aria-describedby={open.status === 'reviewed' ? undefined : 'csv-why'}>Download CSV</button>
              {open.status !== 'reviewed' && <span id="csv-why" className="report-note">The CSV is for sharing, so it waits for review.</span>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function PublicationSheet({ row }) {
  const p = row.data;
  const r = p.report;
  const ch = p.changes;
  return (
    <article className="report-sheet publication-sheet">
      {row.status === 'draft'
        ? <p className="publication-draft">Draft, not reviewed. Don&apos;t share it.</p>
        : <p className="publication-reviewed">Reviewed by {row.reviewed_by} on {when(row.reviewed_at)}.</p>}
      <header className="report-head">
        <div>
          <h2 className="publication-month">Munchr monthly demand: {monthName(p.month)}</h2>
          <p className="report-meta">Made {when(p.generatedAt)} by {row.created_by} · {when(p.window.from)} to {when(p.window.to)}, Duke time</p>
          <p className="report-meta">{p.eventsRead.toLocaleString()} events read · {p.complete ? 'complete' : 'incomplete: part of the month failed to load'}</p>
        </div>
        <div className="report-brand">Munchr</div>
      </header>

      <section className="report-section">
        <h3>Top searches</h3>
        <List items={r.topSearches} label={i => i.product} count={i => `${i.count} searches`} empty="No searches this month." />
      </section>
      <section className="report-section highlight">
        <h3>Unmet local requests</h3>
        <List items={r.topRequests} label={i => i.product} empty="No requests this month."
          count={i => `${i.count} request${i.count === 1 ? '' : 's'}${i.intentType === 'other' ? '' : i.machinesStocking === 0 ? ' · not stocked' : ` · in ${i.machinesStocking}`}`} />
      </section>
      <section className="report-section">
        <h3>High-interest sites</h3>
        <List items={r.topBuildings} label={i => i.building} count={i => `${i.count} machine views`} empty="No machine views this month." />
        <p className="report-note">
          Peak hours: {p.peakHours.length ? p.peakHours.map(h => `${hourLabel(h.hour)} (${h.count})`).join(', ') : 'none yet'}.
        </p>
      </section>
      <section className="report-section">
        <h3>Changes from the {ch.days} days before</h3>
        {!ch.evidence.adequate
          ? <p className="report-note">Not compared: {ch.evidence.reasons.map(explainEvidence).join('; ')}.</p>
          : <List items={ch.items.slice(0, 5)} label={i => `${i.product}${i.isNew ? ' (new)' : ''}`}
              count={i => `${i.prior} → ${i.current} · ${i.change > 0 ? '+' : ''}${i.change.toFixed(1)} per 100 searches`} empty="Nothing reaches the minimum in either period." />}
        {ch.exams.map(x => <p key={x.name} className="report-note">Exam period: {x.name}, {x.from} to {x.to}.</p>)}
      </section>
      <section className="report-section">
        <h3>Limitations</h3>
        <ul className="report-reco-list">{p.limitations.map(l => <li key={l}>{l}</li>)}</ul>
      </section>
      <section className="report-section">
        <h3>Suggestions awaiting a decision</h3>
        {p.suggestions.length ? <ul className="report-reco-list">{p.suggestions.map(s => <li key={s}>{s}</li>)}</ul> : <p className="report-empty">None this month.</p>}
        <h3 className="report-subhead">Trial decisions</h3>
        {p.trials.recorded.length
          ? <ul className="report-reco-list">{p.trials.recorded.map((x, i) => <li key={i}>{x.product} at {x.machine}: {x.outcome} ({x.decidedOn})</li>)}</ul>
          : <p className="report-note">{p.trials.note}</p>}
      </section>
    </article>
  );
}

function List({ items, label, count, empty }) {
  if (!items.length) return <p className="report-empty">{empty}</p>;
  return (
    <ol className="report-list">
      {items.map(i => <li key={label(i)}><span className="ri-label">{label(i)}</span><span className="ri-count">{count(i)}</span></li>)}
    </ol>
  );
}
