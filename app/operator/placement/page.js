'use client';

// G01–G03: where adding a product would put it within walking distance of more buildings, and what has to be
// checked before any site is suggested. Geographic coverage needs only the catalog, so it works before traffic;
// the demand-weighted modes need located demand and say so when there isn't enough.
import { useState, useEffect, useMemo, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase';
import { coverage, coverageRange, rankPlacements, siteChecks, siteVerdict, buildingPoints, demandOutside } from '../../../lib/coverage';
import { fetchReportEvents, placementDemand, DEMAND_DEFINITIONS } from '../../../lib/demandReport';
import { getMachineCampus } from '../../../lib/campus';
import { isOpenAt, campusTimeToUtc } from '../../../lib/hours';
import '../operator.css';
import '../sources/sources.css';
import OperatorNav from '../../../src/components/OperatorNav';

const CoverageMap = dynamic(() => import('../../../src/components/CoverageMap'), { ssr: false });
const LIMITS = [250, 500, 1000, 2000];
const TYPES = ['snack', 'drink', 'combo', 'cooler', 'micro_market', 'other'];
const STATE = { ok: 'OK', limited: 'Limited', fail: 'No', unknown: 'Not checked' };
const feet = (n) => `${Math.round(n).toLocaleString()} ft`;
const MIN_DEMAND = 5; // located sessions or requests before a weighting means anything; below it, buildings only
const plural = (n, word) => `${n} ${n === 1 ? word.replace(/s$/, '') : word}`;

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
  const [mode, setMode] = useState('geo');
  const [days, setDays] = useState(30);
  const [ev, setEv] = useState({});
  const weighted = mode !== 'geo';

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
  const loadEvents = useCallback(() => {
    setEv({ loading: true });
    fetchReportEvents(supabase, { since: new Date(Date.now() - days * 86400000).toISOString() })
      .then(({ data, error }) => setEv(error ? { error: true } : { events: data }), () => setEv({ error: true }));
  }, [days]);
  useEffect(() => { if (session && weighted) loadEvents(); }, [session, weighted, loadEvents]);

  const all = useMemo(() => cat.machines || [], [cat.machines]);
  const products = useMemo(() => [...new Set(all.flatMap(m => m.products || []))].sort(), [all]);
  const machines = useMemo(() => (campus === 'all' ? all : all.filter(m => getMachineCampus(m) === campus)), [all, campus]);
  const atMs = at ? campusTimeToUtc(at) : null;
  const known = products.includes(product);

  const view = useMemo(() => {
    if (!known) return null;
    const points = buildingPoints(machines);
    const inView = new Set(points.map(p => p.building));
    const listed = new Set(all.map(m => m.building));
    let demand = null;
    if (weighted && ev.events) {
      const d = placementDemand(ev.events, all, product, { definition: mode });
      const here = d.buildings.filter(b => inView.has(b.building));
      const located = here.reduce((s, b) => s + b.count, 0);
      demand = {
        ...d, here, located,
        elsewhere: d.buildings.filter(b => listed.has(b.building) && !inView.has(b.building)).reduce((s, b) => s + b.count, 0),
        enough: located >= MIN_DEMAND,
        outside: demandOutside(machines, product, d.buildings.filter(b => inView.has(b.building) || !listed.has(b.building)), { limitFt }),
      };
    }
    const weights = demand?.enough ? Object.fromEntries(demand.here.map(b => [b.building, b.count])) : undefined;
    const usable = atMs == null ? undefined : (m) => isOpenAt(m.hours, atMs) !== false;
    const base = coverage(machines, product, { limitFt, usable, weights });
    const range = coverageRange(machines, product, { at: atMs, limitFt });
    const byId = new Map(machines.map(m => [m.id, m]));
    const ranked = rankPlacements(machines, product, { limitFt, usable, weights })
      .filter(r => type === 'any' || byId.get(r.id).equipmentType === type)
      .map(r => ({ ...r, machine: byId.get(r.id), checks: siteChecks(byId.get(r.id), product) }))
      .map(r => ({ ...r, verdict: siteVerdict(r.checks) }));
    const untyped = machines.filter(m => !m.equipmentType).length;
    return { base, range, ranked, untyped, points, demand, weights };
  }, [known, all, machines, product, limitFt, type, atMs, weighted, mode, ev.events]);

  if (!session) return <div className="stats-loading">Loading…</div>;
  const top = view ? view.ranked.slice(0, 10) : [];
  const site = view && (view.ranked.find(r => r.id === siteId) || top[0]);
  const points = view && view.points.map(p => ({
    ...p, status: site?.newly.includes(p.building) ? 'newly' : view.base.covered.includes(p.building) ? 'covered' : 'uncovered',
  }));
  const rangeText = view && (view.range.low === view.range.high ? `${view.range.high}` : `${view.range.low}–${view.range.high}`);

  return (
    <div className="operator-dashboard">
      <OperatorNav current="/operator/placement" />
      <div className="operator-header">
        <div>
          <h1>Placement</h1>
          <p className="operator-subtitle">Geographic coverage · which buildings have a machine with the product within walking distance</p>
        </div>
        <div className="operator-header-right">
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
            <label>Mode
              <select value={mode} onChange={e => setMode(e.target.value)}>
                <option value="geo">Geographic coverage</option>
                <option value="sessions">Weighted by product-seeking sessions</option>
                <option value="requests">Weighted by local requests</option>
              </select>
            </label>
            {weighted && (
              <label>Demand from
                <select value={days} onChange={e => setDays(Number(e.target.value))}>
                  <option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
                </select>
              </label>
            )}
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
                {weighted && <DemandSummary ev={ev} demand={view.demand} base={view.base} limitFt={limitFt} days={days} retry={loadEvents} />}
                <p className="card-subtitle">
                  {view.weights ? 'Buildings are weighted by located demand only. ' : ''}Coverage counts buildings, not people: a residence hall can look well placed and serve few visitors. Distances
                  are straight lines from each building&apos;s centre (the mean of its machines). Item lists are what&apos;s
                  listed now, and most haven&apos;t been checked in person.
                </p>
              </div>

              <div className="analytics-card span-2">
                <h2>Sites that would cover the most buildings</h2>
                {top.length === 0 ? <p className="empty-state">No eligible machine{type !== 'any' ? ` of type ${type.replace('_', ' ')}` : ''} without it.</p> : (
                  <div className="sources-scroll" tabIndex={0} role="region" aria-label="Ranked sites (scrolls sideways)">
                    <table className="sources-table health-table">
                      <caption className="sources-caption">Sites ranked by {view.weights ? `newly reached ${DEMAND_DEFINITIONS[mode]}, then ` : ''}newly covered buildings, then distance saved</caption>
                      <thead><tr><th scope="col">Rank</th><th scope="col">Site</th>{view.weights && <th scope="col">New demand</th>}<th scope="col">New buildings</th><th scope="col">Distance saved</th><th scope="col">Checks</th></tr></thead>
                      <tbody>
                        {top.map((r, i) => (
                          <tr key={r.id} aria-current={site?.id === r.id ? 'true' : undefined}>
                            <td>{i + 1}</td>
                            <th scope="row"><button type="button" className="link-btn" onClick={() => setSiteId(r.id)}>#{r.id} {r.building}{r.machine.floor ? `, ${r.machine.floor}` : ''}</button></th>
                            {view.weights && <td>+{r.weighted}</td>}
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
                  {view.weights && (
                    <p className="placement-summary">
                      {view.base.demand} → <strong>{view.base.demand + site.weighted}</strong> of {view.demand.located} located {DEMAND_DEFINITIONS[mode]} within reach.
                    </p>
                  )}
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

              {view.demand && (view.demand.outside.newSites.length > 0 || view.demand.outside.unplaced.length > 0) && (
                <div className="analytics-card span-2">
                  <h2>Demand no existing machine can reach</h2>
                  {view.demand.outside.newSites.length > 0 && (
                    <>
                      <p className="card-subtitle">Seen in at least two weeks, beyond {limitFt.toLocaleString()} ft of every machine with it, and with no suitable machine within {limitFt.toLocaleString()} ft to add it to. Each is an estimate for a new machine in that building, not a recommendation.</p>
                      <ul className="placement-checks">
                        {view.demand.outside.newSites.map(d => <li key={d.building}><strong>{d.building}:</strong> {plural(d.count, DEMAND_DEFINITIONS[mode])} over {plural(d.weeks, 'weeks')}</li>)}
                      </ul>
                    </>
                  )}
                  {view.demand.outside.unplaced.length > 0 && (
                    <p className="card-subtitle">Not placed (no machine there to measure from): {view.demand.outside.unplaced.map(d => `${d.building} (${d.count})`).join(', ')}.</p>
                  )}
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

// The weighted modes' own state: loading, a failed read, too little located demand, or what the weights cover.
function DemandSummary({ ev, demand, base, limitFt, days, retry }) {
  if (ev.loading) return <p className="card-subtitle">Loading demand…</p>;
  if (ev.error || !demand) {
    return <p className="card-subtitle" role="alert">Couldn&apos;t load demand, so this is geographic coverage only. <button type="button" className="link-btn" onClick={retry}>Try again</button></p>;
  }
  const what = DEMAND_DEFINITIONS[demand.definition];
  const rest = [
    demand.unlocated > 0 && `${plural(demand.unlocated, what)} had no building and aren't placed`,
    demand.elsewhere > 0 && `${demand.elsewhere} came from buildings outside this campus filter`,
  ].filter(Boolean).join('; ');
  return (
    <>
      <p className="placement-summary">
        {demand.enough
          ? <><strong>{base.demand} of {demand.located}</strong> located {what} in the last {days} days were within {limitFt.toLocaleString()} ft of a machine with it.</>
          : <>Not enough located demand to weight by: {plural(demand.located, what)} from a building in the last {days} days ({MIN_DEMAND} needed). Ranked by buildings instead.</>}
      </p>
      {rest && <p className="card-subtitle">{rest[0].toUpperCase() + rest.slice(1)}.</p>}
    </>
  );
}

