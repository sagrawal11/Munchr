import { describe, it, expect } from 'vitest';
import { stockTimeline, stockouts, exposure, salesAdjustedStock, salesCoverage, demandVsSales, readAll } from './supply.js';

// One machine and product (Celsius at Perkins), Dec 1–4, default lifetimes: verified 24 h + 2 h grace,
// student sighting 4 h, student sold-out 2 h.
const T = (d, h, m = 0) => Date.UTC(2026, 11, d, h, m);
const iso = (ms) => new Date(ms).toISOString();
const ev = (kind, source, d, h, extra = {}) => ({ kind, source, observed_at: iso(T(d, h)), received_at: iso(T(d, h, 20)), moderation_state: 'accepted', ...extra });
const EVIDENCE = [
  ev('count', 'import', 1, 8, { remaining_count: 5 }),
  ev('sold_out', 'student', 1, 14),
  ev('count', 'operator', 1, 18, { remaining_count: 0 }),
  ev('refill', 'import', 2, 7, { delta: 8 }),            // the known refill
  ev('count', 'import', 3, 20, { remaining_count: 0 }),  // after an unknown stretch
  ev('removal', 'import', 2, 9, { delta: -1 }),          // not stock evidence on its own
  ev('sighting', 'student', 2, 12, { moderation_state: 'rejected' }),
];
const WINDOW = { from: T(1, 0), until: T(4, 0) };
const H = 3_600_000;

describe('stockTimeline (V01)', () => {
  it('separates verified checks, an isolated report, an inferred stretch and a monitoring gap', () => {
    const segs = stockTimeline(EVIDENCE, WINDOW).map(s => [s.start, s.end, s.state, s.basis]);
    expect(segs).toEqual([
      [T(1, 0), T(1, 8), 'unknown', 'gap'],
      [T(1, 8), T(1, 14), 'in', 'verified'],
      [T(1, 14), T(1, 16), 'out', 'report'],     // the isolated report lasts its own two hours
      [T(1, 16), T(1, 18), 'out', 'inferred'],   // out on both sides
      [T(1, 18), T(2, 7), 'out', 'verified'],
      [T(2, 7), T(3, 9), 'in', 'verified'],      // the refill, for its 26 h
      [T(3, 9), T(3, 20), 'unknown', 'gap'],     // in, then out: when it ran out isn't known
      [T(3, 20), T(4, 0), 'out', 'verified'],
    ]);
  });

  it('uses only the evidence known by asOf (the window\'s end unless asked), never the catalog', () => {
    const late = [...EVIDENCE, ev('count', 'import', 3, 12, { remaining_count: 2, received_at: iso(T(10, 9)) })];
    expect(stockTimeline(late, WINDOW)).toEqual(stockTimeline(EVIDENCE, WINDOW));
    const known = stockTimeline(late, { ...WINDOW, asOf: T(10, 12) });
    expect(known.find(s => s.start === T(3, 12))).toMatchObject({ state: 'in', basis: 'verified' });
  });

  it('a feed that stops leaves a gap, never a zero', () => {
    const segs = stockTimeline([ev('count', 'import', 1, 8, { remaining_count: 5 })], WINDOW);
    expect(segs.at(-1)).toMatchObject({ start: T(2, 10), end: T(4, 0), state: 'unknown', basis: 'gap' });
    expect(segs.some(s => s.state === 'out')).toBe(false);
  });
});

describe('stockouts (V01)', () => {
  it('counts transitions into zero, bounded by checks, and flags what is unresolved', () => {
    expect(stockouts(EVIDENCE, WINDOW)).toEqual([
      { start: T(1, 14), lastZero: T(1, 18), end: T(2, 7), lastPositive: T(1, 8), durationMs: 17 * H, minMs: 4 * H, maxMs: 23 * H,
        verified: false, unresolvedStart: false, unresolvedEnd: false, gap: false },
      { start: T(3, 20), lastZero: T(3, 20), end: null, lastPositive: T(2, 7), durationMs: null, minMs: 0, maxMs: null,
        verified: true, unresolvedStart: false, unresolvedEnd: true, gap: true },
    ]);
  });

  it('a zero with nothing before it is an unresolved start', () => {
    const [s] = stockouts([ev('count', 'operator', 1, 9, { remaining_count: 0 }), ev('count', 'operator', 1, 12, { remaining_count: 4 })], WINDOW);
    expect(s).toMatchObject({ unresolvedStart: true, lastPositive: null, durationMs: 3 * H, maxMs: null, gap: true });
  });
});

describe('exposure (V01 unavailable demand)', () => {
  it('counts searches while verified out, keeps possible ones apart, and divides by known exposure', () => {
    const tl = stockTimeline(EVIDENCE, WINDOW);
    const searches = [T(1, 5), T(1, 10), T(1, 15), T(1, 17), T(1, 20), T(2, 12), T(3, 12), T(3, 22)];
    expect(exposure(tl, searches)).toEqual({ searches: 8, known: 6, unavailable: 2, possible: 4, unknown: 2, rate: 2 / 6 });
  });
});

describe('salesCoverage', () => {
  it('spans each import from its first to its last sale, merging overlaps', () => {
    const s = (import_id, d, h) => ({ import_id, sold_at: iso(T(d, h)) });
    expect(salesCoverage([s(1, 1, 8), s(1, 1, 20), s(2, 1, 19), s(2, 2, 22), s(3, 5, 1), s(3, 5, 9)]))
      .toEqual([{ from: T(1, 8), until: T(2, 22) }, { from: T(5, 1), until: T(5, 9) }]);
  });
});

const sale = (id, d, h, quantity, extra = {}) => ({ source: 'nayax', source_row_id: id, sold_at: iso(T(d, h)), quantity, identity: 'transaction', ...extra });
const SALES = [
  sale('T1', 1, 9, 1, { price: 2.5, currency: 'USD', price_basis: 'unit' }),
  sale('T2', 1, 10, 2, { price: 5, currency: 'USD', price_basis: 'line' }),
  sale('T2', 1, 10, 2, { price: 5, currency: 'USD', price_basis: 'line' }), // a replayed transaction
  sale('T3', 1, 12, 2, { price: 2.5, currency: 'USD', price_basis: 'unit' }),
  sale('r:ab12', 2, 12, 3, { identity: 'row', price: 7.5, currency: 'USD', price_basis: 'line' }), // no transaction id
];

describe('salesAdjustedStock (V01)', () => {
  it('starts from a count, adds refills, subtracts each sale once, and reconciles to the next count', () => {
    const r = salesAdjustedStock(EVIDENCE, SALES, { until: T(4, 0), coverage: [{ from: T(1, 0), until: T(2, 23) }] });
    expect(r.reconciliations).toEqual([
      { at: T(1, 18), estimated: 0, counted: 0, variance: 0, salesGap: false },
      { at: T(3, 20), estimated: 4, counted: 0, variance: -4, salesGap: true }, // 8 refilled, 1 removed, 3 sold, no sales data after Dec 2 23:00
    ]);
    expect(r).toMatchObject({ estimate: 0, since: T(3, 20), flags: ['sales_gap'] });
  });

  it('a missing sales feed is never zero sales', () => {
    const r = salesAdjustedStock([ev('count', 'import', 1, 8, { remaining_count: 5 })], [], { until: T(1, 20), coverage: [] });
    expect(r).toMatchObject({ estimate: 5, flags: ['sales_gap'] });
  });

  it('flags an unexplained negative balance and a stale count', () => {
    const r = salesAdjustedStock([ev('count', 'import', 1, 8, { remaining_count: 1 })], [sale('T9', 1, 9, 3)], { until: T(4, 0), coverage: [{ from: T(1, 0), until: T(4, 0) }] });
    expect(r.estimate).toBe(-2);
    expect(r.flags).toEqual(['negative', 'stale']);
  });

  it('says so when there is no count to start from', () => {
    expect(salesAdjustedStock([ev('sighting', 'student', 1, 9)], SALES, { until: T(4, 0) })).toMatchObject({ estimate: null, flags: ['no_count'] });
  });
});

describe('demandVsSales (V02)', () => {
  const search = (id, d, h, extra = {}) => ({ event_type: 'search_performed', search_id: id, timestamp: iso(T(d, h)), intent_type: 'product',
    intent_ids: 'celsius', origin_building: 'Perkins', ...extra });
  const events = [
    search('s1', 1, 15), search('s1', 1, 15), // the same search twice is one
    { ...search('s2', 1, 20), event_type: 'no_results_returned' },
    search('s3', 2, 12),
    search('s4', 2, 13, { origin_building: 'Wilkinson' }),   // another building's demand
    search('s5', 2, 14, { intent_ids: 'monster' }),           // another product
    search('s6', 2, 15, { intent_type: 'family', intent_ids: 'celsius,monster' }),
    search('s7', 3, 12),
  ];
  const machines = [{ id: 1, name: 'Lobby', building: 'Perkins' }];
  const base = { machines, from: WINDOW.from, until: WINDOW.until,
    observations: EVIDENCE.map(e => ({ ...e, machine_id: 1, product: 'Celsius' })),
    sales: SALES.map(s => ({ ...s, machine_id: 1, product: 'Celsius', import_id: 1 })), events };

  it('joins by machine, product and the explicit window', () => {
    const [row] = demandVsSales(base);
    expect(row).toMatchObject({
      machineId: 1, building: 'Perkins', product: 'Celsius',
      units: 8,                                       // T1 1 + T2 2 (once) + T3 2 + the row-identity 3
      revenue: [{ currency: 'USD', amount: 12.5 }],   // 2.50 + 5.00 + 5.00; the row without a transaction id is left out
      revenueLeftOut: 1,
      localSearches: 5,                               // s1, s2, s3, s6, s7
      unavailableSearches: 1,                         // s2: Dec 1 20:00, verified out
      possibleSearches: 2,                            // s1 during the student's report, s7 in the gap
      inStockHours: 32, knownHours: 53, gapHours: 19,
      refills: 1, stockouts: 2,
    });
    expect(row.salesCoverage).toBeCloseTo((T(2, 12) - T(1, 9)) / (WINDOW.until - WINDOW.from));
  });

  it('a machine with no sales data shows no units, not zero', () => {
    const [row] = demandVsSales({ ...base, sales: [] });
    expect(row).toMatchObject({ units: null, revenue: [], salesCoverage: 0 });
  });
});

describe('readAll', () => {
  const pages = (list) => {
    const calls = [];
    const build = () => ({
      order: () => ({
        range: async (a, b) => {
          calls.push([a, b]);
          const next = list.shift();
          return next instanceof Error ? { data: null, error: next } : { data: next, error: null };
        },
      }),
    });
    return { build, calls };
  };
  it('reads until an empty page, even when the server returns short pages', async () => {
    const { build, calls } = pages([[1, 2], [3], []]);
    expect(await readAll(build, 2)).toEqual({ data: [1, 2, 3], error: null });
    expect(calls).toEqual([[0, 1], [2, 3], [3, 4]]);
  });
  it('says a read that failed part way is incomplete, and one that failed at once is not', async () => {
    const err = new Error('boom');
    expect(await readAll(pages([[1], err]).build, 1)).toMatchObject({ data: [1], error: err, incomplete: true });
    expect(await readAll(pages([err]).build, 1)).toMatchObject({ data: [], error: err, incomplete: false });
  });
});
