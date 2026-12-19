'use client';

// H03 "How far people go": of searches with something usable, how many got directions, by the band from where the
// person started to the nearest usable machine, sliced by kind of product or Duke hour. The chosen machine's band
// is listed apart, since it needn't be the nearest. Used by /operator and /demo; data from report.distance.
import { useState } from 'react';
import { formatRate } from '../../lib/demandReport';

const LABEL = {
  under_250ft: 'Under 250 ft', '250_500ft': '250–500 ft', '500_1000ft': '500–1,000 ft', '1000_2000ft': '1,000–2,000 ft',
  '2000ft_plus': '2,000 ft or more', older: 'Older events (metre bands)', unknown: 'No starting point',
};
const hourLabel = (h) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
// Feet bands always show; the two catch-all rows only when they hold something.
const visible = (r) => (r.band !== 'older' && r.band !== 'unknown') || r.searches > 0;

export default function DistanceCard({ distance }) {
  const [slice, setSlice] = useState('all');
  const [kind, key] = slice === 'all' ? ['all'] : [slice[0], slice.slice(2)];
  const rows = kind === 'c' ? distance.byCategory[key] : kind === 'h' ? distance.byHour[key] : distance.all;
  const chosen = distance.selected.filter(s => s.directions > 0);
  return (
    <div className="analytics-card span-2">
      <h2>How far people go</h2>
      <p className="card-subtitle">
        Searches with something usable, by how far the nearest usable machine was from where the search started (the
        student&apos;s shared location, or a building picked in an earlier version of the app), and how many then got
        directions. Getting directions doesn&apos;t show how far anyone walked.
      </p>
      <label className="distance-filter">Show{' '}
        <select value={slice} onChange={e => setSlice(e.target.value)}>
          <option value="all">All searches</option>
          <optgroup label="Kind of product">
            {Object.keys(distance.byCategory).sort().map(c => <option key={c} value={`c:${c}`}>{c === 'Snack' ? 'Other' : c}</option>)}
          </optgroup>
          <optgroup label="Hour (Duke time)">
            {Object.keys(distance.byHour).map(Number).sort((a, b) => a - b).map(h => <option key={h} value={`h:${h}`}>{hourLabel(h)}</option>)}
          </optgroup>
        </select>
      </label>
      <div className="finds-table-wrap" tabIndex={0} role="region" aria-label="Directions by distance (scrolls sideways)">
        <table className="finds-table num-cols">
          <caption>A rate needs at least {distance.minSample} searches in the band.</caption>
          <thead><tr><th scope="col">Nearest usable</th><th scope="col">Searches</th><th scope="col">Got directions</th><th scope="col">Rate</th></tr></thead>
          <tbody>
            {rows.filter(visible).map(r => (
              <tr key={r.band}>
                <th scope="row">{LABEL[r.band]}</th><td>{r.searches.toLocaleString()}</td><td>{r.directed.toLocaleString()}</td>
                <td>{r.searches === 0 ? '—' : r.rate == null ? 'Too few' : formatRate(r.rate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="card-subtitle finds-weeks">
        {chosen.length > 0
          ? `Machine chosen for directions, all searches (not always the nearest): ${chosen.map(s => `${LABEL[s.band]} ${s.directions.toLocaleString()}`).join(' · ')}.`
          : 'No directions linked to a search yet.'}
        {distance.unlinked > 0 && ` ${distance.unlinked.toLocaleString()} older searches had no search id and aren't counted.`}
      </p>
    </div>
  );
}
