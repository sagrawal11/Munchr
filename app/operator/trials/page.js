'use client';

// X01–X03: an accepted suggestion becomes a trial, planned before the change; the trial is measured against its
// baseline and a comparison machine; and each one prints as a one-page case study the partner reviews before their
// name or numbers are used anywhere public. Every trial stays listed, failed and inconclusive ones included.
import { useState, useEffect, useCallback, useMemo, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { readCatalog } from '../../../lib/catalog';
import { fetchReportEvents } from '../../../lib/demandReport';
import { fetchSupplyEvidence } from '../../../lib/supply';
import { trialResult, trialTally, dateSpan, evidenceWindow, METRICS, OUTCOMES } from '../../../lib/trials';
import { ACTIONS } from '../../../lib/actions';
import { CAMPUS_TZ } from '../../../lib/hours';
import { resolveOperatorOrg } from '../../../lib/org';
import { viewState } from '../../../lib/operatorView';
import OperatorNav, { ViewStatus, useNow } from '../../../src/components/OperatorNav';
import '../operator.css';
import '../report/report.css';

const DAY = 86_400_000;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: CAMPUS_TZ });
const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const shortDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const when = (v) => new Date(v).toLocaleString('en-US', { timeZone: CAMPUS_TZ, dateStyle: 'medium', timeStyle: 'short' });
const pct = (x) => `${Math.round(x * 100)}%`;
const money = (n, currency = 'USD') => n.toLocaleString('en-US', { style: 'currency', currency });
const fmt = (metric, v, currency) => (v == null ? 'No data' : METRICS[metric].money ? money(v, currency || 'USD')
  : metric === 'units_per_day' ? v.toFixed(1) : pct(v));
// A change in a rate is in percentage points; in money or units, in the same unit.
const signed = (metric, v, currency) => {
  if (v == null) return 'Not available';
  const sign = v >= 0 ? '+' : '−';
  if (METRICS[metric].money) return `${sign}${money(Math.abs(v), currency || 'USD')}`;
  if (metric === 'units_per_day') return `${sign}${Math.abs(v).toFixed(1)}`;
  return `${sign}${Math.round(Math.abs(v) * 100)} points`;
};
const ERRORS = {
  23514: 'Check the plan: it can’t start before today, the baseline must end before it starts, and the review comes after the start. A hypothesis needs 10 or more characters.',
  22023: 'Only an accepted suggestion can become a trial.',
  42501: 'That decision or machine isn’t in your organization.',
};
function Field({ id, label, children }) {
  return <div className="trial-field"><label htmlFor={id}>{label}</label>{children}</div>;
}
const status = (x, now) => (x.outcome ? OUTCOMES[x.outcome] : today() < x.starts_on ? 'Planned' : dateSpan(x.starts_on, x.ends_on)[1] > now ? 'Running' : 'Awaiting an outcome');

function PlanForm({ decision, machines, email, onPlanned }) {
  const start = addDays(today(), 1);
  const [f, setF] = useState({
    hypothesis: `${ACTIONS[decision.action]}: ${decision.product || 'the product'}${decision.building ? ` at ${decision.building}` : ''} lowers the local gap there.`,
    owner: email || '', scope: '', product_added: decision.product || '', product_displaced: '',
    machine: decision.machine_id ?? '', comparison: '', baseline_from: addDays(start, -28), baseline_to: addDays(start, -1),
    starts: start, ends: addDays(start, 27), metric: 'local_gap_rate', guardrails: '', review: addDays(start, 7), other: '',
  });
  const [state, setState] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const machine = machines.find(m => String(m.id) === String(f.machine));
  const submit = async (e) => {
    e.preventDefault();
    setState({ busy: true });
    const { data, error } = await supabase.rpc('plan_trial', {
      p_decision: decision.id, p_hypothesis: f.hypothesis, p_owner: f.owner, p_scope: f.scope || `${machine?.name || 'The machine'} only`,
      p_product_added: f.product_added, p_product_displaced: f.product_displaced || null, p_machine: Number(f.machine),
      p_comparison: f.comparison ? Number(f.comparison) : null, p_baseline_from: f.baseline_from, p_baseline_to: f.baseline_to,
      p_starts: f.starts, p_ends: f.ends, p_metric: f.metric, p_guardrails: f.guardrails, p_review: f.review, p_other: f.other || null,
    });
    if (error) { setState({ error: ERRORS[error.code] || 'Couldn’t save the plan. Nothing was recorded.' }); return; }
    onPlanned(data);
  };
  return (
    <form className="report-section trial-form no-print" onSubmit={submit}>
      <h2 className="suggestion-heading">Plan a trial</h2>
      <p className="report-note">From the accepted suggestion “{ACTIONS[decision.action]}: {decision.product}{decision.building ? ` · ${decision.building}` : ''}”. The plan is saved before anything changes and can’t be edited afterwards.</p>
      <Field id="t-hypothesis" label="Hypothesis"><textarea id="t-hypothesis" value={f.hypothesis} onChange={set('hypothesis')} required minLength={10} maxLength={500} rows={2} /></Field>
      <Field id="t-owner" label="Owner"><input id="t-owner" value={f.owner} onChange={set('owner')} required minLength={2} maxLength={120} /></Field>
      <Field id="t-machine" label="Machine"><select id="t-machine" value={f.machine} onChange={set('machine')} required>
          <option value="">Choose a machine</option>
          {machines.map(m => <option key={m.id} value={m.id}>{m.name} ({m.building})</option>)}
        </select></Field>
      <Field id="t-scope" label="Scope"><input id="t-scope" value={f.scope} onChange={set('scope')} placeholder={`${machine?.name || 'The machine'} only`} maxLength={300} /></Field>
      <Field id="t-product-added" label="Product added"><input id="t-product-added" value={f.product_added} onChange={set('product_added')} required maxLength={120} /></Field>
      <Field id="t-product-it-replaces" label="Product it replaces"><select id="t-product-it-replaces" value={f.product_displaced} onChange={set('product_displaced')}>
          <option value="">None (a free slot)</option>
          {(machine?.products || []).map(p => <option key={p} value={p}>{p}</option>)}
        </select></Field>
      <Field id="t-comparison-machine" label="Comparison machine"><select id="t-comparison-machine" value={f.comparison} onChange={set('comparison')}>
          <option value="">None</option>
          {machines.filter(m => String(m.id) !== String(f.machine)).map(m => <option key={m.id} value={m.id}>{m.name} ({m.building})</option>)}
        </select></Field>
      <p className="report-note">Pick a comparison machine with similar traffic, hours, items and recent trend, where nothing else is planned to change.</p>
      <div className="trial-dates">
        <Field id="t-baseline-from" label="Baseline from"><input id="t-baseline-from" type="date" value={f.baseline_from} onChange={set('baseline_from')} required /></Field>
        <Field id="t-baseline-to" label="Baseline to"><input id="t-baseline-to" type="date" value={f.baseline_to} onChange={set('baseline_to')} required /></Field>
        <Field id="t-trial-starts" label="Trial starts"><input id="t-trial-starts" type="date" value={f.starts} min={today()} onChange={set('starts')} required /></Field>
        <Field id="t-trial-ends" label="Trial ends"><input id="t-trial-ends" type="date" value={f.ends} onChange={set('ends')} required /></Field>
        <Field id="t-review-on" label="Review on"><input id="t-review-on" type="date" value={f.review} onChange={set('review')} required /></Field>
      </div>
      <Field id="t-primary-measure" label="Primary measure"><select id="t-primary-measure" value={f.metric} onChange={set('metric')}>
          {Object.entries(METRICS).map(([k, m]) => <option key={k} value={k}>{m.label}{m.sales ? ' (needs a sales feed)' : ''}</option>)}
        </select></Field>
      <Field id="t-guardrails" label="Guardrails"><textarea id="t-guardrails" value={f.guardrails} onChange={set('guardrails')} required minLength={3} maxLength={500} rows={2} placeholder="When to stop early: e.g. reverse if total revenue falls two weeks running" /></Field>
      <Field id="t-other-planned-changes" label="Other planned changes"><textarea id="t-other-planned-changes" value={f.other} onChange={set('other')} maxLength={500} rows={2} placeholder="Price changes, other new products, holidays, exams" /></Field>
      <button className="report-print" disabled={state?.busy}>{state?.busy ? 'Saving…' : 'Save the plan'}</button>
      <p role="status" className={state?.error ? 'suggestion-error' : 'report-note'}>{state?.error || ''}</p>
    </form>
  );
}

function OutcomeForm({ trial, onSaved }) {
  const [outcome, setOutcome] = useState('continue');
  const [reason, setReason] = useState('');
  const [cost, setCost] = useState('');
  const [state, setState] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    setState({ busy: true });
    const { error } = await supabase.rpc('record_trial_outcome', { p_trial: trial.id, p_outcome: outcome, p_reason: reason, p_cost: cost || null });
    if (error) { setState({ error: error.code === '23514' ? 'Give a reason of 3 to 500 characters.' : 'Couldn’t record the outcome. Nothing was saved.' }); return; }
    onSaved();
  };
  return (
    <form className="trial-form no-print" onSubmit={save}>
      <Field id="t-decision" label="Decision"><select id="t-decision" value={outcome} onChange={e => setOutcome(e.target.value)}>
          {Object.entries(OUTCOMES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select></Field>
      <Field id="t-reason" label="Reason"><textarea id="t-reason" value={reason} onChange={e => setReason(e.target.value)} required minLength={3} maxLength={500} rows={2} /></Field>
      <Field id="t-cost" label="Operating cost"><input id="t-cost" value={cost} onChange={e => setCost(e.target.value)} maxLength={300} placeholder="e.g. two extra restock visits, 40 minutes" /></Field>
      <button className="report-print" disabled={state?.busy}>Record the outcome</button>
      <p role="status" className={state?.error ? 'suggestion-error' : 'report-note'}>{state?.error || ''}</p>
    </form>
  );
}

function CaseStudy({ trial, decision, result: r, machines, now, onChanged }) {
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = (id) => machines.find(m => m.id === id)?.name || `Machine ${id}`;
  const m = trial.primary_metric;
  const cur = r.cells.trial.before.currency || r.cells.trial.during.currency;
  const started = today() >= trial.starts_on;
  const review = async () => {
    setBusy(true);
    const { error } = await supabase.rpc('review_trial_case', { p_trial: trial.id });
    setBusy(false);
    if (!error) onChanged();
  };
  const cats = [...new Set([...Object.keys(r.cells.trial.before.byCategory), ...Object.keys(r.cells.trial.during.byCategory)])].sort();
  const delta = (c) => (c && c.before != null && c.after != null ? c.after - c.before : null);
  return (
    <article className="report-sheet trial-sheet" aria-labelledby="case-title">
      {!trial.partner_reviewed_by && <p className="publication-draft">Not reviewed by the partner. Don’t use their name or numbers in a pitch.</p>}
      {trial.partner_reviewed_by && <p className="publication-reviewed">Reviewed by the partner ({trial.partner_reviewed_by}, {when(trial.partner_reviewed_at)}).</p>}
      <header className="report-head">
        <h2 id="case-title">Trial: {trial.product_added} at {name(trial.machine_id)}</h2>
        <p className="report-note">{shortDate(trial.starts_on)} to {shortDate(trial.ends_on)} · {status(trial, now)}</p>
      </header>
      <section className="report-section">
        <h3>Prediction</h3>
        <p>{trial.hypothesis}</p>
        {decision && (
          <p className="report-note">From the suggestion “{ACTIONS[decision.action]}”{decision.score != null ? `, scored ${decision.score} on ${pct(decision.coverage)} of the weights (model ${decision.model_version})` : ''}: {decision.evidence?.sessions ?? 0} local sessions, {decision.evidence?.localGap ?? 0} with no usable option nearby, {decision.evidence?.requests ?? 0} requests. Accepted by {decision.decided_by}: “{decision.reason}”</p>
        )}
      </section>
      <section className="report-section">
        <h3>Plan</h3>
        <dl className="suggestion-facts trial-plan">
          <dt>Scope</dt><dd>{trial.scope}</dd>
          <dt>Change</dt><dd>Add {trial.product_added}{trial.product_displaced ? `, replacing ${trial.product_displaced}` : ' in a free slot'}</dd>
          <dt>Comparison</dt><dd>{trial.comparison_machine_id ? name(trial.comparison_machine_id) : 'None'}</dd>
          <dt>Baseline</dt><dd>{shortDate(trial.baseline_from)} to {shortDate(trial.baseline_to)} ({r.baselineDays} days)</dd>
          <dt>Measure</dt><dd>{METRICS[m].label}</dd>
          <dt>Guardrails</dt><dd>{trial.guardrails}</dd>
          <dt>Other changes</dt><dd>{trial.other_changes || 'None recorded'}</dd>
          <dt>Owner</dt><dd>{trial.owner}; review on {shortDate(trial.review_on)}</dd>
        </dl>
      </section>
      <section className="report-section">
        <h3>Result{r.running ? ' so far' : ''}</h3>
        <div className="finds-table-wrap" tabIndex={0} role="region" aria-label="Baseline and trial results">
          <table className="finds-table num-cols">
            <caption className="sr-only">{METRICS[m].label}, baseline and trial, at each machine</caption>
            <thead><tr><th scope="col">Machine</th><th scope="col">Baseline</th><th scope="col">Trial</th><th scope="col">Change</th></tr></thead>
            <tbody>
              <tr><th scope="row">{name(trial.machine_id)} (trial)</th><td>{fmt(m, r.trial.before, cur)}</td><td>{fmt(m, r.trial.after, cur)}</td><td>{signed(m, r.change, cur)}</td></tr>
              {r.comparison && <tr><th scope="row">{name(trial.comparison_machine_id)} (comparison)</th><td>{fmt(m, r.comparison.before, cur)}</td><td>{fmt(m, r.comparison.after, cur)}</td><td>{signed(m, delta(r.comparison), cur)}</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="trial-adjusted">Adjusted change: <strong>{signed(m, r.adjusted, cur)}</strong>{r.adjusted != null ? ' (the trial machine’s change minus the comparison machine’s)' : ''}</p>
        {METRICS[m].sales && !r.revenueClaim && <p className="report-note">Sales data doesn’t cover every day of both periods at both machines, so no change in revenue is claimed.</p>}
        <p className="report-note">Students who responded at {machines.find(x => x.id === trial.machine_id)?.building}: {r.cells.trial.before.responded} in the baseline, {r.cells.trial.during.responded} during the trial. Searches there: {r.cells.trial.before.searches} and {r.cells.trial.during.searches}.</p>
      </section>
      {cats.length > 0 && (
        <section className="report-section">
          <h3>Totals and categories at {name(trial.machine_id)}</h3>
          <ul className="report-list">
            <li>Total revenue: {r.cells.trial.before.revenue == null ? 'not totalled' : money(r.cells.trial.before.revenue, cur)} in the baseline, {r.cells.trial.during.revenue == null ? 'not totalled' : money(r.cells.trial.during.revenue, cur)} during the trial.</li>
            {cats.map(c => <li key={c}>{c}: {money(r.cells.trial.before.byCategory[c] || 0, cur)} then {money(r.cells.trial.during.byCategory[c] || 0, cur)}</li>)}
            <li>{trial.product_added}: {r.cells.trial.during.units ?? 'no'} units during the trial.</li>
          </ul>
        </section>
      )}
      <section className="report-section">
        <h3>Missing data</h3>
        {r.missing.length ? <ul className="report-list">{r.missing.map(x => <li key={x}>{x}</li>)}</ul> : <p>None: every period at both machines is covered.</p>}
      </section>
      <section className="report-section">
        <h3>Caveats</h3>
        <ul className="report-list">{r.caveats.map(x => <li key={x}>{x}</li>)}</ul>
      </section>
      <section className="report-section">
        <h3>Operator decision</h3>
        {trial.outcome ? (
          <>
            <p><strong>{OUTCOMES[trial.outcome]}</strong>: “{trial.outcome_reason}” ({trial.outcome_by}, {when(trial.outcome_at)})</p>
            <p>Operating cost: {trial.cost_note || 'not recorded'}</p>
          </>
        ) : started ? <OutcomeForm trial={trial} onSaved={onChanged} /> : <p>The trial hasn’t started; its outcome is recorded once it has.</p>}
      </section>
      <div className="report-toolbar no-print publication-actions">
        {trial.outcome && !trial.partner_reviewed_by && (
          <div className="publication-review">
            <label><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} /> The partner has read every section and agrees to how their name and numbers appear</label>
            <button className="report-print" onClick={review} disabled={!checked || busy}>Mark reviewed by the partner</button>
          </div>
        )}
        <button className="report-print secondary" onClick={() => window.print()}>Print{trial.partner_reviewed_by ? '' : ' (not reviewed)'}</button>
      </div>
    </article>
  );
}

// useSearchParams, not window.location: on a link from Suggestions the URL isn't updated yet at first render.
export default function TrialsPage() {
  return <Suspense fallback={<div className="stats-loading">Loading…</div>}><Trials /></Suspense>;
}

function Trials() {
  const router = useRouter();
  const params = useSearchParams();
  const [session, setSession] = useState(null);
  const [org, setOrg] = useState(null);
  const [data, setData] = useState({ loading: true });
  const selected = Number(params.get('trial')) || null;
  const planFor = Number(params.get('decision')) || null;
  const [result, setResult] = useState(null);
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
    setData(d => ({ ...d, loading: true }));
    const [trials, decisions, cat] = await Promise.all([
      supabase.from('trials').select('*').order('starts_on', { ascending: false }).limit(500),
      supabase.from('action_decisions').select('*').order('decided_at', { ascending: false }).limit(1000),
      readCatalog(supabase, orgId),
    ]);
    const error = trials.error || decisions.error || (cat.status !== 'ok' && { code: 'catalog' });
    if (error) { setData({ error, at: Date.now() }); return; }
    setData({ trials: trials.data, decisions: decisions.data, machines: cat.machines, at: Date.now() });
  }, [orgId]);
  useEffect(() => { if (orgId != null) load(); }, [orgId, load, tries]);

  const trial = data.trials?.find(x => x.id === selected) || null;
  // The selected trial's evidence, read a week either side of its periods (see evidenceWindow).
  useEffect(() => {
    if (!trial || !data.machines) { setResult(null); return; }
    let cancelled = false;
    const [from, until] = evidenceWindow(trial, Date.now());
    setResult({ loading: true });
    Promise.all([
      fetchSupplyEvidence(supabase, { orgId, from, until }),
      fetchReportEvents(supabase, { since: new Date(from).toISOString(), until: new Date(until).toISOString() }),
    ]).then(([ev, events]) => {
      if (cancelled) return;
      if ((ev.error && !ev.incomplete) || (events.error && !events.incomplete)) { setResult({ error: true }); return; }
      setResult({ value: trialResult(trial, { machines: data.machines, sales: ev.sales, events: events.data || [], now: Date.now() }), incomplete: ev.incomplete || events.incomplete });
    });
    return () => { cancelled = true; };
  }, [trial, data.machines, orgId]);

  const open = (id) => window.history.replaceState(null, '', `/operator/trials?trial=${id}`);
  const tally = useMemo(() => (data.trials ? trialTally(data.trials) : null), [data.trials]);

  if (!session) return <div className="stats-loading">Loading…</div>;
  const legacy = org?.status === 'legacy';
  const planDecision = planFor && data.decisions?.find(d => d.id === planFor);
  const state = legacy ? 'ready' : viewState({ org, loading: data.loading, error: data.error, data: data.trials, empty: data.trials?.length === 0 && !planDecision, fetchedAt: data.at, now });
  const retry = () => (org?.status === 'error' ? resolveOperatorOrg(supabase).then(setOrg) : setTries(n => n + 1));
  const name = (id) => data.machines?.find(m => m.id === id)?.name || `Machine ${id}`;

  return (
    <div className="report-page suggestion-page">
      <OperatorNav current="/operator/trials" />
      <h1 className="publication-title no-print">Trials</h1>
      <p className="operator-subtitle no-print">Each accepted suggestion tried on one machine: planned before the change, compared with its baseline and a comparison machine, and kept whatever the result.</p>
      {legacy && <p className="view-status view-status-error" role="alert">Trials need an organization, and this database predates them.</p>}
      <ViewStatus state={state} what="trials" count={data.trials?.length || 0} emptyText="No trials yet. Accept a suggestion and plan one from Suggestions." fetchedAt={data.at} now={now} onRetry={retry} />

      {planFor && data.decisions && !planDecision && <p className="view-status view-status-error no-print" role="alert">That decision isn’t in your organization.</p>}
      {planDecision && planDecision.decision !== 'accepted' && <p className="view-status view-status-error no-print" role="alert">Only an accepted suggestion can become a trial; this one was {planDecision.decision}.</p>}
      {planDecision?.decision === 'accepted' && data.machines && (
        <PlanForm decision={planDecision} machines={data.machines} email={session.user?.email} onPlanned={(id) => { load().then(() => open(id)); }} />
      )}

      {data.trials?.length > 0 && (
        <section className="report-section no-print">
          <h2 className="suggestion-heading">All trials</h2>
          <p className="report-note">{tally.total} in all: {Object.entries(OUTCOMES).map(([k, l]) => `${tally[k]} ${l.toLowerCase()}`).join(', ')}, {tally.open} without an outcome yet. Every trial counts when judging the suggestions, failed and inconclusive ones included.</p>
          <div className="finds-table-wrap" tabIndex={0} role="region" aria-label="Trials (scrolls sideways)">
            <table className="finds-table">
              <caption className="sr-only">Trials, newest first</caption>
              <thead><tr><th scope="col">Trial</th><th scope="col">Dates</th><th scope="col">Measure</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead>
              <tbody>
                {data.trials.map(x => (
                  <tr key={x.id}>
                    <th scope="row">{x.product_added} at {name(x.machine_id)}</th>
                    <td>{shortDate(x.starts_on)} to {shortDate(x.ends_on)}</td>
                    <td>{METRICS[x.primary_metric].label}</td>
                    <td>{status(x, now)}{x.partner_reviewed_by ? ', reviewed' : ''}</td>
                    <td><button type="button" className="link-btn" onClick={() => open(x.id)} aria-current={x.id === selected ? 'true' : undefined}>Open</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {trial && result?.loading && <p className="stats-loading">Measuring the trial…</p>}
      {trial && result?.error && <p className="view-status view-status-error" role="alert">Couldn’t read the trial’s sales and searches. <button className="report-link-btn" onClick={() => setTries(n => n + 1)}>Try again</button></p>}
      {trial && result?.value && (
        <>
          {result.incomplete && <p className="view-status view-status-error" role="alert">Only part of the evidence loaded; these results are incomplete.</p>}
          <CaseStudy trial={trial} decision={data.decisions?.find(d => d.id === trial.decision_id)} result={result.value} machines={data.machines} now={now} onChanged={() => setTries(n => n + 1)} />
        </>
      )}
    </div>
  );
}
