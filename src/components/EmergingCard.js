'use client';

// O02 "What's growing": each product's share of qualifying searches this period beside the period before, with the
// raw counts, for all searches or one weekday or time-of-day slice. Used by /operator and /demo; bySlice maps each
// DEMAND_SLICES key to emergingDemand()'s result.
import { useState } from 'react';
import { DEMAND_SLICES } from '../../lib/demandReport';
import { CAMPUS_TZ } from '../../lib/hours';

const per100 = (v) => (v == null ? '—' : `${v.toFixed(1)} per 100`);
const signed = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
const day = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: CAMPUS_TZ, month: 'short', day: 'numeric' });
const WINDOW = { current: 'this period', prior: 'the period before', both: 'both periods' };

function reason(r) {
  if (r.kind === 'incomplete') return 'part of the data failed to load';
  if (r.kind === 'thin') return `${r.window === 'prior' ? 'the period before' : 'this period'} has ${r.count} qualifying searches, under the ${r.min} a comparison needs`;
  return `nothing at all was recorded for ${r.hours} hours, ${day(r.from)} to ${day(r.to)} (a launch or an outage)`;
}

export default function EmergingCard({ bySlice }) {
  const [slice, setSlice] = useState('all');
  const e = bySlice[slice];
  return (
    <div className="analytics-card span-2">
      <h2>What&apos;s Growing</h2>
      <p className="card-subtitle">
        Each product&apos;s share of qualifying searches (every search but a building lookup, found or not) in the last
        {' '}{e.days} days, beside the {e.days} days before. Change is in searches per 100.
      </p>
      <label className="distance-filter">Show{' '}
        <select value={slice} onChange={ev => setSlice(ev.target.value)}>
          {Object.entries(DEMAND_SLICES).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
        </select>
      </label>
      {!e.evidence.adequate && (
        <p className="view-status view-status-partial">
          Not enough evidence to compare: {e.evidence.reasons.map(reason).join('; ')}. Counts are shown, changes aren&apos;t.
        </p>
      )}
      {e.exams.map(x => (
        <p key={x.name} className="card-subtitle finds-weeks">Exam period in {WINDOW[x.window]}: {x.name}, {x.from} to {x.to}.</p>
      ))}
      {e.items.length === 0 ? (
        <p className="card-subtitle">Nothing reaches {e.minGroup} searches in either period yet.</p>
      ) : (
        <div className="finds-table-wrap" tabIndex={0} role="region" aria-label="What's growing (scrolls sideways)">
          <table className="finds-table">
            <caption>
              {e.current.qualifying.toLocaleString()} qualifying searches this period, {e.prior.qualifying.toLocaleString()} before.
              {e.listed > e.items.length && ` The ${e.items.length} largest changes of ${e.listed}.`}
            </caption>
            <thead><tr><th scope="col">Product</th><th scope="col">This period</th><th scope="col">Before</th><th scope="col">Change per 100</th></tr></thead>
            <tbody>
              {e.items.map(i => (
                <tr key={i.product}>
                  <th scope="row">{i.product}{i.isNew && <span className="new-badge">new</span>}</th>
                  <td>{i.current.toLocaleString()} · {per100(i.currentPer100)}</td>
                  <td>{i.prior.toLocaleString()} · {per100(i.priorPer100)}</td>
                  <td>{e.evidence.adequate && i.change != null ? signed(i.change) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {e.suppressed > 0 && (
        <p className="card-subtitle finds-weeks">
          {e.suppressed.toLocaleString()} more {e.suppressed === 1 ? 'product has' : 'products have'} fewer than {e.minGroup} searches in both periods and {e.suppressed === 1 ? "isn't" : "aren't"} shown.
        </p>
      )}
    </div>
  );
}
