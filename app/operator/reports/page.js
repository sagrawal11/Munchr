'use client';

// C03: student reports for review. Items that need a decision come first (held evidence, "doesn't carry it",
// machine problems, contradictions, bursts); each opens its evidence timeline with accept / reject / resolve.
// Every decision is reversible and written to the audit log; nothing is deleted.
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { resolveOperatorOrg, orgBlockMessage, logAudit } from '../../../lib/org';
import { buildQueue, rowActions, MODERATION_DEFAULTS } from '../../../lib/moderation';
import { DETAIL_LABELS } from '../../../lib/submissions';
import '../operator.css';
import '../audit/audit.css';
import './reports.css';
import OperatorNav from '../../../src/components/OperatorNav';

const FLAG_LABELS = {
  pending: 'Held for review', not_carried: "Says it isn't carried", machine_problem: 'Machine problem',
  contradiction: 'Reports disagree', burst: 'Burst of reports',
};
const KIND_LABELS = {
  sighting: 'Found it', sold_out: 'Sold out', not_carried: "Doesn't carry it", access: "Can't get in",
  equipment: 'Machine broken', payment: 'Payment problem', count: 'Count', refill: 'Refill', price: 'Price',
};
const ACTION_STATE = { accept: { moderation_state: 'accepted' }, reject: { moderation_state: 'rejected' } };
const when = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function ReportsReview() {
  const router = useRouter();
  const [session, setSession] = useState(null);
  const [org, setOrg] = useState(null);
  const [rows, setRows] = useState([]);
  const [openKey, setOpenKey] = useState(null);
  const [msg, setMsg] = useState(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) { router.replace('/operator/login'); return; }
      setSession(session);
      resolveOperatorOrg(supabase).then(setOrg);
    });
  }, [router]);

  const load = useCallback(async () => {
    const since = new Date(Date.now() - MODERATION_DEFAULTS.lookbackMs).toISOString();
    let q = supabase.from('observations')
      .select('id,machine_id,product_id,kind,source,detail,session_id,observed_at,received_at,expires_at,moderation_state,superseded_by, machines(name,building), products(name)')
      .gte('received_at', since)
      .or('source.eq.student,moderation_state.eq.pending')
      .order('received_at', { ascending: false })
      .limit(1000); // ponytail: one page; page through if a pilot week ever has more reports than this
    if (org.status === 'ok') q = q.eq('org_id', org.orgId);
    const { data, error } = await q;
    if (error) { setMsg({ type: 'error', text: 'Could not load reports. Has the submissions migration been applied?' }); return; }
    setRows(data || []);
    setNow(Date.now());
  }, [org]);

  useEffect(() => { if (session && org && !orgBlockMessage(org)) load(); }, [session, org, load]);

  const queue = useMemo(() => buildQueue(rows, { now }), [rows, now]);
  const toReview = queue.filter(i => i.needsReview);

  const act = async (row, action) => {
    const patch = ACTION_STATE[action] || { expires_at: new Date().toISOString() };
    const { error } = await supabase.from('observations').update(patch).eq('id', row.id);
    if (error) { setMsg({ type: 'error', text: `Couldn't ${action} that report. Nothing changed.` }); return; }
    await logAudit(supabase, `report.${action}`, row.id, {
      machine_id: row.machine_id, product_id: row.product_id, kind: row.kind, from: row.moderation_state, ...patch,
    });
    setMsg({ type: 'success', text: `${action === 'resolve' ? 'Resolved' : action === 'accept' ? 'Accepted' : 'Rejected'}: ${KIND_LABELS[row.kind] || row.kind} at ${row.machines?.name}.` });
    load();
  };

  if (!session || !org) return <div className="audit-center">Loading…</div>;
  if (orgBlockMessage(org)) return <div className="audit-center" role="alert">{orgBlockMessage(org)}</div>;

  const title = (i) => {
    const r = i.rows[0];
    return `${r.products?.name || KIND_LABELS[i.kind] || i.kind} · ${r.machines?.name || `Machine ${i.machineId}`}`;
  };

  return (
    <div className="operator-dashboard audit">
      <OperatorNav current="/operator/reports" />
      <div className="operator-header">
        <div>
          <h1>Student reports</h1>
          <p className="operator-subtitle">
            Last 7 days. {toReview.length ? `${toReview.length} need${toReview.length === 1 ? 's' : ''} a decision.` : 'Nothing needs a decision.'}
          </p>
        </div>
      </div>

      {msg && <div className={`audit-flash ${msg.type}`} role="status">{msg.text}</div>}
      {queue.length === 0 && <p className="audit-hint">No student reports yet.</p>}

      <ul className="review-list">
        {queue.map(i => (
          <li key={i.key} className={`review-item${i.needsReview ? ' needs' : ''}`}>
            <button className="review-head" aria-expanded={openKey === i.key} onClick={() => setOpenKey(openKey === i.key ? null : i.key)}>
              <span className="review-title">{title(i)}</span>
              <span className="review-meta">
                {i.rows.length} report{i.rows.length === 1 ? '' : 's'} · latest {when(i.rows[0].received_at)}
              </span>
              {i.flags.length > 0 && (
                <span className="review-flags">{i.flags.map(f => <span key={f} className={`review-flag flag-${f}`}>{FLAG_LABELS[f]}</span>)}</span>
              )}
            </button>
            {openKey === i.key && (
              <ol className="review-timeline" aria-label={`Evidence for ${title(i)}`}>
                {i.rows.map(r => (
                  <li key={r.id}>
                    <div className="review-row">
                      <strong>{KIND_LABELS[r.kind] || r.kind}</strong>
                      {r.detail && <> · {DETAIL_LABELS[r.detail] || r.detail}</>}
                      {' · '}{r.source}{r.session_id ? ` (tab ${r.session_id.slice(0, 4)})` : ''}
                      {' · '}{when(r.received_at)}
                    </div>
                    <div className="review-state">
                      {r.moderation_state === 'withdrawn' ? 'Withdrawn by the student (Undo)'
                        : r.superseded_by ? 'Replaced by a later answer from the same tab' : r.moderation_state}
                      {r.expires_at && Date.parse(r.expires_at) <= now && r.moderation_state === 'accepted' ? ' · no longer current' : ''}
                    </div>
                    <div className="audit-results">
                      {rowActions(r, now).map(a => <button key={a} onClick={() => act(r, a)}>{a[0].toUpperCase() + a.slice(1)}</button>)}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
