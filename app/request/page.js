'use client';

// Public, no-auth "request what you want" landing — the capture mechanism for low-traffic
// sites (offices/breakrooms) where there isn't enough crowd for in-app search to generate
// signal. Put a QR code on the machine pointing at /request?machine=<id> (optionally
// &building=&campus=). Each request is stored through POST /api/submit and acknowledged only once it
// has a receipt (B05); the receipt row also feeds one product_requested analytics event.

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { initialCatalog, loadCatalog } from '../../lib/catalogClient';
import { submit, newId, trackAppOpenedOnce } from '../../lib/analytics';
import { resolveRequestContext, submitErrorMessage } from '../../lib/submissions';
import './request.css';

function RequestForm() {
  const params = useSearchParams();

  // Resolve the link against the ACTIVE catalog, so a machine added or retired in the live feed is reflected
  // here too. `ready` waits for the live answer before calling an old code unknown.
  const [catalog, setCatalog] = useState(initialCatalog);
  const [ready, setReady] = useState(false);
  useEffect(() => { trackAppOpenedOnce(); }, []);
  useEffect(() => {
    let cancelled = false;
    loadCatalog().then(c => { if (!cancelled) { setCatalog(c); setReady(true); } });
    return () => { cancelled = true; };
  }, []);
  const linked = useMemo(() => resolveRequestContext({
    machineParam: params.get('machine'), buildingParam: params.get('building'), campusParam: params.get('campus'),
    machines: catalog.machines, ready,
  }), [params, catalog, ready]);

  // A conflicting link is resolved by the student: the machine on the code, or the other place it names.
  const [choice, setChoice] = useState(null);
  const ctx = choice || linked;
  const where = ctx.machine ? ctx.machine.building : ctx.building || (ctx.campus ? `${ctx.campus === 'west' ? 'West' : 'East'} Campus` : null);

  const [value, setValue] = useState('');
  const [status, setStatus] = useState('idle'); // idle | sending | done | error
  const [error, setError] = useState('');
  const [sent, setSent] = useState(null);
  // A retry of the same text reuses its submission id, so the server returns the same receipt (never two rows).
  const pending = useRef(null);

  const submitRequest = async (e) => {
    e.preventDefault();
    const q = value.trim();
    if (!q || status === 'sending') return;
    if (pending.current?.text !== q) pending.current = { text: q, id: newId() };
    setStatus('sending');
    setError('');
    const res = await submit({
      type: 'request', submission_id: pending.current.id, text: q,
      machine_id: ctx.machine ? ctx.machine.id : null, building: ctx.machine ? null : ctx.building, campus: ctx.campus,
    });
    if (res.ok) {
      pending.current = null;
      setSent({ text: q, where });
      setValue('');
      setStatus('done');
    } else {
      // Only a recorded request is acknowledged. The text stays put for another try.
      setError(submitErrorMessage(res.status, res.data?.error));
      setStatus('error');
    }
  };

  if (ctx.conflict) {
    const { machine, building } = ctx.conflict;
    return (
      <div className="req-card">
        <div className="req-brand">Munchr</div>
        <h1>Where do you want it?</h1>
        <p className="req-sub">This link points to two different places. Pick the one you mean.</p>
        <div className="req-choices">
          <button className="req-submit" onClick={() => setChoice({ machine, building: machine.building, campus: null, conflict: null })}>
            {machine.building}
          </button>
          <button className="req-again" onClick={() => setChoice({ machine: null, building, campus: null, conflict: null })}>
            {building || 'Anywhere on campus'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="req-card">
      <div className="req-brand">Munchr</div>

      {status === 'done' ? (
        <div className="req-done" role="status">
          <div className="req-check" aria-hidden="true">✓</div>
          <h1>Request recorded</h1>
          <p>
            <strong>{sent.text}</strong>{sent.where ? <> at <strong>{sent.where}</strong></> : null}. Operators see requests
            in their dashboard. The more people ask, the more likely it gets stocked.
          </p>
          <button className="req-again" onClick={() => setStatus('idle')}>Request another item</button>
        </div>
      ) : (
        <>
          <h1>Can&apos;t find what you want?</h1>
          <p className="req-sub">
            Tell us what you wish {where ? <>was at <strong>{where}</strong></> : 'was on campus'}.
            It helps the operator stock what people actually want.
          </p>
          {(linked.unknownMachine || linked.unknownBuilding) && !choice && (
            <p className="req-note">That code isn&apos;t in the current catalog, so this goes in as a request for {where || 'anywhere on campus'}.</p>
          )}
          <form onSubmit={submitRequest}>
            <label className="sr-only" htmlFor="req-text">What should it carry?</label>
            <input
              id="req-text"
              className="req-input"
              type="text"
              value={value}
              onChange={e => setValue(e.target.value)}
              placeholder="e.g. Celsius, Takis, Muscle Milk…"
              maxLength={80}
              autoFocus
              enterKeyHint="send"
              aria-describedby={error ? 'req-error' : undefined}
            />
            <button className="req-submit" type="submit" disabled={!value.trim() || status === 'sending'}>
              {status === 'sending' ? 'Sending…' : status === 'error' ? 'Try again' : 'Send request'}
            </button>
          </form>
          {error && <p id="req-error" className="req-error" role="alert">{error}</p>}
          <p className="req-privacy">Anonymous. Don&apos;t include your name, email or phone number; we remove them.</p>
        </>
      )}
    </div>
  );
}

export default function RequestPage() {
  return (
    <div className="req-page">
      <Suspense fallback={<div className="req-card"><div className="req-brand">Munchr</div></div>}>
        <RequestForm />
      </Suspense>
    </div>
  );
}
