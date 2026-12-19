import { describe, it, expect } from 'vitest';
import { candidateActions, scoreFactors, scaleCohort, distanceSensitivity, revenueScenarios, LIMIT_FT } from './actions.js';

// Fictional campus. Perkins and Wilkinson are 1,277 ft apart (beyond the 820 ft reach); Gross Hall is far west.
const machines = [
  { id: 1, name: 'Perkins Lobby', building: 'Perkins', location: [36.0025, -78.9385], products: ['Celsius', 'Doritos', 'Diet Coke'], access: 'public', equipmentType: 'combo' },
  { id: 2, name: 'Wilkinson 1F', building: 'Wilkinson', location: [36.0060, -78.9385], products: ['Doritos'], access: 'public', equipmentType: 'combo' },
  { id: 3, name: 'Gross Hall', building: 'Gross Hall', location: [36.0010, -78.9500], products: ['Celsius'] },
];
const from = Date.parse('2026-12-01T05:00:00Z');
const until = Date.parse('2026-12-15T05:00:00Z');
const at = (d, h = 15) => `2026-12-0${d}T${String(h).padStart(2, '0')}:00:00Z`;
let n = 0;
const search = (query, origin, gap, d, extra = {}) => ({
  event_type: gap === 'assortment' ? 'no_results_returned' : 'search_performed', query, origin_building: origin,
  local_gap: gap, session_id: `s${++n}`, search_id: `q${n}`, timestamp: at(d), ...extra,
});
const request = (query, building, d, session = `r${++n}`) => ({
  event_type: 'product_requested', query, desired_building: building, building_id: building, session_id: session, timestamp: at(d),
});
// Five sessions over three days: the review threshold.
const five = (make) => [2, 2, 3, 4, 4].map(d => make(d));
const run = (events, opts = {}) => candidateActions({ events, machines, from, until, ...opts });
const all = (r) => [...r.fixes, ...r.operations, ...r.slots.flatMap(g => g.items), ...r.collect];

describe('R02 score', () => {
  it('is 100 × the weighted mean of the available factors, with the share of weights shown (spec score test)', () => {
    const s = scoreFactors({ localGap: 0.8, requests: 0.6 });
    expect(s.score).toBe(71); // 100 × (30 × 0.8 + 25 × 0.6) / 55
    expect(s.coverage).toBeCloseTo(0.55);
    expect(s.missing).toEqual(['coverage', 'distance', 'trend', 'sales']);
  });

  it('scales each factor to 0–1 within the cohort, and leaves a missing factor missing', () => {
    const rows = scaleCohort([
      { raw: { localGap: 10, trend: -4, sales: null }, scaled: {} },
      { raw: { localGap: 5, trend: 2, sales: null }, scaled: {} },
    ]);
    expect(rows.map(r => r.scaled.localGap)).toEqual([1, 0.5]);
    expect(rows.map(r => r.scaled.trend)).toEqual([0, 1]);
    expect(rows[0].scaled.sales).toBeNull();
  });

  it('measures distance sensitivity only where both bands have a rate', () => {
    const table = [{ band: 'under_250ft', rate: 0.4 }, { band: '500_1000ft', rate: 0.1 }, { band: '1000_2000ft', rate: null }];
    expect(distanceSensitivity(table, '500_1000ft')).toBeCloseTo(0.75);
    expect(distanceSensitivity(table, '1000_2000ft')).toBeNull();
    expect(distanceSensitivity(null, '500_1000ft')).toBeNull();
  });

  it('gives revenue as scenarios before displacement, and none without a price (spec example)', () => {
    expect(revenueScenarios(1000, 2.5).map(s => s.amount)).toEqual([125, 375, 750]);
    expect(revenueScenarios(1000, null)).toBeNull();
    expect(revenueScenarios(0, 2.5)).toBeNull();
  });
});

describe('R01 candidate actions', () => {
  it('ties each suggestion to a product, a building, the window and a reason', () => {
    const r = run(five(d => search('Celsius', 'Wilkinson', 'distance', d, { distance_band: '1000_2000ft' })));
    const [c] = r.slots[0].items;
    expect(c).toMatchObject({ kind: 'expand', product: 'Celsius', building: 'Wilkinson', from: new Date(from).toISOString(), until: new Date(until).toISOString() });
    expect(c.site.machine).toBe('Wilkinson 1F');
    expect(c.reason).toBe('No usable Celsius within 820 ft of Wilkinson: 5 sessions from Wilkinson searched for it. The nearest is 1,277 ft away.');
    expect(c.nearest).toMatchObject({ machine: 'Perkins Lobby' });
    expect(LIMIT_FT).toBe(820);
  });

  it('fixes a misspelling before any slot, and never turns it into an add', () => {
    const r = run([...five(d => search('celcius', 'Wilkinson', null, d))]);
    expect(r.fixes).toHaveLength(1);
    expect(r.fixes[0]).toMatchObject({ kind: 'fix_spelling', term: 'celcius', product: 'Celsius', places: ['Wilkinson'] });
    expect(r.fixes[0].reason).toMatch(/"celcius" matches no product; 5 sessions searched it, and it looks like Celsius/);
    expect(all(r).filter(c => c.kind === 'add' || c.kind === 'expand')).toEqual([]);
  });

  it('checks uncertain stock before suggesting more of it, and refills earlier only on a verified stockout', () => {
    const events = five(d => search('Doritos', 'Perkins', 'stockout', d));
    const unverified = run(events);
    expect(unverified.fixes.map(c => c.kind)).toEqual(['verify_inventory']);
    expect(unverified.fixes[0].site.machine).toBe('Perkins Lobby');
    expect(unverified.slots).toEqual([]);
    const verified = run(events, { supply: [{ machineId: 1, product: 'Doritos', unavailableSearches: 2, units: null, inStockHours: 100 }] });
    expect(verified.operations.map(c => c.kind)).toEqual(['refill_earlier']);
    expect(verified.operations[0].reason).toMatch(/ran out at Perkins Lobby \(verified\)/);
  });

  it('suggests adding a product nobody carries where it was asked for, counting a session that searched and asked once', () => {
    const events = [
      ...five(d => request('Monster', 'Wilkinson', d)),
      search('Monster', 'Wilkinson', 'assortment', 4, { session_id: 'r-both' }),
      request('Monster', 'Wilkinson', 4, 'r-both'),
    ];
    const [c] = run(events).slots[0].items;
    expect(c).toMatchObject({ kind: 'add', product: 'Monster', building: 'Wilkinson', sessions: 6 });
    expect(c.raw.requests).toBe(6);
    expect(c.raw.localGap).toBe(0); // the searcher who also asked is counted under requests only
  });

  it('counts searches for a product nobody carries as a local gap under its own name', () => {
    const [c] = run(five(d => search('Monster', 'Wilkinson', 'assortment', d))).slots[0].items;
    expect(c).toMatchObject({ kind: 'add', product: 'Monster', building: 'Wilkinson' });
    expect(c.evidence.reasons.assortment).toBe(5);
    expect(c.raw.localGap).toBe(5);
  });

  it('uses only local evidence: searches without a building, and searches that found it, make no suggestion', () => {
    const r = run([
      ...five(d => search('Celsius', null, 'distance', d)),
      ...five(d => search('Celsius', 'Perkins', 'none', d)),
    ]);
    expect(all(r)).toEqual([]);
    expect(r.unlocated).toBe(5);
  });

  it('lists a thin sample to collect more evidence instead of ranking it', () => {
    const r = run([search('Celsius', 'Wilkinson', 'distance', 2), search('Celsius', 'Wilkinson', 'distance', 2), search('Celsius', 'Wilkinson', 'distance', 3), search('Celsius', 'Wilkinson', 'distance', 3), search('Celsius', 'Wilkinson', 'distance', 3)]);
    expect(r.slots).toEqual([]);
    expect(r.collect).toHaveLength(1);
    expect(r.collect[0]).toMatchObject({ sessions: 5, days: 2, ready: false });
    expect(r.collect[0].score).toBeUndefined(); // listed, not scored or ranked
    expect(r.collect[0].countRank).toBeUndefined();
  });

  it('keeps sales-free comparisons apart from scores that include sales, and keeps a count-only rank beside them', () => {
    const events = [
      ...five(d => search('Celsius', 'Wilkinson', 'distance', d)),
      ...five(d => search('Celsius', 'Wilkinson', 'distance', d)),
      ...five(d => request('Monster', 'Wilkinson', d)),
    ];
    const supply = [{ machineId: 3, product: 'Celsius', units: 48, inStockHours: 240, unavailableSearches: 0 }];
    const r = run(events, { supply });
    expect(r.slots).toHaveLength(2);
    const [withSales, salesFree] = r.slots;
    expect(withSales.used).toContain('sales');
    expect(withSales.items.map(c => c.product)).toEqual(['Celsius']);
    expect(withSales.items[0].raw.sales).toBeCloseTo(4.8); // units per in-stock day at a comparable machine
    expect(salesFree.missing).toContain('sales');
    expect(salesFree.items.map(c => c.product)).toEqual(['Monster']);
    expect(withSales.items[0].countRank).toBe(1);
    expect(salesFree.items[0].countRank).toBe(2);
  });

  it('suggests looking into a site when no suitable machine in reach can take it', () => {
    const r = run(five(d => request('Celsius', 'Rubenstein', d)));
    const [c] = r.slots[0].items;
    expect(c).toMatchObject({ kind: 'investigate_site', building: 'Rubenstein', site: null });
    expect(c.reason).toBe('Rubenstein has no machine; 5 sessions asked for it there.');
    expect(c.raw.coverage).toBeNull();
  });
});
