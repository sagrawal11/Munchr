'use client';

// G01–G02: where adding a product would put it within walking distance of more buildings, and what has to be
// checked before any site is suggested. Geographic coverage needs only the catalog, so it works before traffic.
import { useState, useEffect, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { coverage, coverageRange, rankPlacements, siteChecks, siteVerdict, buildingPoints } from '../../../lib/coverage';
import { getMachineCampus } from '../../../lib/campus';
import { isOpenAt, campusTimeToUtc } from '../../../lib/hours';
import '../operator.css';
import '../sources/sources.css';

const CoverageMap = dynamic(() => import('../../../src/components/CoverageMap'), { ssr: false });
const LIMITS = [250, 500, 1000, 2000];
const TYPES = ['snack', 'drink', 'combo', 'cooler', 'micro_market', 'other'];
const STATE = { ok: 'OK', limited: 'Limited', fail: 'No', unknown: 'Not checked' };
const feet = (n) => `${Math.round(n).toLocaleString()} ft`;

export default function PlacementPage() {
  const router = useRouter();
  const [session, setSession] = useState(null);
  const [cat, setCat] = useState({ loading: true });
  const [product, setProduct] = useState('');
  const [limitFt, setLimitFt] = useState(1000);
  const [campus, setCampus] = useState('all');
  const [type, setType] = useState('any');
  const [at, setAt] = useState('');
  const [siteId, setSiteId] = useState(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) router.replace('/operator/login');
      else setSession(session);
    });
  }, [router]);

  const load = useCallback(() => {
    setCat({ loading: true });
    fetch('/api/machines').then(r => r.json()).then(d => {
      setCat(Array.isArray(d.machines) ? { machines: d.machines } : { error: true });
    }).catch(() => setCat({ error: true }));
  }, []);
  useEffect(() => { if (session) load(); }, [session, load]);

  const all = useMemo(() => cat.machines || [], [cat.machines]);
  const products = useMemo(() => [...new Set(all.flatMap(m => m.products || []))].sort(), [all]);
  const machines = useMemo(() => (campus === 'all' ? all : all.filter(m => getMachineCampus(m) === campus)), [all, campus]);
  const atMs = at ? campusTimeToUtc(at) : null;
  const known = products.includes(product);

  const view = useMemo(() => {
    if (!known) return null;
    const usable = atMs == null ? undefined : (m) => isOpenAt(m.hours, atMs) !== false;
    const base = coverage(machines, product, { limitFt, usable });
    const range = coverageRange(machines, product, { at: atMs, limitFt });
    const byId = new Map(machines.map(m => [m.id, m]));
    const ranked = rankPlacements(machines, product, { limitFt, usable })
      .filter(r => type === 'any' || byId.get(r.id).equipmentType === type)
      .map(r => ({ ...r, machine: byId.get(r.id), checks: siteChecks(byId.get(r.id), product) }))
      .map(r => ({ ...r, verdict: siteVerdict(r.checks) }));
    const untyped = machines.filter(m => !m.equipmentType).length;
    return { base, range, ranked, untyped, points: buildingPoints(machines) };
  }, [known, machines, product, limitFt, type, atMs]);

  if (!session) return <div className="stats-loading">Loading…</div>;
  const top = view ? view.ranked.slice(0, 10) : [];
  const site = view && (view.ranked.find(r => r.id === siteId) || top[0]);
  const points = view && view.points.map(p => ({
    ...p, status: site?.newly.includes(p.building) ? 'newly' : view.base.covered.includes(p.building) ? 'covered' : 'uncovered',
  }));
  const rangeText = view && (view.range.low === view.range.high ? `${view.range.high}` : `${view.range.low}–${view.range.high}`);

  return (
    <div className="operator-dashboard">
      <div className="operator-header">
        <div>
          <h1>Placement</h1>
          <p className="operator-subtitle">Geographic coverage · which buildings have a machine with the product within walking distance</p>
        </div>
        <div className="operator-header-right">
          <button className="report-link-btn" onClick={() => router.push('/operator')}>← Dashboard</button>
        </div>
      </div>

      {cat.loading && <div className="stats-loading">Loading the catalog…</div>}
      {cat.error && (
        <div className="stats-loading" role="alert">
          Couldn&apos;t load the catalog. <button className="report-link-btn" onClick={load}>Try again</button>
        </div>
      )}
      {cat.machines && (
        <>
          <form className="analytics-card span-2 placement-controls" onSubmit={e => e.preventDefault()}>
            <label>Product
              <input list="placement-products" value={product} onChange={e => { setProduct(e.target.value); setSiteId(null); }} placeholder="e.g. Monster" />
              <datalist id="placement-products">{products.map(p => <option key={p} value={p} />)}</datalist>
            </label>
            <label>Within
              <select value={limitFt} onChange={e => setLimitFt(Number(e.target.value))}>{LIMITS.map(l => <option key={l} value={l}>{l.toLocaleString()} ft</option>)}</select>
            </label>
            <label>Campus
              <select value={campus} onChange={e => setCampus(e.target.value)}>
                <option value="all">All</option><option value="west">West</option><option value="east">East</option>
              </select>
            </label>
            <label>Machine type
              <select value={type} onChange={e => setType(e.target.value)}>
                <option value="any">Any</option>{TYPES.map(t => <option key={t} value={t}>{t.replace('_', ' ')}</option>)}
              </select>
            </label>
            <label>Open at (Duke time, optional)
              <input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} />
            </label>
          </form>

          {!view && <div className="analytics-card span-2"><p className="empty-state">{product ? `No machine lists "${product}". Pick a name from the list.` : 'Pick a product to see its coverage.'}</p></div>}
          {view && (
            <>
              <div className="analytics-card span-2" aria-live="polite">
                <h2>{product}</h2>
                <p className="placement-summary">
                  <strong>{rangeText} of {view.base.buildings}</strong> buildings have a machine with it within {limitFt.toLocaleString()} ft
                  {' '}({view.base.carriers} {view.base.carriers === 1 ? 'machine carries' : 'machines carry'} it{campus !== 'all' && `, ${campus} campus`}).
                </p>
                {view.range.low !== view.range.high && (
                  <p className="card-subtitle">The lower number counts only machines whose hours were checked and are open then; the upper also counts those whose hours nobody has checked.</p>
                )}
                <p className="card-subtitle">
                  Coverage counts buildings, not people: a residence hall can look well placed and serve few visitors. Distances
                  are straight lines from each building&apos;s centre (the mean of its machines). Item lists are what&apos;s
                  listed now, and most haven&apos;t been checked in person.
                </p>
              </div>

              <div className="analytics-card span-2">
                <h2>Sites that would cover the most buildings</h2>
                {top.length === 0 ? <p className="empty-state">No eligible machine{type !== 'any' ? ` of type ${type.replace('_', ' ')}` : ''} without it.</p> : (
                  <div className="sources-scroll" tabIndex={0} role="region" aria-label="Ranked sites (scrolls sideways)">
                    <table className="sources-table health-table">
                      <caption className="sources-caption">Sites ranked by newly covered buildings, then distance saved</caption>
                      <thead><tr><th scope="col">Rank</th><th scope="col">Site</th><th scope="col">New buildings</th><th scope="col">Distance saved</th><th scope="col">Checks</th></tr></thead>
                      <tbody>
                        {top.map((r, i) => (
                          <tr key={r.id} aria-current={site?.id === r.id ? 'true' : undefined}>
                            <td>{i + 1}</td>
                            <th scope="row"><button type="button" className="link-btn" onClick={() => setSiteId(r.id)}>#{r.id} {r.building}{r.machine.floor ? `, ${r.machine.floor}` : ''}</button></th>
                            <td>+{r.gain}</td>
                            <td>{feet(r.savedFt)}</td>
                            <td>{r.verdict.suitable ? `${r.verdict.open} open` : 'Not suitable'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {type !== 'any' && view.untyped > 0 && <p className="card-subtitle sources-notes">{view.untyped} machines have no checked type and are left out of this filter.</p>}
              </div>

              {site && (
                <div className="analytics-card span-2">
                  <h2>#{site.id} {site.building}</h2>
                  <p className="placement-summary">
                    {view.base.inRange} → <strong>{view.base.inRange + site.gain}</strong> of {view.base.buildings} buildings within {limitFt.toLocaleString()} ft
                    {site.gain > 0 ? `: newly ${site.newly.join(', ')}.` : '. It brings no building into range.'}
                  </p>
                  <p className="placement-verdict">
                    {site.verdict.suitable
                      ? `A candidate, not a recommendation: ${site.verdict.open} check${site.verdict.open === 1 ? '' : 's'} still open.`
                      : 'Not suitable as checked.'}
                  </p>
                  <ul className="placement-checks">
                    {site.checks.map(c => <li key={c.id}><strong>{c.label}: {STATE[c.state]}.</strong> {c.note}</li>)}
                  </ul>
                </div>
              )}

              <figure className="analytics-card span-2 placement-map-card">
                <div className="placement-map"><CoverageMap points={points} carriers={machines.filter(m => (m.products || []).includes(product))} site={site?.machine} /></div>
                <figcaption className="card-subtitle">
                  Map of the lists above: large green circles are buildings the chosen site newly covers, blue are already
                  covered, white dashed are not; small dark dots are machines that carry it; the orange ring is the site.
                </figcaption>
              </figure>

            </>
          )}
        </>
      )}
    </div>
  );
}
