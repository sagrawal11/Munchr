'use client';

// R01–R03: suggestions tied to a product, a building and one window, fixes first. Each says why, what counts against
// it, the access and nearest alternative, how fresh and how sure it is, and a trial to run. The operator's decision
// and reason are recorded with the suggestion as it stood. Only slot changes are scored, and only within a group
// scored on the same factors; a score orders suggestions and is never a chance of success.
import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { readCatalog } from '../../../lib/catalog';
import { computeDemandReport, fetchReportEvents, emergingDemand, REPORT_DEFAULTS } from '../../../lib/demandReport';
import { demandVsSales, fetchSupplyEvidence } from '../../../lib/supply';
import { candidateActions, ACTIONS, FACTORS, MODEL_VERSION, REVIEW } from '../../../lib/actions';
import { CAMPUS_TZ, EXAM_PERIODS } from '../../../lib/hours';
import { resolveOperatorOrg } from '../../../lib/org';
import { viewState } from '../../../lib/operatorView';
import OperatorNav, { ViewStatus, useNow } from '../../../src/components/OperatorNav';
import '../operator.css';
import '../report/report.css';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();
const when = (v) => new Date(v).toLocaleString('en-US', { timeZone: CAMPUS_TZ, dateStyle: 'medium', timeStyle: 'short' });
const date = (v) => new Date(v).toLocaleDateString('en-US', { timeZone: CAMPUS_TZ, month: 'short', day: 'numeric' });
const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const pct = (x) => `${Math.round(x * 100)}%`;
const plural = (n, word) => `${n} ${n === 1 ? word : /(s|x|ch|sh)$/.test(word) ? `${word}es` : `${word}s`}`;
const FACTOR = Object.fromEntries(FACTORS.map(f => [f.id, f.label]));
const GAP = { distance: 'too far', access: 'doors limited', stockout: 'reported out', assortment: 'not carried nearby' };
const DECISION = { accepted: 'Accepted', rejected: 'Rejected', deferred: 'Deferred' };
const STATE = { ok: 'OK', limited: 'Limited', fail: 'No', unknown: 'Not checked' };
// Decisions that change what a machine holds can become a trial (X01).
const TRIAL = new Set(['add', 'expand', 'refill_earlier', 'rotate', 'adjust_slots', 'seasonal_change']);

function evidenceLine(c) {
  if (c.kind === 'fix_spelling') return `${plural(c.sessions, 'session')} searched "${c.term}"${c.places.length ? ` from ${c.places.join(', ')}` : ''}.`;
  const e = c.evidence;
  const why = Object.entries(e.reasons).filter(([, n]) => n).map(([k, n]) => `${n} ${GAP[k]}`).join(', ');
  return `${plural(e.localGap, 'session')} found no usable option nearby${why ? ` (${why})` : ''}; ${plural(e.requests, 'request')} for it here; ${plural(e.searches, 'search')} from ${c.building} in all.`;
}

function accessLine(c) {
  if (c.kind === 'fix_spelling') return 'Not a placement.';
  if (c.kind === 'investigate_site') return 'No machine here to check: doors, hours, power and space are unknown.';
  if (!c.site?.checks) return `${c.site.machine}, ${c.site.building}.`;
  return c.site.checks.map(k => `${k.label}: ${STATE[k.state]}`).join(' · ') + ` (${c.site.machine})`;
}

function nearestLine(c) {
  if (c.kind === 'fix_spelling') return '—';
  if (c.nearest) return `${c.nearest.machine} (${c.nearest.building}), ${c.nearest.ft.toLocaleString()} ft from ${c.building}.`;
  return c.carriers ? `Carried on campus, but ${c.building} has no machine to measure from.` : 'Nothing on campus carries it.';
}

function uncertaintyLine(c) {
  const parts = [];
  if (c.score != null) parts.push(`Scored on ${pct(c.coverage)} of the weights${c.missing.length ? `; missing ${c.missing.map(f => FACTOR[f].toLowerCase()).join(', ')}` : ''}.`);
  if (!c.ready) parts.push(`Below the review threshold (${REVIEW.sessions} sessions across ${REVIEW.days} days).`);
  if (c.evidence?.unclassified) parts.push(`${plural(c.evidence.unclassified, 'search')} from here predate gap tracking and aren't counted.`);
  if (c.stock) parts.push(`Current stock evidence: ${c.stock.replace('_', ' ')}.`);
  return parts.join(' ') || 'Counts only; nothing else is estimated.';
}

function DecisionForm({ c, onSaved }) {
  const [action, setAction] = useState(c.kind);
  const [decision, setDecision] = useState('accepted');
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState(null);
  const id = c.id.replace(/[^a-z0-9]+/g, '-');
  const save = async (e) => {
    e.preventDefault();
    setStatus({ busy: true });
    const { error } = await supabase.rpc('record_action_decision', {
      p_action_id: c.id, p_action: action, p_product: c.product, p_building: c.building, p_machine: c.site?.id ?? null,
      p_decision: decision, p_reason: reason, p_model: MODEL_VERSION, p_score: c.score ?? null, p_coverage: c.coverage ?? null,
      p_evidence: { sessions: c.sessions, days: c.days, ...c.evidence, raw: c.raw ?? null, countRank: c.countRank ?? null },
      p_from: c.from, p_until: c.until,
    });
    if (error) {
      setStatus({ error: error.code === '23514' ? 'Give a reason of 3 to 500 characters.' : "Couldn't record the decision. Nothing was saved." });
      return;
    }
    setReason('');
    setStatus({ saved: true });
    onSaved();
  };
  return (
    <form className="suggestion-form" onSubmit={save}>
      <fieldset>
        <legend>Decision</legend>
        {Object.entries(DECISION).map(([k, label]) => (
          <label key={k}><input type="radio" name={`d-${id}`} value={k} checked={decision === k} onChange={() => setDecision(k)} /> {label}</label>
        ))}
      </fieldset>
      <label htmlFor={`a-${id}`}>Action</label>
      <select id={`a-${id}`} value={action} onChange={e => setAction(e.target.value)}>
        {Object.entries(ACTIONS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      <label htmlFor={`r-${id}`}>Reason</label>
      <textarea id={`r-${id}`} value={reason} onChange={e => setReason(e.target.value)} required minLength={3} maxLength={500} rows={2} />
      <button className="report-print" disabled={status?.busy}>{status?.busy ? 'Saving…' : 'Record decision'}</button>
      <p role="status" className={status?.error ? 'suggestion-error' : 'report-note'}>{status?.error || (status?.saved ? 'Recorded.' : '')}</p>
    </form>
  );
}

function Suggestion({ c, decided, onSaved }) {
  return (
    <li className="suggestion">
      <details>
        <summary>
          <span className="suggestion-title">{ACTIONS[c.kind]}: {c.term ? `"${c.term}"` : c.product}{c.building ? ` · ${c.building}` : ''}</span>
          {c.score != null && <span className="suggestion-badge">Score {c.score} · #{c.countRank} by count</span>}
          {decided && <span className="suggestion-badge decided">{DECISION[decided.decision]}</span>}
          <span className="suggestion-reason">{c.reason}</span>
        </summary>
        <dl className="suggestion-facts">
          <dt>Evidence</dt><dd>{evidenceLine(c)}</dd>
          <dt>Against it</dt><dd>{c.counter.length ? c.counter.join(' ') : 'Nothing recorded against it.'}</dd>
          <dt>Access</dt><dd>{accessLine(c)}</dd>
          <dt>Nearest alternative</dt><dd>{nearestLine(c)}</dd>
          <dt>Freshness</dt><dd>{date(c.first)} to {date(c.last)}: {plural(c.sessions, 'session')} on {plural(c.days, 'day')}.</dd>
          <dt>Uncertainty</dt><dd>{uncertaintyLine(c)}</dd>
          {c.scenarios && (
            <>
              <dt>If it sold</dt>
              <dd>{c.scenarios.map(s => `${money(s.amount)} at ${pct(s.rate)}`).join(', ')} conversion of these sessions at {money(REPORT_DEFAULTS.avgVendPrice)}, before anything it displaces. Scenarios, not forecasts.</dd>
            </>
          )}
          <dt>Trial</dt><dd>{c.trial}</dd>
        </dl>
        {decided && (
          <p className="report-note">
            Last decision: {DECISION[decided.decision]} ({ACTIONS[decided.action]}) by {decided.decided_by}, {when(decided.decided_at)}: “{decided.reason}”
            {decided.decision === 'accepted' && TRIAL.has(decided.action) && <> <Link href={`/operator/trials?decision=${decided.id}`}>Plan a trial</Link></>}
          </p>
        )}
        <DecisionForm c={c} onSaved={onSaved} />
      </details>
    </li>
  );
}

function Section({ title, note, items, latest, onSaved }) {
  if (!items.length) return null;
  return (
    <section className="report-section">
      <h2 className="suggestion-heading">{title}</h2>
      {note && <p className="report-note">{note}</p>}
      <ol className="suggestion-list">{items.map(c => <Suggestion key={c.id} c={c} decided={latest.get(c.id)} onSaved={onSaved} />)}</ol>
    </section>
  );
}

export default function SuggestionsPage() {
  const router = useRouter();
  const [session, setSession] = useState(null);
  const [org, setOrg] = useState(null);
  const [days, setDays] = useState(30);
  const [view, setView] = useState({ loading: true });
  const [decisions, setDecisions] = useState([]);
  const [tries, setTries] = useState(0);
  const now = useNow();

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) { router.replace('/operator/login'); return; }
      setSession(session);
      resolveOperatorOrg(supabase).then(setOrg);
    });
  }, [router]);

  const readDecisions = useCallback(async () => {
    const { data, error } = await supabase.from('action_decisions')
      .select('id,action_id,action,decision,reason,decided_by,decided_at').order('decided_at', { ascending: false }).limit(1000);
    if (!error) setDecisions(data);
    return error;
  }, []);

  const orgId = org?.status === 'ok' ? org.orgId : null;
  const load = useCallback(async () => {
    setView({ loading: true });
    const until = Math.floor(Date.now() / HOUR) * HOUR;
    const from = until - days * DAY;
    // Twice the period of events: the period before is what the trend compares against.
    const [cat, events, ev, decErr] = await Promise.all([
      readCatalog(supabase, orgId),
      fetchReportEvents(supabase, { since: iso(from - days * DAY), until: iso(until) }),
      fetchSupplyEvidence(supabase, { orgId, from, until }),
      readDecisions(),
    ]);
    if (cat.status !== 'ok') { setView({ error: { code: 'catalog' }, at: Date.now() }); return; }
    const error = events.error || ev.error || decErr;
    const incomplete = events.incomplete || ev.incomplete;
    if (error && !incomplete) { setView({ error, at: Date.now() }); return; }
    if (error) console.error('Suggestions read stopped early:', error.code);
    const machines = cat.machines;
    const all = events.data || [];
    const current = all.filter(e => Date.parse(e.timestamp) >= from);
    const report = computeDemandReport(current, machines);
    const trend = emergingDemand(all, machines, { days, now: until, exams: EXAM_PERIODS, incomplete });
    const supply = demandVsSales({ machines, observations: ev.observations, sales: ev.sales, events: current, from, until, asOf: Date.now() });
    const result = candidateActions({ events: current, machines, from, until, distance: report.distance, trend, supply });
    setView({ result, incomplete, count: current.length, at: Date.now() });
  }, [orgId, days, readDecisions]);
  useEffect(() => { if (orgId != null) load(); }, [orgId, load, tries]);

  const latest = useMemo(() => {
    const m = new Map();
    for (const d of decisions) if (!m.has(d.action_id)) m.set(d.action_id, d);
    return m;
  }, [decisions]);

  if (!session) return <div className="stats-loading">Loading…</div>;
  const legacy = org?.status === 'legacy';
  const r = view.result;
  const total = r ? r.fixes.length + r.operations.length + r.slots.reduce((n, g) => n + g.items.length, 0) + r.collect.length : 0;
  const state = legacy ? 'ready' : viewState({ org, loading: view.loading, error: view.error, data: r, incomplete: view.incomplete, empty: total === 0, fetchedAt: view.at, now });
  const retry = () => (org?.status === 'error' ? resolveOperatorOrg(supabase).then(setOrg) : setTries(n => n + 1));
  const saved = () => { readDecisions(); };

  return (
    <div className="report-page suggestion-page">
      <OperatorNav current="/operator/suggestions" />
      <h1 className="publication-title">Suggestions</h1>
      <p className="operator-subtitle">What to fix or try, building by building, with the evidence for and against each, and what you decided.</p>
      {legacy && <p className="view-status view-status-error" role="alert">Suggestions need an organization, and this database predates them.</p>}
      {!legacy && (
        <div className="report-toolbar supply-toolbar">
          <label>Period{' '}
            <select className="report-account-select" value={days} onChange={e => setDays(Number(e.target.value))}>
              <option value={14}>Last 14 days</option>
              <option value={30}>Last 30 days</option>
            </select>
          </label>
          {r && <span className="report-note">{when(r.from)} to {when(r.until)}, Duke time · model {r.modelVersion}</span>}
        </div>
      )}
      <ViewStatus state={state} what="suggestions" count={view.count} emptyText="No local evidence in this period: nothing to suggest yet." fetchedAt={view.at} now={now} onRetry={retry} />

      {r && total > 0 && (
        <>
          <Section title="Fix these first" note="A term that matches no product, or stock reported out that nobody has checked, comes before any new slot." items={r.fixes} latest={latest} onSaved={saved} />
          <Section title="Refill earlier" note="A verified stockout while students nearby searched for it." items={r.operations} latest={latest} onSaved={saved} />
          {r.slots.map(g => (
            <Section
              key={g.used.join(',')}
              title={`Slot changes scored on ${g.used.map(f => FACTOR[f].toLowerCase()).join(', ')}`}
              note={`These cover ${pct(g.coverage)} of the model's weights${g.missing.length ? `; ${g.missing.map(f => FACTOR[f].toLowerCase()).join(', ')} ${g.missing.length === 1 ? 'isn’t' : 'aren’t'} available` : ''}. A score from 0 to 100 orders the suggestions in this group only. It isn't a chance of success, and groups scored on different factors aren't compared.`}
              items={g.items} latest={latest} onSaved={saved}
            />
          ))}
          <Section title="Collect more evidence" note={`Under ${REVIEW.sessions} sessions across ${REVIEW.days} days, so not ranked yet.`} items={r.collect} latest={latest} onSaved={saved} />
          <ul className="supply-notes">
            <li><strong>Local</strong> means searches made from a building the student chose, and requests for one. {r.unlocated ? `${plural(r.unlocated, 'product search')} had no building and aren't tied to any place here.` : ''}</li>
            <li><strong>In reach</strong> is {r.limitFt.toLocaleString()} ft, the same edge the search uses for a local gap. Site checks come from the field check; a free slot and the operator&apos;s agreement are never in the catalog.</li>
            <li>The count rank is the baseline: the same suggestions ordered by local sessions alone.</li>
          </ul>
        </>
      )}
    </div>
  );
}
