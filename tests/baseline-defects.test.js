// R0 baseline: executable reproductions of the §03–04 defects (B01–B14) in docs/build/Munchr-Build.md.
//
// Each `it.fails` asserts the CORRECT behavior and currently fails, which proves the defect exists.
// When a fix lands, vitest reports that `it.fails` as an error ("expected to fail") — move the
// assertion into the module's real test file as a plain `it` and delete it here. Defects that only
// exist inside React components or SQL are documented in docs/munchr-progress.md with file:line
// evidence instead, and get their executable test together with the fix.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { vendingMachines } from '../src/data/vendingMachines.js';
import { VendingMachineSearch, createProductAliases } from '../lib/search.js';
import { computeDemandReport, REPORT_DEFAULTS } from '../lib/demandReport.js';
import { getSuggestions } from '../src/utils/productUtils.js';
import { getMachineCampus } from '../lib/campus.js';
import { mapMachineRow } from '../lib/catalog.js';
import { trackEvent, track } from '../lib/analytics.js';
import { sampleReport } from '../lib/demo/sampleDemandData.js';
import { guessMapping } from '../lib/integrations/csv.js';
import { commitCatalog, planCommit } from '../lib/integrations/commit.js';
import { supabase } from '../lib/supabase.js';

afterEach(() => { vi.unstubAllGlobals(); });

const finderCount = (q) => new VendingMachineSearch(vendingMachines).search(q).results.length;
// The report's own coverage number for a query (machinesStocking on an unmet row).
const reportCount = (q) => computeDemandReport(
  [{ event_type: 'no_results_returned', query: q, session_id: 's' }], vendingMachines,
).unmetProducts[0].machinesStocking;

describe('B01 search/report parity', () => {
  it('measures the old disagreement: 45 of 52 alias keys differ (spec §05)', () => {
    const keys = Object.keys(createProductAliases());
    const differing = keys.filter(k => finderCount(k) !== reportCount(k));
    expect(keys.length).toBe(52);
    expect(differing.length).toBe(45);
  });

  it('reproduces the §05 fixture rows exactly', () => {
    const rows = ['Purple Doritos', 'Kit Kat', 'Dr Pepper', 'Energy drink', 'Hot Cheetos', 'Perkins']
      .map(q => [q, finderCount(q), reportCount(q)]);
    expect(rows).toEqual([
      ['Purple Doritos', 11, 0], ['Kit Kat', 48, 0], ['Dr Pepper', 42, 0],
      ['Energy drink', 29, 0], ['Hot Cheetos', 0, 40], ['Perkins', 1, 0],
    ]);
  });

  it.fails('finder and report agree on every alias key', () => {
    for (const k of Object.keys(createProductAliases())) expect([k, finderCount(k)]).toEqual([k, reportCount(k)]);
  });
});

describe('B02 suggestions ignore the live catalog', () => {
  it.fails('a product only in the live feed appears in suggestions', () => {
    const live = [{ id: 999, name: 'Test', building: 'Test Hall', location: [36, -78.94], products: ['Zzyzx Test Snack'] }];
    const values = getSuggestions('zzyzx', 8, live).map(s => s.value);
    expect(values).toContain('Zzyzx Test Snack');
  });
});

describe('B03 campus classification', () => {
  it.fails('an unrecognised building is unknown, not silently West', () => {
    expect(getMachineCampus({ building: 'Brand New Hall' })).toBe('unknown');
  });
});

describe('B04 machine freshness inherits item edits', () => {
  const row = {
    id: 1, name: 'M', building: 'B', latitude: 36, longitude: -78.9,
    machine_inventory: [
      { available: true, updated_at: '2026-01-02T12:00:00Z', products: { name: 'Sprite' } },
      { available: true, updated_at: '2026-01-01T08:00:00Z', products: { name: 'Diet Coke' } },
      { available: null, updated_at: '2026-01-01T08:00:00Z', products: { name: 'Water' } },
    ],
  };
  it.fails('updating Sprite does not make the whole machine (incl. Diet Coke) look fresh', () => {
    expect(mapMachineRow(row).lastUpdated).not.toBe('2026-01-02T12:00:00Z');
  });
  it.fails('a missing stock value is not treated as available', () => {
    const m = mapMachineRow(row);
    expect(m.stock?.water?.state ?? 'available').toBe('unknown');
  });
});

describe('B05 /request acknowledges without a receipt', () => {
  it.fails('trackEvent reports a 500 instead of resolving as if it succeeded', async () => {
    vi.stubGlobal('window', { innerWidth: 400 });
    vi.stubGlobal('sessionStorage', { getItem: () => 'sid', setItem: () => {} });
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 500 })));
    const result = await trackEvent('product_requested', { query: 'Takis' });
    expect(result).toEqual(expect.objectContaining({ ok: false }));
  });
});

describe('B06 storage and permission failures', () => {
  it.fails('disabled sessionStorage does not reject the tracking call', async () => {
    vi.stubGlobal('window', { innerWidth: 400 });
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('SecurityError'); }, setItem: () => {} });
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true })));
    await expect(trackEvent('search_performed', { query: 'x' })).resolves.not.toThrow();
  });
  it.fails('a location timeout is recorded separately from a denial', async () => {
    let body;
    vi.stubGlobal('window', { innerWidth: 400 });
    vi.stubGlobal('sessionStorage', { getItem: () => 'sid', setItem: () => {} });
    vi.stubGlobal('fetch', vi.fn((u, o) => { body = JSON.parse(o.body); return Promise.resolve({ ok: true }); }));
    await track.locationDenied('timeout');
    expect(JSON.stringify(body)).toContain('timeout');
  });
});

describe('B08 engagement can exceed 100%', () => {
  it.fails('one search + five views + two directions = one engaged search', () => {
    const ev = [{ event_type: 'search_performed', query: 'Celsius', session_id: 's', result_count: 3, timestamp: '2026-09-01T15:00:00Z' }];
    for (let i = 0; i < 5; i++) ev.push({ event_type: 'machine_clicked', machine_id: String(i), session_id: 's' });
    ev.push({ event_type: 'directions_clicked', machine_id: '1', session_id: 's' }, { event_type: 'directions_clicked', machine_id: '2', session_id: 's' });
    const h = computeDemandReport(ev, vendingMachines).headline;
    expect(h.engagedSearches).toBe(1);
  });
});

describe('B09 equivalent spellings and request leakage', () => {
  it.fails('KitKat and Kit Kat are one product in the report', () => {
    const ev = ['KitKat', 'Kit Kat', 'kitkat'].map(q => ({ event_type: 'search_performed', query: q, session_id: q, result_count: 5 }));
    expect(computeDemandReport(ev, vendingMachines).topSearches).toHaveLength(1);
  });
  it.fails('requests are not counted in the searches-by-hour histogram', () => {
    const ev = [{ event_type: 'product_requested', query: 'Takis', session_id: 's', timestamp: '2026-09-01T15:00:00Z' }];
    const total = computeDemandReport(ev, vendingMachines).byHour.reduce((a, b) => a + b.count, 0);
    expect(total).toBe(0);
  });
});

describe('B10 demo and real revenue models disagree', () => {
  it.fails('the demo uses the same price and conversion assumptions as the real report', () => {
    expect(sampleReport.config.avgVendPrice).toBe(REPORT_DEFAULTS.avgVendPrice);
    expect(sampleReport.config.conversionRate).toBe(REPORT_DEFAULTS.conversionRate);
  });
});

describe('B11 hourly bins use the browser timezone', () => {
  it.fails('bins in Duke time (America/New_York) on a UTC machine, across the DST switch', () => {
    const prev = process.env.TZ;
    process.env.TZ = 'UTC';
    try {
      // 2026-03-08 07:30Z = 03:30 EDT (clocks sprang forward at 02:00 local that morning).
      const ev = [{ event_type: 'search_performed', query: 'Celsius', session_id: 's', result_count: 1, timestamp: '2026-03-08T07:30:00Z' }];
      const byHour = computeDemandReport(ev, vendingMachines).byHour;
      expect(byHour[3].count).toBe(1);
    } finally { process.env.TZ = prev; }
  });
});

// Minimal fake of the Supabase query builder: records writes, returns canned reads.
function fakeSupabase(existing = { machines: [], products: [] }) {
  const writes = [];
  const from = (table) => ({
    select: () => Promise.resolve({ data: existing[table] || [], error: null }),
    upsert: (rows) => {
      writes.push({ table, op: 'upsert', rows });
      if (table === 'products') existing.products.push(...rows.map((r, i) => ({ id: 1000 + existing.products.length + i, name: r.name })));
      return Promise.resolve({ error: null });
    },
    insert: (rows) => { writes.push({ table, op: 'insert', rows: [].concat(rows) }); return Promise.resolve({ error: null }); },
  });
  return { from, writes };
}
const catalog = (extra = {}) => ({
  machines: [{ externalId: 'EXT-1', name: 'Lobby' }],
  products: [{ name: 'Celsius' }],
  inventory: [
    { machineRef: 'EXT-1', productName: 'Celsius', available: true, price: 2.5 },
    { machineRef: 'EXT-1', productName: 'Celsius', available: true, price: 3.0 },
  ],
  sales: [{ machineRef: 'EXT-1', productName: 'Celsius', quantity: 2, price: 2.5, soldAt: '2026-09-01T12:00:00Z' }],
  errors: [],
  ...extra,
});

describe('B12 import semantics', () => {
  it.fails('an ambiguous "qty" column is not auto-mapped to units sold', () => {
    expect(guessMapping(['machine', 'product', 'qty']).quantity).toBeUndefined();
  });
  it.fails('replaying the same file does not append the same sales twice', async () => {
    const db = fakeSupabase();
    await commitCatalog(db, catalog());
    await commitCatalog(db, catalog());
    const sales = db.writes.filter(w => w.table === 'sales').flatMap(w => w.rows);
    expect(sales).toHaveLength(1);
  });
  it.fails('two slots for one product both survive ingestion', async () => {
    const db = fakeSupabase();
    await commitCatalog(db, catalog());
    const inv = db.writes.filter(w => w.table === 'machine_inventory').flatMap(w => w.rows);
    expect(inv).toHaveLength(2);
  });
  it.fails('Nayax sales keep Nayax provenance', async () => {
    const db = fakeSupabase();
    await commitCatalog(db, catalog({ source: 'nayax' }));
    const sales = db.writes.filter(w => w.table === 'sales').flatMap(w => w.rows);
    expect(sales[0].source).toBe('nayax');
  });
});

describe('B13 org helpers call rpc on a wrapper that has none', () => {
  it.fails('the shared client exposes rpc', () => {
    expect(typeof supabase.rpc).toBe('function');
  });
});

describe('B14 client-assigned ids and cross-operator name matching', () => {
  it.fails('new machines get database-allocated ids, not client max+1', async () => {
    const db = fakeSupabase({ machines: [{ id: 64, name: 'X' }], products: [] });
    await commitCatalog(db, catalog());
    const rows = db.writes.filter(w => w.table === 'machines').flatMap(w => w.rows);
    expect(rows[0].id).toBeUndefined();
  });
  it.fails('an identically named machine in another org is not matched', () => {
    const plan = planCommit({ machines: [{ name: 'Lobby' }], products: [], inventory: [], sales: [], errors: [] },
      [{ id: 7, name: 'Lobby', org_id: 2 }], [], { orgId: 1 });
    expect(plan.counts.machinesNew).toBe(1);
  });
});
