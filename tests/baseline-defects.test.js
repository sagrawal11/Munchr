// R0 baseline: executable reproductions of the §03–04 defects (B01–B14) in docs/build/Munchr-Build.md.
//
// Each `it.fails` asserts the CORRECT behavior and currently fails, which proves the defect exists.
// When a fix lands, vitest reports that `it.fails` as an error ("expected to fail") — move the
// assertion into the module's real test file as a plain `it` and delete it here. Defects that only
// exist inside React components or SQL are documented in docs/munchr-progress.md with file:line
// evidence instead, and get their executable test together with the fix.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { guessMapping } from '../lib/integrations/csv.js';
import { commitCatalog, planCommit } from '../lib/integrations/commit.js';

afterEach(() => { vi.unstubAllGlobals(); });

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
