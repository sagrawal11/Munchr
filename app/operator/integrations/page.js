'use client';

// D01–D03: one import path for every source. Pick what the file is (a mode), map its columns, settle which machine
// each row belongs to, check the import (a dry run of the very same database function), then import. The database
// takes the org from the sign-in, writes all of it or none of it, skips rows it already has and refuses a replay.
import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { parseCsv, csvRecords, guessMapping, ambiguousHeaders, IMPORT_MODES } from '../../../lib/integrations/csv';
import { nayaxRecords } from '../../../lib/integrations/nayax';
import { machinesFrom, resolveMachines, buildBatch, importBatch, sha256Hex } from '../../../lib/integrations/commit';
import { resolveOperatorOrg, orgBlockMessage, logAudit } from '../../../lib/org';
import { CAMPUS_TZ } from '../../../lib/hours';
import '../operator.css';
import './integrations.css';
import OperatorNav from '../../../src/components/OperatorNav';

const NONE = '';
const NAYAX_MODES = ['assortment', 'sales'];
const RUN_STATUS = { running: 'Running', imported: 'Imported', unchanged: 'No change since the last run', failed: 'Failed; nothing written', abandoned: 'Stopped: took too long' };
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export default function IntegrationsPage() {
  const router = useRouter();
  const [session, setSession] = useState(null);
  const [org, setOrg] = useState(null);
  const [existing, setExisting] = useState([]);
  const [provider, setProvider] = useState('csv');
  const [mode, setMode] = useState('assortment');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState(null); // { batch, result } from a dry run of exactly what would be imported
  const [imported, setImported] = useState(0); // bumps after each import, so the machine list includes what it made
  const [runs, setRuns] = useState([]); // D05: recent scheduled runs and their alerts

  const [fileName, setFileName] = useState(null);
  const [csvText, setCsvText] = useState('');
  const [headers, setHeaders] = useState([]);
  const [mapping, setMapping] = useState({});
  const [opts, setOpts] = useState({ timeZone: CAMPUS_TZ, currency: 'USD', priceBasis: '', refillBasis: '' });
  const [decisions, setDecisions] = useState({});

  const [nayaxToken, setNayaxToken] = useState('');
  const [nayaxEnv, setNayaxEnv] = useState('production');
  const [nayaxLoading, setNayaxLoading] = useState(false);
  const [nayaxCatalog, setNayaxCatalog] = useState(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) router.replace('/operator/login');
      else { setSession(session); resolveOperatorOrg(supabase).then(setOrg); }
    });
  }, [router]);

  // The org's machines and their listed slots: what rows can match, and which slots a full count must cover.
  const orgId = org?.status === 'ok' ? org.orgId : null;
  useEffect(() => {
    if (orgId == null) return;
    supabase.from('machines').select('id,name,building,org_id,external_id,source_provider, machine_inventory(slot,status,products(name))')
      .eq('org_id', orgId).then(({ data, error }) => {
        if (error) setMsg({ type: 'error', text: `Couldn't load your machines (${error.code}). Nothing can be matched until they load.` });
        else setExisting(data || []);
      });
    // Before the connector migration there's no table; the list just stays hidden.
    supabase.from('connector_runs').select('id,connector,started_at,status,alerts').eq('org_id', orgId)
      .order('started_at', { ascending: false }).limit(10).then(({ data }) => setRuns(data || []));
  }, [orgId, imported]);

  const records = useMemo(() => {
    if (provider === 'nayax') return nayaxCatalog ? nayaxRecords(nayaxCatalog, mode) : [];
    const required = IMPORT_MODES[mode].fields.filter(f => f.required).every(f => mapping[f.key]);
    return csvText && required && (mapping.machineName || mapping.machineExternalId) ? csvRecords(csvText, mapping) : [];
  }, [provider, mode, nayaxCatalog, csvText, mapping]);

  const machines = useMemo(() => resolveMachines(machinesFrom(records), existing, { orgId, provider })
    .map(m => ({ ...m, decision: decisions[m.ref] ?? m.decision })), [records, existing, orgId, provider, decisions]);

  // Any change to what would be imported throws the last check away.
  useEffect(() => { setCheck(null); }, [records, machines, opts, mode]);

  if (!session) return <div className="inv-center">Loading…</div>;
  const blocked = org && (orgBlockMessage(org) || (org.status === 'legacy' ? 'Imports need an organization, and this database predates them.' : null));
  const fields = IMPORT_MODES[mode].fields;
  const ambiguous = ambiguousHeaders(headers).filter(h => !Object.values(mapping).includes(h));
  const priced = provider === 'csv' ? !!mapping.price : mode === 'sales';
  const priceBasis = provider === 'nayax' ? 'line' : opts.priceBasis; // Nayax's SettlementValue is the transaction total
  const missing = [
    !records.length && (provider === 'csv' ? 'a file with the required columns mapped' : 'a Nayax pull'),
    mode === 'sales' && priced && !priceBasis && 'whether prices are per unit or the line total',
    priced && !/^[A-Z]{3}$/.test(opts.currency) && !mapping.currency && 'a three-letter currency',
    mode === 'refill' && !opts.refillBasis && 'whether the units are a change or a count after service',
  ].filter(Boolean);

  const pickMode = (m) => {
    setMode(m); setDecisions({});
    if (headers.length) setMapping(guessMapping(headers, m));
  };
  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const { headers: hdrs } = parseCsv(text);
    setFileName(file.name); setCsvText(text); setHeaders(hdrs); setMapping(guessMapping(hdrs, mode)); setDecisions({}); setMsg(null);
  };
  const setField = (field, header) => setMapping(m => ({ ...m, [field]: header || undefined }));

  const fetchNayax = async () => {
    setNayaxLoading(true); setMsg(null); setNayaxCatalog(null);
    try {
      const res = await fetch('/api/integrations/nayax', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ token: nayaxToken, env: nayaxEnv, includeSales: mode === 'sales' }),
      });
      const data = await res.json();
      if (!res.ok) { setMsg({ type: 'error', text: data.error || 'Nayax fetch failed' }); return; }
      setNayaxCatalog(data.catalog);
    } catch (e) {
      setMsg({ type: 'error', text: `Nayax fetch failed: ${e.message}` });
    } finally {
      setNayaxLoading(false);
    }
  };

  const slots = new Map();
  for (const m of existing) for (const i of m.machine_inventory || []) {
    if (!i.slot || i.status === 'retired' || !i.products) continue;
    const k = `${m.id}|${i.products.name}`;
    slots.set(k, [...(slots.get(k) || []), i.slot]);
  }

  const run = async (commit) => {
    setBusy(true); setMsg(null);
    try {
      const batch = check?.batch && commit ? check.batch : await buildBatch(records, {
        provider, mode, machines, slotsFor: (id, product) => slots.get(`${id}|${product}`) || [],
        digest: await sha256Hex(provider === 'csv' ? csvText : JSON.stringify(records)),
        currency: priced ? (opts.currency || undefined) : undefined, priceBasis, refillBasis: opts.refillBasis || undefined, timeZone: opts.timeZone,
      });
      const { data, error } = await importBatch(supabase, batch, { commit });
      if (error) {
        const text = error.code === '23505' ? `This exact ${provider === 'csv' ? 'file' : 'pull'} was already imported${error.details ? ` (${new Date(error.details).toLocaleString()})` : ''}. Nothing was changed.`
          : `${commit ? 'Import' : 'Check'} failed: ${error.message}. Nothing was changed.`;
        setMsg({ type: 'error', text }); setCheck(null); return;
      }
      if (!commit) { setCheck({ batch, result: data }); return; }
      logAudit(supabase, 'integration.import', `${provider}:${mode}`, { importId: data.importId, rowsNew: data.rowsNew, rowsHeld: data.rowsHeld });
      setMsg({ type: 'success', text: `Imported: ${plural(data.rowsNew, 'new row')}, ${plural(data.rowsUpdated, 'updated row')}, ${plural(data.rowsOverlap, 'row')} already here, ${plural(data.rowsHeld, 'row')} held.` });
      setCheck(null);
      setImported(n => n + 1);
    } catch (e) {
      setMsg({ type: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const attention = machines.filter(m => !m.match);
  return (
    <div className="operator-dashboard">
      <OperatorNav current="/operator/integrations" />
      <div className="operator-header">
        <div>
          <h1>Integrations</h1>
          <p className="operator-subtitle">Import a planogram, stock counts, sales or service records from a CSV or Nayax</p>
        </div>
      </div>

      {msg && <div className={`inv-flash ${msg.type}`} role={msg.type === 'error' ? 'alert' : 'status'}>{msg.text}</div>}
      {blocked && <div className="inv-flash error" role="alert">{blocked}</div>}

      <div className="integ-tabs">
        <button className={`integ-tab ${provider === 'csv' ? 'active' : ''}`} aria-pressed={provider === 'csv'} onClick={() => setProvider('csv')}>CSV export</button>
        <button className={`integ-tab ${provider === 'nayax' ? 'active' : ''}`} aria-pressed={provider === 'nayax'}
          onClick={() => { setProvider('nayax'); if (!NAYAX_MODES.includes(mode)) pickMode('assortment'); }}>Nayax API</button>
      </div>

      <div className="integ-card">
        <h2 className="inv-section-title">1. What is it?</h2>
        <fieldset className="integ-modes">
          <legend className="integ-hint">Each import is one kind of data. Remaining units only ever come from a count, never from sales.</legend>
          {Object.entries(IMPORT_MODES).filter(([k]) => provider === 'csv' || NAYAX_MODES.includes(k)).map(([k, v]) => (
            <label key={k} className="integ-mode">
              <input type="radio" name="mode" value={k} checked={mode === k} onChange={() => pickMode(k)} /> {v.label}
            </label>
          ))}
        </fieldset>
      </div>

      {provider === 'csv' && (
        <>
          <div className="integ-card">
            <h2 className="inv-section-title">2. Upload the export</h2>
            <label className="integ-upload">
              <input type="file" accept=".csv,text/csv" onChange={onFile} />
              {fileName ? fileName : 'Choose CSV file…'}
            </label>
          </div>
          {headers.length > 0 && (
            <div className="integ-card">
              <h2 className="inv-section-title">3. Map columns</h2>
              <p className="integ-hint">Product name, a machine name or ID, and every field marked * are needed.</p>
              {ambiguous.length > 0 && (
                <p className="integ-warn" role="note">
                  {ambiguous.map(h => `“${h}”`).join(', ')} could mean more than one thing (units sold, units left, units added), so {ambiguous.length === 1 ? "it isn't" : "they aren't"} mapped.
                  Pick the field below if you know, or leave {ambiguous.length === 1 ? 'it' : 'them'} out.
                </p>
              )}
              <div className="integ-map-grid">
                {fields.map(f => (
                  <label key={f.key} className="integ-map-row">
                    <span className="integ-field">{f.label}{f.required && <em className="integ-req"> *</em>}</span>
                    <select value={mapping[f.key] || NONE} onChange={e => setField(f.key, e.target.value)}>
                      <option value={NONE}>Not mapped</option>
                      {headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {provider === 'nayax' && (
        <div className="integ-card">
          <h2 className="inv-section-title">2. Pull from Nayax</h2>
          <p className="integ-hint">
            In Nayax Core → Account Settings → Security and Login → User Tokens → <strong>Show Token</strong>, copy it and paste below.
            Your token is used server-side only and never stored.
          </p>
          <div className="integ-map-grid">
            <label className="integ-map-row">
              <span className="integ-field">Lynx API token <em className="integ-req">*</em></span>
              <input type="password" value={nayaxToken} onChange={e => setNayaxToken(e.target.value)} placeholder="Bearer token from Nayax Core" />
            </label>
            <label className="integ-map-row">
              <span className="integ-field">Environment</span>
              <select value={nayaxEnv} onChange={e => setNayaxEnv(e.target.value)}>
                <option value="production">Production</option>
                <option value="qa">QA / sandbox</option>
              </select>
            </label>
          </div>
          <button className="inv-save-btn" disabled={!nayaxToken || nayaxLoading} onClick={fetchNayax}>
            {nayaxLoading ? 'Fetching from Nayax…' : `Fetch the ${mode === 'sales' ? 'sales' : 'planogram'}`}
          </button>
          {nayaxCatalog && <p className="integ-hint" role="status">{plural(records.length, 'row')} from {plural(nayaxCatalog.machines.length, 'machine')}.</p>}
        </div>
      )}

      {records.length > 0 && (
        <div className="integ-card">
          <h2 className="inv-section-title">{provider === 'csv' ? '4' : '3'}. Settle the details</h2>
          <div className="integ-map-grid">
            <label className="integ-map-row">
              <span className="integ-field">Times without a zone are</span>
              <select value={opts.timeZone} onChange={e => setOpts(o => ({ ...o, timeZone: e.target.value }))}>
                <option value={CAMPUS_TZ}>Duke time (Eastern)</option>
                <option value="UTC">UTC</option>
              </select>
            </label>
            {priced && (
              <label className="integ-map-row">
                <span className="integ-field">Currency when a row has none</span>
                <input value={opts.currency} maxLength={3} onChange={e => setOpts(o => ({ ...o, currency: e.target.value.toUpperCase() }))} />
              </label>
            )}
            {mode === 'sales' && priced && provider === 'csv' && (
              <label className="integ-map-row">
                <span className="integ-field">Each price is <em className="integ-req">*</em></span>
                <select value={opts.priceBasis} onChange={e => setOpts(o => ({ ...o, priceBasis: e.target.value }))}>
                  <option value="">Choose…</option>
                  <option value="unit">per unit</option>
                  <option value="line">the row&apos;s total</option>
                </select>
              </label>
            )}
            {mode === 'refill' && (
              <label className="integ-map-row">
                <span className="integ-field">The units are <em className="integ-req">*</em></span>
                <select value={opts.refillBasis} onChange={e => setOpts(o => ({ ...o, refillBasis: e.target.value }))}>
                  <option value="">Choose…</option>
                  <option value="delta">a change: units added (or removed, below zero)</option>
                  <option value="verified">a count after service</option>
                </select>
              </label>
            )}
          </div>

          <p className="integ-hint">
            {plural(machines.length - attention.length, 'machine')} matched by ID. {attention.length ? `${plural(attention.length, 'machine')} need a decision:` : ''}
          </p>
          {attention.length > 0 && (
            <div className="finds-table-wrap" tabIndex={0} role="region" aria-label="Machines to settle (scrolls sideways)">
              <table className="finds-table">
                <caption className="sr-only">Machines in this import that didn&apos;t match by ID</caption>
                <thead><tr><th scope="col">In the file</th><th scope="col">Use</th></tr></thead>
                <tbody>
                  {attention.map(m => (
                    <tr key={m.ref}>
                      <th scope="row">{m.name || m.ref}{m.building ? `, ${m.building}` : ''}{m.missingCoordinates ? ' (no coordinates)' : ''}</th>
                      <td>
                        <select aria-label={`Machine for ${m.name || m.ref}`} value={String(m.decision)}
                          onChange={e => setDecisions(d => ({ ...d, [m.ref]: /^\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value }))}>
                          <option value="skip">Leave its rows out</option>
                          {m.candidates.map(c => <option key={c.id} value={String(c.id)}>Your machine “{c.name}”, {c.building}</option>)}
                          <option value="new" disabled={m.missingCoordinates}>A new machine{m.missingCoordinates ? ' (needs coordinates)' : ''}</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {missing.length > 0 && <p className="integ-hint">Still needed: {missing.join('; ')}.</p>}
          <button className="inv-save-btn" disabled={busy || missing.length > 0 || !!blocked || org?.status !== 'ok'} onClick={() => run(false)}>
            {busy && !check ? 'Checking…' : 'Check the import'}
          </button>
        </div>
      )}

      {check && (
        <div className="integ-card">
          <h2 className="inv-section-title">What the import would do</h2>
          <p className="integ-hint">This is the database&apos;s own dry run: nothing has been written yet.</p>
          <div className="integ-preview">
            <PreviewStat value={check.result.machinesNew} label="New machines" />
            <PreviewStat value={check.result.machinesMatched} label="Matched machines" />
            <PreviewStat value={check.result.productsNew} label="New products" />
            <PreviewStat value={check.result.rowsNew} label="New rows" />
            <PreviewStat value={check.result.rowsUpdated} label="Updated slots" />
            <PreviewStat value={check.result.rowsOverlap} label="Already here" />
            <PreviewStat value={check.result.rowsHeld} label="Held" alert={check.result.rowsHeld > 0} />
          </div>
          {check.batch.incomplete > 0 && (
            <p className="integ-hint">{plural(check.batch.incomplete, 'product')} had only some slots counted, so {check.batch.incomplete === 1 ? 'it is' : 'they are'} recorded as in stock, without a total.</p>
          )}
          {check.result.held.length > 0 && (
            <details className="integ-errors">
              <summary>{plural(check.result.rowsHeld, 'held row')}: kept out, not guessed</summary>
              <ul>{check.result.held.slice(0, 50).map((h, i) => (
                <li key={i}>{h.row ? `Row ${h.row}: ` : ''}{[h.machine, h.product].filter(Boolean).join(', ')}{h.machine || h.product ? ': ' : ''}{h.reason}</li>
              ))}</ul>
            </details>
          )}
          <button className="inv-save-btn" disabled={busy || check.result.rowsNew + check.result.rowsUpdated + check.result.machinesNew === 0} onClick={() => run(true)}>
            {busy ? 'Importing…' : 'Import'}
          </button>
          <p className="integ-hint integ-after">All of it is written or none of it. Rows already imported are skipped, and the same file twice is refused.</p>
        </div>
      )}

      {runs.length > 0 && (
        <div className="integ-card">
          <h2 className="inv-section-title">Scheduled imports</h2>
          <p className="integ-hint">The latest runs of your verified feeds. A failed run writes nothing, and the last good data keeps its own time.</p>
          <div className="finds-table-wrap" tabIndex={0} role="region" aria-label="Scheduled runs (scrolls sideways)">
            <table className="finds-table">
              <caption className="sr-only">Recent scheduled import runs</caption>
              <thead><tr><th scope="col">Feed</th><th scope="col">Started (Duke time)</th><th scope="col">Result</th><th scope="col">Needs a look</th></tr></thead>
              <tbody>
                {runs.map(r => (
                  <tr key={r.id}>
                    <th scope="row">{r.connector}</th>
                    <td>{new Date(r.started_at).toLocaleString('en-US', { timeZone: CAMPUS_TZ, dateStyle: 'medium', timeStyle: 'short' })}</td>
                    <td>{RUN_STATUS[r.status] || r.status}</td>
                    <td>{r.alerts?.length ? r.alerts.map(a => <div key={a.kind}>{a.detail}</div>) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function PreviewStat({ value, label, alert }) {
  return (
    <div className={`integ-stat ${alert ? 'alert' : ''}`}>
      <span className="integ-stat-value">{(value ?? 0).toLocaleString()}</span>
      <span className="integ-stat-label">{label}</span>
    </div>
  );
}
