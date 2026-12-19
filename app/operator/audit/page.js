'use client';

// F01 field audit: a phone checklist for one stop at a time. Each cabinet at a stop is checked separately; each
// product records its own check time; opaque slots stay unknown. F02 adds an optional photo assist, off unless
// NEXT_PUBLIC_PHOTO_ASSIST=fixture: the photo stays on the phone, and only a test detector exists so far.
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { resolveOperatorOrg, orgBlockMessage, logAudit } from '../../../lib/org';
import { buildAuditWrites, EQUIPMENT_TYPES, PAYMENT_METHODS, ACCESS } from '../../../lib/fieldAudit';
import { parseHours, formatHours } from '../../../lib/hours';
import { proposeChecks, reviewMetrics, fixtureDetection, preparePhoto } from '../../../lib/photoAssist';
import '../operator.css';
import './audit.css';
import OperatorNav from '../../../src/components/OperatorNav';

const PHOTO_ASSIST = process.env.NEXT_PUBLIC_PHOTO_ASSIST === 'fixture';
const RESULTS = [
  { id: 'seen', label: 'Seen' },
  { id: 'empty', label: 'Empty slot' },
  { id: 'absent', label: 'Not here' },
  { id: 'unknown', label: "Can't see" },
];

export default function FieldAudit() {
  const router = useRouter();
  const [session, setSession] = useState(null);
  const [org, setOrg] = useState(null);
  const [machines, setMachines] = useState([]);
  const [products, setProducts] = useState([]);
  const [building, setBuilding] = useState('');
  const [machineId, setMachineId] = useState(null);
  const [done, setDone] = useState({});
  const [msg, setMsg] = useState(null);
  const [lastSave, setLastSave] = useState(null); // { machineId, name, ids } of the last save, for undo

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) { router.replace('/operator/login'); return; }
      setSession(session);
      resolveOperatorOrg(supabase).then(setOrg);
    });
  }, [router]);

  const load = useCallback(async () => {
    let query = supabase
      .from('machines')
      .select('id,name,building,floor,notes,asset_label,equipment_type,access,service_contact,payment_accepted,payment_not_accepted,hours,verified_at, machine_inventory(product_id, available, status, products(id,name))')
      .order('building');
    if (org.status === 'ok') query = query.eq('org_id', org.orgId);
    const [m, p] = await Promise.all([query, supabase.from('products').select('id,name').order('name')]);
    if (m.error || p.error) { setMsg({ type: 'error', text: 'Could not load machines. Have the field-audit and machine-hours migrations been applied?' }); return; }
    setMachines(m.data || []);
    setProducts(p.data || []);
  }, [org]);

  useEffect(() => { if (session && org && !orgBlockMessage(org)) load(); }, [session, org, load]);

  const buildings = useMemo(() => [...new Set(machines.map(m => m.building))].sort(), [machines]);
  const cabinets = machines.filter(m => m.building === building);
  const machine = machines.find(m => m.id === machineId) || null;

  // Undo withdraws that save's product checks: they stay in history but stop counting, so earlier evidence
  // stands again. Machine facts (floor, payment, hours) stay as saved.
  const undo = async () => {
    const { machineId: id, name, ids } = lastSave;
    setLastSave(null);
    const { data, error } = await supabase.from('observations').update({ moderation_state: 'withdrawn' }).in('id', ids).select('id');
    if (error || data?.length !== ids.length) { setMsg({ type: 'error', text: `Couldn't undo every product check for ${name}. Check them on the Reports page.` }); return; }
    await logAudit(supabase, 'field_audit.undo', String(id), { products: ids.length });
    setMsg({ type: 'success', text: `Undid ${name}: ${ids.length} product check${ids.length === 1 ? '' : 's'} withdrawn. Its machine facts stay as saved.` });
    load();
  };

  if (!session || !org) return <div className="audit-center">Loading…</div>;
  if (orgBlockMessage(org)) return <div className="audit-center" role="alert">{orgBlockMessage(org)}</div>;

  return (
    <div className="operator-dashboard audit">
      <OperatorNav current="/operator/audit" />
      <div className="operator-header">
        <div>
          <h1>Field check</h1>
          <p className="operator-subtitle">One cabinet at a time. Record only what you can see.</p>
        </div>
      </div>

      {msg && (
        <div className={`audit-flash ${msg.type}`} role="status">
          {msg.text}{' '}
          {lastSave?.ids.length > 0 && <button type="button" className="audit-undo" onClick={undo}>Undo this save</button>}
        </div>
      )}

      <label className="audit-field">
        <span>Stop (building)</span>
        <select value={building} onChange={e => { setBuilding(e.target.value); setMachineId(null); }}>
          <option value="">Choose a building…</option>
          {buildings.map(b => <option key={b} value={b}>{b}</option>)}
        </select>
      </label>

      {building && (
        <div className="audit-cabinets" role="group" aria-label="Cabinets at this stop">
          {cabinets.map(c => (
            <button key={c.id} type="button" className={`audit-cabinet ${c.id === machineId ? 'active' : ''}`} onClick={() => setMachineId(c.id)}>
              <strong>{c.name}</strong>
              <span>{c.floor || 'Floor not recorded'}{done[c.id] ? ' · checked ✓' : ''}</span>
            </button>
          ))}
          <p className="audit-hint">A cabinet that isn&apos;t listed? Add it in the inventory editor first, then check it here.</p>
        </div>
      )}

      {machine && (
        <Checklist
          key={machine.id}
          machine={machine}
          products={products}
          onSaved={(summary, ids) => {
            setLastSave({ machineId: machine.id, name: machine.name, ids });
            setDone(d => ({ ...d, [machine.id]: true }));
            setMsg({ type: 'success', text: `Saved ${machine.name}: ${summary}.` });
            setMachineId(null);
            load();
          }}
          onError={(text) => { setLastSave(null); setMsg({ type: 'error', text }); }}
        />
      )}
    </div>
  );
}

function Checklist({ machine, products, onSaved, onError }) {
  const tri = (id) => (machine.payment_accepted?.includes(id) ? 'yes' : machine.payment_not_accepted?.includes(id) ? 'no' : 'unknown');
  const [facts, setFacts] = useState({
    assetLabel: machine.asset_label || '', floor: machine.floor || '', landmark: machine.notes || '',
    equipmentType: machine.equipment_type || '', access: machine.access || '', serviceContact: machine.service_contact || '',
    hours: formatHours(machine.hours),
    payment: Object.fromEntries(PAYMENT_METHODS.map(m => [m.id, tri(m.id)])),
  });
  const listed = (machine.machine_inventory || [])
    .filter(i => i.products && i.available !== false && i.status !== 'retired')
    .map(i => ({ productId: i.products.id, name: i.products.name }))
    .filter((i, k, all) => all.findIndex(j => j.productId === i.productId) === k) // a product in two slots is checked once
    .sort((a, b) => a.name.localeCompare(b.name));
  const [rows, setRows] = useState(listed);
  const [checks, setChecks] = useState({}); // productId → { result, at }
  const [extra, setExtra] = useState('');
  const [saving, setSaving] = useState(false);

  const field = (key) => ({ value: facts[key], onChange: e => setFacts(f => ({ ...f, [key]: e.target.value })) });
  const mark = (productId, result, assisted = false) => setChecks(c => ({ ...c, [productId]: { result, at: new Date(), assisted } }));

  // F02 photo assist: proposals the reviewer accepts or edits here, at the machine.
  const [photo, setPhoto] = useState(null); // an object URL, in memory only
  const [proposal, setProposal] = useState(null);
  const [startedAt, setStartedAt] = useState(null);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo); }, [photo]);
  const onPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setPhoto(URL.createObjectURL(await preparePhoto(file)));
    } catch { onError("Couldn't read that photo. Use the checklist instead."); return; }
    setProposal(proposeChecks(fixtureDetection(rows), rows, products));
    setStartedAt(Date.now());
  };
  const accept = (s) => {
    if (!rows.some(r => r.productId === s.productId)) setRows(r => [...r, { productId: s.productId, name: s.name, added: true }]);
    mark(s.productId, 'seen', true);
  };
  const nameOf = (id) => rows.find(r => r.productId === id)?.name || products.find(p => p.id === id)?.name;

  const addSeen = () => {
    const p = products.find(x => x.name.toLowerCase() === extra.trim().toLowerCase());
    if (!p) { onError(`"${extra}" isn't in the product catalog yet. Add it in the inventory editor.`); return; }
    if (!rows.some(r => r.productId === p.id)) setRows(r => [...r, { productId: p.id, name: p.name, added: true }]);
    mark(p.id, 'seen');
    setExtra('');
  };

  const save = async () => {
    let writes;
    try {
      writes = buildAuditWrites({
        machineId: machine.id,
        facts,
        checks: Object.entries(checks).map(([productId, c]) => ({ productId: Number(productId), ...c })),
      });
    } catch (e) { onError(`${e.message}. Nothing was saved.`); return; }
    const { machine: update, observations } = writes;
    setSaving(true);
    const u = await supabase.from('machines').update(update).eq('id', machine.id).select('id');
    if (u.error || !u.data?.length) { setSaving(false); onError('Could not save this cabinet. Nothing was recorded; try again.'); return; }
    let ids = [];
    if (observations.length) {
      const o = await supabase.from('observations').insert(observations).select('id');
      if (o.error) { setSaving(false); onError('Machine facts saved, but the product checks failed. Re-check the products and save again.'); return; }
      ids = o.data.map(r => r.id);
    }
    await logAudit(supabase, 'field_audit.submit', String(machine.id), { products: observations.length });
    if (proposal) await logAudit(supabase, 'field_audit.photo_review', String(machine.id), reviewMetrics(proposal, checks, Date.now() - startedAt));
    setSaving(false);
    onSaved(`${observations.length} product check${observations.length === 1 ? '' : 's'}`, ids);
  };

  return (
    <section className="audit-checklist" aria-label={`Checklist for ${machine.name}`}>
      <h2>{machine.name}</h2>
      <label className="audit-field"><span>Asset label on the cabinet</span><input {...field('assetLabel')} maxLength={80} placeholder="e.g. CT-0042" /></label>
      <label className="audit-field"><span>Floor</span><input {...field('floor')} maxLength={80} /></label>
      <label className="audit-field"><span>Landmark</span><input {...field('landmark')} maxLength={300} placeholder="e.g. next to the elevators" /></label>
      <label className="audit-field">
        <span>Equipment type</span>
        <select {...field('equipmentType')}>
          <option value="">Not checked</option>
          {EQUIPMENT_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </label>
      <label className="audit-field">
        <span>Access</span>
        <select {...field('access')}>
          <option value="">Not checked</option>
          {ACCESS.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
      </label>
      <label className="audit-field">
        <span>Hours, campus time (blank = not checked)</span>
        <input {...field('hours')} maxLength={300} placeholder="Mon-Fri 07:00-23:00; Sat 10:00-18:00; 2026-12-24 closed  or  24/7" />
      </label>
      {facts.hours.trim() && !parseHours(facts.hours).ok && (
        <p className="audit-hint" role="alert">Can&apos;t read the hours yet: {parseHours(facts.hours).error}. Days not listed count as closed.</p>
      )}
      <label className="audit-field"><span>Service contact shown on the machine</span><input {...field('serviceContact')} maxLength={120} placeholder="Operator name, phone or URL" /></label>

      <fieldset className="audit-payments">
        <legend>Payment (only what you verified)</legend>
        {PAYMENT_METHODS.map(m => (
          <div key={m.id} className="audit-tri" role="radiogroup" aria-label={m.label}>
            <span>{m.label}</span>
            {['yes', 'no', 'unknown'].map(v => (
              <button key={v} type="button" role="radio" aria-checked={facts.payment[m.id] === v}
                className={facts.payment[m.id] === v ? 'on' : ''}
                onClick={() => setFacts(f => ({ ...f, payment: { ...f.payment, [m.id]: v } }))}>
                {v === 'yes' ? 'Accepted' : v === 'no' ? 'Not accepted' : '?'}
              </button>
            ))}
          </div>
        ))}
      </fieldset>

      {PHOTO_ASSIST && (
        <details className="audit-photo">
          <summary>Photo assist (optional, test detector)</summary>
          <p className="audit-hint">Photograph only the machine face: keep people, ID cards and payment screens out of the frame. The photo stays on this phone. Its location data is removed, it isn&apos;t uploaded, and it&apos;s gone when you leave this cabinet. No detector service is connected: this test detector doesn&apos;t read the photo.</p>
          <label className="audit-field"><span>Photo of the machine face</span><input type="file" accept="image/*" capture="environment" onChange={onPhoto} /></label>
          {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, never served or optimised */}
          {photo && <img src={photo} alt={`Your photo of ${machine.name}`} className="audit-photo-preview" />}
          {proposal?.opaque && <p className="audit-hint">The front is opaque, so nothing is proposed. Use the checklist.</p>}
          {proposal && !proposal.opaque && (
            <>
              <div className="audit-photo-table" tabIndex={0} role="region" aria-label="Listed and proposed">
                <table>
                  <caption>Listed now beside what the photo suggests. Accept or change each one in the checklist below.</caption>
                  <thead><tr><th scope="col">Product</th><th scope="col">Listed now</th><th scope="col">Photo suggests</th><th scope="col"><span className="sr-only">Accept</span></th></tr></thead>
                  <tbody>
                    {proposal.seen.map(s => (
                      <tr key={s.productId}>
                        <th scope="row">{s.name}</th><td>{s.listed ? 'Listed' : 'Not listed'}</td><td>Seen (slot {s.slot})</td>
                        <td>{checks[s.productId]?.assisted ? 'Accepted' : <button type="button" onClick={() => accept(s)} aria-label={`Accept ${s.name} as seen`}>Accept</button>}</td>
                      </tr>
                    ))}
                    {proposal.notSeen.map(id => (
                      <tr key={id}><th scope="row">{nameOf(id)}</th><td>Listed</td><td>Not read: check it yourself</td><td /></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {proposal.seen.length > 0 && <button type="button" className="audit-accept-all" onClick={() => proposal.seen.forEach(accept)}>Accept every suggested sighting</button>}
              <ul className="audit-hint">
                {proposal.uncertain.map((u, i) => <li key={`u${i}`}>Slot {u.slot}: {u.name || `"${u.text}"`} is uncertain ({u.flags.join(', ').replace(/_/g, ' ')}). Check it yourself.</li>)}
                {proposal.unrecognized.map((u, i) => <li key={`r${i}`}>Slot {u.slot}: &ldquo;{u.text}&rdquo; isn&apos;t a catalog product.</li>)}
                {proposal.emptySlots.length > 0 && <li>Empty slot{proposal.emptySlots.length === 1 ? '' : 's'} {proposal.emptySlots.join(', ')}: which product belongs there isn&apos;t guessed.</li>}
              </ul>
            </>
          )}
        </details>
      )}

      <h3>Visible assortment</h3>
      {rows.length === 0 && <p className="audit-hint">No products on record for this cabinet. Add what you can see below.</p>}
      <ul className="audit-products">
        {rows.map(r => (
          <li key={r.productId}>
            <span className="audit-product-name">{r.name}{r.added ? ' (new here, needs review)' : ''}</span>
            <div className="audit-results" role="radiogroup" aria-label={r.name}>
              {RESULTS.map(x => (
                <button key={x.id} type="button" role="radio" aria-checked={checks[r.productId]?.result === x.id}
                  className={checks[r.productId]?.result === x.id ? 'on' : ''} onClick={() => mark(r.productId, x.id)}>
                  {x.label}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <div className="audit-add">
        <input list="audit-product-names" value={extra} onChange={e => setExtra(e.target.value)} placeholder="Another product you can see" />
        <datalist id="audit-product-names">{products.map(p => <option key={p.id} value={p.name} />)}</datalist>
        <button type="button" onClick={addSeen} disabled={!extra.trim()}>Add as seen</button>
      </div>

      <button type="button" className="audit-save" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save this cabinet'}</button>
    </section>
  );
}
