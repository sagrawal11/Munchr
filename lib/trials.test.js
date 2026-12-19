import { describe, it, expect } from 'vitest';
import { adjustedChange, trialResult, trialTally, measure, dateSpan, evidenceWindow } from './trials.js';

// Fictional machines and a fictional trial (spec X02's worked example).
const machines = [
  { id: 2, name: 'Arts Annex', building: 'Arts Annex' },
  { id: 1, name: 'Wilkinson', building: 'Wilkinson' },
];
const trial = {
  machine_id: 2, comparison_machine_id: 1, product_added: 'Sprite',
  baseline_from: '2026-11-02', baseline_to: '2026-11-29', starts_on: '2026-12-01', ends_on: '2026-12-28',
  primary_metric: 'revenue_per_day',
};
const DAY = 86_400_000;
const after = Date.parse('2027-01-05T12:00:00Z');
// One sale a day at campus midnight, Nov 2 through Dec 29, from one import: the feed covers both periods whole.
function dailySales(machineId, before, during, extra = {}) {
  const out = [];
  const [start] = dateSpan('2026-11-02', '2026-11-02');
  for (let ms = start, i = 0; ms <= dateSpan('2026-12-29', '2026-12-29')[0]; ms += DAY, i++) {
    const inTrial = ms >= dateSpan('2026-12-01', '2026-12-01')[0];
    out.push({ machine_id: machineId, product: inTrial && machineId === 2 ? 'Sprite' : 'Water', quantity: 1, price: inTrial ? during : before,
      price_basis: 'line', currency: 'USD', identity: 'transaction', source: 'csv', source_row_id: `${machineId}-${i}`, import_id: 7,
      sold_at: new Date(ms).toISOString(), ...extra });
  }
  return out;
}
const sales = [...dailySales(2, 60, 67), ...dailySales(1, 54, 57)];

describe('X02 adjusted change', () => {
  it('is the trial machine\'s change minus the comparison machine\'s (spec worked example)', () => {
    expect(adjustedChange({ before: 60, after: 67 }, { before: 54, after: 57 })).toBe(4);
    expect(adjustedChange({ before: 60, after: 67 }, null)).toBeNull();
  });

  it('measures revenue per day with sales data at both machines, before and during', () => {
    const r = trialResult(trial, { machines, sales, now: after });
    expect(r.trial.before).toBeCloseTo(60);
    expect(r.trial.after).toBeCloseTo(67);
    expect(r.comparison.before).toBeCloseTo(54);
    expect(r.comparison.after).toBeCloseTo(57);
    expect(r.adjusted).toBeCloseTo(4);
    expect(r.revenueClaim).toBe(true);
    expect(r.missing).toEqual([]);
    expect(r.cells.trial.during.units).toBe(28); // units of the added product
    expect(r.cells.trial.during.byCategory).toEqual({ [Object.keys(r.cells.trial.during.byCategory)[0]]: 67 * 28 });
  });

  it('reads enough evidence to see the feed covered the last day of the trial', () => {
    // Coverage runs from an import's first sale to its last, so a read that stops at the trial's end
    // would make the last day look uncovered even though the feed ran on.
    const [from, until] = evidenceWindow(trial, after);
    const read = sales.filter(s => Date.parse(s.sold_at) >= from && Date.parse(s.sold_at) < until);
    const r = trialResult(trial, { machines, sales: read, now: after });
    expect(r.missing).toEqual([]);
    expect(r.trial.after).toBeCloseTo(67);
    expect(r.revenueClaim).toBe(true);
    expect(until).toBeLessThanOrEqual(after); // never past now
  });

  it('claims no revenue change when the feed misses days, and says which', () => {
    const gappy = sales.filter(s => !(s.sold_at >= '2026-12-10' && s.sold_at < '2026-12-20') || s.machine_id !== 2);
    const partial = gappy.map(s => (s.sold_at >= '2026-12-10' ? { ...s, import_id: 8 } : s)); // a second import after the gap
    const r = trialResult(trial, { machines, sales: partial, now: after });
    expect(r.revenueClaim).toBe(false);
    expect(r.missing.some(m => /Arts Annex \(trial machine\), trial period: sales data covers/.test(m))).toBe(true);
  });

  it('leaves out sales without a transaction ID and won\'t total two currencies', () => {
    const odd = [...sales, { ...sales[40], source_row_id: 'x1', identity: 'row' }, { ...sales[41], source_row_id: 'x2', currency: 'CAD' }];
    const r = trialResult(trial, { machines, sales: odd, now: after });
    expect(r.cells.trial.during.uncounted).toBe(1);
    expect(r.cells.trial.during.revenue).toBeNull();
    expect(r.trial.after).toBeNull();
    expect(r.adjusted).toBeNull();
    expect(r.missing.join(' ')).toMatch(/more than one currency/);
  });

  it('without a comparison machine, gives the raw change and says it isn\'t adjusted', () => {
    const r = trialResult({ ...trial, comparison_machine_id: null }, { machines, sales, now: after });
    expect(r.change).toBeCloseTo(7);
    expect(r.adjusted).toBeNull();
    expect(r.revenueClaim).toBe(false);
    expect(r.missing[0]).toMatch(/No comparison machine/);
  });

  it('reports a running trial so far', () => {
    const now = Date.parse('2026-12-15T05:00:00Z');
    const r = trialResult(trial, { machines, sales, now });
    expect(r.running).toBe(true);
    expect(r.during[1]).toBe(now);
    expect(r.missing[0]).toMatch(/runs until 2026-12-28; these are results so far/);
  });

  it('says a trial that hasn\'t started has nothing measured yet', () => {
    const r = trialResult(trial, { machines, sales, now: Date.parse('2026-11-30T12:00:00Z') });
    expect(r.missing[0]).toBe('The trial starts on 2026-12-01; nothing is measured yet.');
    expect(r.trial.after).toBeNull();
  });
});

describe('X02 without sales', () => {
  const at = (d, h) => `2026-${d}T${String(h).padStart(2, '0')}:00:00Z`;
  const searches = (building, day, gaps, total, tag) => Array.from({ length: total }, (_, i) => ({
    event_type: 'search_performed', origin_building: building, local_gap: i < gaps ? 'distance' : 'none',
    session_id: `${tag}${i}`, search_id: `${tag}${i}`, timestamp: at(day, 15 + (i % 5)),
  }));
  const events = [
    ...searches('Arts Annex', '11-10', 6, 10, 'a'), ...searches('Arts Annex', '12-10', 2, 10, 'b'),
    ...searches('Wilkinson', '11-10', 5, 10, 'c'), ...searches('Wilkinson', '12-10', 4, 10, 'd'),
    { ...searches('Arts Annex', '12-10', 0, 1, 'b')[0] }, // a duplicate search id counts once
  ];
  it('uses the local gap as a service outcome and claims no revenue', () => {
    const r = trialResult({ ...trial, primary_metric: 'local_gap_rate' }, { machines, events, now: after });
    expect(r.trial).toEqual({ before: 0.6, after: 0.2 });
    expect(r.comparison).toEqual({ before: 0.5, after: 0.4 });
    expect(r.adjusted).toBeCloseTo(-0.3);
    expect(r.revenueClaim).toBe(false);
    expect(r.caveats.at(-1)).toMatch(/no change in revenue is claimed/);
    expect(r.cells.trial.during.responded).toBe(10);
  });

  it('gives no rate on a thin sample, and says so', () => {
    const thin = events.filter(e => !(e.origin_building === 'Wilkinson' && e.timestamp.startsWith('2026-12')) || e.session_id === 'd0');
    const r = trialResult({ ...trial, primary_metric: 'local_gap_rate' }, { machines, events: thin, now: after });
    expect(r.comparison.after).toBeNull();
    expect(r.adjusted).toBeNull();
    expect(r.missing.join(' ')).toMatch(/Wilkinson \(comparison machine\), trial period: under 5 classified searches/);
  });

  it('counts confirmed finds of the added product at the machine', () => {
    const report = (q, i) => ({ event_type: 'availability_reported', query: q, machine_id: '2', product_id: 'sprite', session_id: `r${i}`, timestamp: at('12-12', 15) });
    const m = measure(machines[0], dateSpan('2026-12-01', '2026-12-28'), { product: 'Sprite', events: [0, 1, 2, 3].map(i => report('found', i)).concat([report('sold_out', 9)]) });
    expect(m.value.find_rate).toBeCloseTo(0.8);
    expect(m.value.revenue_per_day).toBeNull(); // no sales data is no revenue, not zero
    expect(m.units).toBeNull();
  });
});

describe('trialTally', () => {
  it('counts every trial, failed and inconclusive ones included', () => {
    expect(trialTally([{ outcome: 'expand' }, { outcome: 'inconclusive' }, { outcome: 'reverse' }, { outcome: null }]))
      .toMatchObject({ total: 4, expand: 1, inconclusive: 1, reverse: 1, open: 1, continue: 0 });
  });
});
