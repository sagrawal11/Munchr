'use client';

// C01: "Did you find it?" One tap records Found it or Sold out (two when the result matched several products:
// outcome, then which one). Machine-level problems ask one optional follow-up. Everything is stored through
// /api/submit; the student sees the recorded time and Undo only once there's a receipt. No login, email,
// location or photo, and it can always be dismissed.
import { useEffect, useRef, useState } from 'react';
import { submit, newId, track } from '../../lib/analytics';
import { REPORT_OUTCOMES, DETAIL_LABELS, submitErrorMessage } from '../../lib/submissions';

const MORE = [
  { outcome: 'not_carried', label: "Doesn't carry it" },
  { outcome: 'cant_get_in', label: "Can't get in" },
  { outcome: 'broken', label: 'Machine broken' },
  { outcome: 'payment', label: 'Payment problem' },
];
const DETAIL_QUESTION = { cant_get_in: "What's stopping you?", broken: "What's wrong?", payment: 'Which payment failed?' };
const at = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/**
 * @param machine      the machine being asked about
 * @param products     candidate products ([] = machine-level problems only)
 * @param title        optional heading override (e.g. the return-from-directions banner)
 * @param searchId     the search this came from, if any (E01 link)
 * @param onReceipt    (machine, productName|null, evidence[]) => void, to refresh stock on the page
 * @param alternative  (machine, productName|null) => machine|null, the next credible option
 * @param onDirections (machine) => void
 * @param onDismiss    optional, called after "Not now"
 */
export default function ReportPrompt({ machine, products = [], title, searchId = null, onReceipt, alternative, onDirections, onDismiss }) {
  const [step, setStep] = useState('ask'); // ask | product | detail | sending | done | error | undone | dismissed
  const [choice, setChoice] = useState({ outcome: null, product: products.length === 1 ? products[0] : null });
  const [more, setMore] = useState(products.length === 0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const attempt = useRef(null); // { key, id }: a retry of the same choice reuses its submission id
  // The button just pressed disappears at each step, so keep keyboard and screen-reader focus on the prompt
  // (U04). Not on first render: the prompt never steals focus while a student is reading results.
  const root = useRef(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) root.current?.focus({ preventScroll: true });
    started.current = true;
  }, [step, more]);

  const send = async (outcome, product, detail = null) => {
    const key = `${outcome}|${product}|${detail}`;
    if (attempt.current?.key !== key) attempt.current = { key, id: newId() };
    setChoice({ outcome, product, detail });
    setStep('sending');
    const res = await submit({
      type: 'report', submission_id: attempt.current.id, machine_id: machine.id, outcome,
      product: REPORT_OUTCOMES[outcome].product ? product : null, detail, search_id: searchId,
    });
    if (!res.ok) { setError(submitErrorMessage(res.status, res.data?.error)); setStep('error'); return; }
    attempt.current = null;
    setResult(res.data);
    setStep('done');
    onReceipt?.(machine, REPORT_OUTCOMES[outcome].product ? product : null, res.data.evidence || []);
  };

  const pick = (outcome) => {
    const rule = REPORT_OUTCOMES[outcome];
    setChoice(c => ({ ...c, outcome }));
    if (rule.product && !choice.product) return setStep('product');
    if (rule.details) return setStep('detail');
    send(outcome, choice.product);
  };

  const undo = async () => {
    setStep('sending');
    const res = await submit({ type: 'undo', submission_id: result.receipt });
    if (!res.ok) { setError(submitErrorMessage(res.status, res.data?.error)); setStep('error'); return; }
    setStep('undone');
    onReceipt?.(machine, REPORT_OUTCOMES[choice.outcome].product ? choice.product : null, res.data.evidence || []);
  };

  const dismiss = () => {
    track.promptDismissed(String(machine.id), searchId ? { search_id: searchId } : {});
    setStep('dismissed');
    onDismiss?.();
  };

  if (step === 'dismissed') return null;
  const what = choice.product || (products.length === 1 ? products[0] : 'it');

  if (step === 'done') {
    const alt = ['sold_out', 'cant_get_in', 'broken', 'payment'].includes(choice.outcome) ? alternative?.(machine, choice.product) : null;
    const undoable = Date.now() < Date.parse(result.undo_until);
    return (
      <div className="report-prompt" role="status" ref={root} tabIndex={-1}>
        <p className="report-done">
          {choice.outcome === 'not_carried'
            ? `Thanks. We'll ask the operator to check; ${what} stays listed until then.`
            : `Thanks, recorded at ${at(result.received_at)}.`}
          {undoable && <button type="button" className="report-link" onClick={undo}>Undo</button>}
        </p>
        {alt && (
          <button type="button" className="report-alt" onClick={() => { track.alternativeChosen(String(alt.id), alt.building, searchId ? { search_id: searchId } : {}); onDirections?.(alt); }}>
            Next closest: {alt.building} · Get Directions
          </button>
        )}
      </div>
    );
  }
  if (step === 'undone') return <div className="report-prompt" role="status" ref={root} tabIndex={-1}><p className="report-done">Undone. Nothing was counted.</p></div>;

  return (
    <div className="report-prompt" ref={root} tabIndex={-1}>
      {step === 'error' && <p className="report-error" role="alert">{error}</p>}
      {(step === 'ask' || step === 'error') && (
        <>
          <p className="report-q">{title || (products.length ? `Did you find ${what}?` : 'Problem with this machine?')}</p>
          <div className="report-actions">
            {step === 'error' ? (
              <button type="button" className="report-btn" onClick={() => send(choice.outcome, choice.product, choice.detail)}>Try again</button>
            ) : products.length > 0 && (
              <>
                <button type="button" className="report-btn report-yes" onClick={() => pick('found')}>Found it</button>
                <button type="button" className="report-btn report-no" onClick={() => pick('sold_out')}>Sold out</button>
              </>
            )}
            {step === 'ask' && more && MORE.filter(m => products.length || !REPORT_OUTCOMES[m.outcome].product).map(m => (
              <button key={m.outcome} type="button" className="report-btn" onClick={() => pick(m.outcome)}>{m.label}</button>
            ))}
            {step === 'ask' && !more && <button type="button" className="report-link" onClick={() => setMore(true)}>Something else</button>}
            <button type="button" className="report-link" onClick={dismiss}>Not now</button>
          </div>
        </>
      )}
      {step === 'product' && (
        <>
          <p className="report-q">Which one?</p>
          <div className="report-actions">
            {products.map(p => <button key={p} type="button" className="report-btn" onClick={() => send(choice.outcome, p)}>{p}</button>)}
          </div>
        </>
      )}
      {step === 'detail' && (
        <>
          <p className="report-q">{DETAIL_QUESTION[choice.outcome]}</p>
          <div className="report-actions">
            {REPORT_OUTCOMES[choice.outcome].details.map(d => (
              <button key={d} type="button" className="report-btn" onClick={() => send(choice.outcome, choice.product, d)}>{DETAIL_LABELS[d] || d}</button>
            ))}
            <button type="button" className="report-link" onClick={() => send(choice.outcome, choice.product)}>Skip</button>
          </div>
        </>
      )}
      {step === 'sending' && <p className="report-q" aria-live="polite">Saving…</p>}
    </div>
  );
}
