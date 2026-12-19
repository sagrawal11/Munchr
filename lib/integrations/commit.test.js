import { describe, it, expect, vi } from 'vitest';
import { machinesFrom, resolveMachines, buildBatch, importBatch, sha256Hex } from './commit.js';

const rec = (o) => ({ row: 2, name: 'BC Vending', product: 'Celsius', ...o });
const NOW = Date.parse('2026-12-18T12:00:00Z');

describe('machinesFrom', () => {
  it('dedupes machines by ref (external id, else name) and merges metadata', () => {
    const ms = machinesFrom([
      rec({ row: 2, externalId: 'M1', building: 'Bryan Center' }),
      rec({ row: 3, externalId: 'M1', latitude: 36.0011, longitude: -78.9411 }),
      rec({ row: 4, name: 'Wu Vending', product: 'Pepsi' }),
      rec({ row: 5, name: undefined, product: 'Pepsi' }),
    ]);
    expect(ms.map(m => m.ref)).toEqual(['M1', 'Wu Vending']);
    expect(ms[0]).toMatchObject({ externalId: 'M1', name: 'BC Vending', building: 'Bryan Center', latitude: 36.0011, longitude: -78.9411 });
  });
});

describe('resolveMachines (B14, D02)', () => {
  const org = 1;
  const existing = [
    { id: 1, name: 'BC Vending', building: 'Bryan Center', org_id: 1, external_id: null, source_provider: null },
    { id: 7, name: 'Lobby', building: 'Acme HQ', org_id: 2, external_id: null, source_provider: null },
    { id: 9, name: 'Perkins', building: 'Perkins', org_id: 1, external_id: 'EXT-1', source_provider: 'csv' },
    { id: 11, name: 'Nayax one', building: 'X', org_id: 1, external_id: 'EXT-2', source_provider: 'nayax' },
  ];
  const r = resolveMachines([
    { ref: 'EXT-1', externalId: 'EXT-1', name: 'Perkins Lobby' },
    { ref: 'EXT-2', externalId: 'EXT-2', name: 'Elsewhere', latitude: 36, longitude: -78.9 },
    { ref: 'BC Vending', name: 'bc  vending' },
    { ref: 'Lobby', name: 'Lobby', latitude: 36, longitude: -78.9 },
    { ref: 'Nowhere', name: 'Nowhere' },
  ], existing, { orgId: org, provider: 'csv' });
  const by = Object.fromEntries(r.map(m => [m.ref, m]));
  it('matches an external id only within the org and the same provider', () => {
    expect(by['EXT-1']).toMatchObject({ match: { id: 9, by: 'external' }, decision: 9 });
    expect(by['EXT-2'].match).toBeNull(); // the same id from another provider is a different machine
  });
  it('offers a same-name machine in the org for a person to confirm, never assumes it', () => {
    expect(by['BC Vending'].candidates.map(c => c.id)).toEqual([1]);
    expect(by['BC Vending'].decision).toBe('skip');
  });
  it('an identically named machine in another org is not offered', () => {
    expect(by.Lobby.candidates).toEqual([]);
    expect(by.Lobby.decision).toBe('new');
  });
  it('a machine with no match and no coordinates is left out until someone places it', () => {
    expect(by.Nowhere).toMatchObject({ candidates: [], decision: 'skip', missingCoordinates: true });
  });
});

describe('buildBatch', () => {
  const machines = [
    { ref: 'BC Vending', name: 'BC Vending', decision: 1 },
    { ref: 'New One', name: 'New One', latitude: 36.0011, longitude: -78.9411, decision: 'new' },
    { ref: 'Skipped', name: 'Skipped', decision: 'skip' },
  ];
  const opts = (o) => ({ provider: 'csv', mode: 'assortment', digest: 'f'.repeat(64), machines, now: NOW, ...o });

  it('keeps two slots for one product, collapses identical rows and holds conflicting ones (B12)', async () => {
    const b = await buildBatch([
      rec({ row: 2, slot: 'A1', capacity: 8 }), rec({ row: 3, slot: 'A2', capacity: 8 }), rec({ row: 4, slot: 'A2', capacity: 8 }),
      rec({ row: 5, product: 'Doritos', slot: 'B1', price: 1.75 }), rec({ row: 6, product: 'Doritos', slot: 'B1', price: 2 }),
    ], opts());
    expect(b.rows.map(r => r.slot)).toEqual(['A1', 'A2']);
    expect(b.held.map(h => h.row)).toEqual([5, 6]);
    expect(b.products.map(p => p.name)).toEqual(['Celsius']);
    expect(b.products[0].label).toBeTruthy();
  });
  it('holds rows missing a machine or product, and rows for a machine someone left out', async () => {
    const b = await buildBatch([rec({ row: 2, name: undefined }), rec({ row: 3, product: undefined }), rec({ row: 4, name: 'Skipped' })], opts());
    expect(b.rows).toEqual([]);
    expect(b.held).toEqual([
      { row: 2, reason: 'no machine name or ID' },
      { row: 3, reason: 'no product' },
      { row: 4, machine: 'Skipped', product: 'Celsius', reason: 'machine left out' },
    ]);
  });
  it('sends no id for a new machine: the database allocates it (B14)', async () => {
    const b = await buildBatch([rec({ name: 'New One' }), rec({ row: 3 })], opts());
    expect(b.machines).toEqual([
      { ref: 'New One', name: 'New One', latitude: 36.0011, longitude: -78.9411 },
      { ref: 'BC Vending', machineId: 1 },
    ]);
  });
  it('gives the same file the same digest and row keys, so a replay or overlap is caught', async () => {
    const records = [rec({ soldAt: '2026-12-10 07:00', units: 2 })];
    const a = await buildBatch(records, opts({ mode: 'sales' }));
    const b = await buildBatch(records, opts({ mode: 'sales' }));
    expect(a).toEqual(b);
  });

  describe('sales', () => {
    const sale = (o) => rec({ soldAt: '2026-12-10 07:00', units: 1, ...o });
    it('keys a row by its transaction id and keeps the provider (B12)', async () => {
      const b = await buildBatch([sale({ transactionId: 'T1', price: 2.5, currency: 'USD' })], opts({ mode: 'sales', provider: 'nayax', priceBasis: 'unit' }));
      expect(b.provider).toBe('nayax');
      expect(b.rows[0]).toMatchObject({ ref: 'BC Vending', product: 'Celsius', soldAt: '2026-12-10T12:00:00.000Z', units: 1,
        price: 2.5, currency: 'USD', priceBasis: 'unit', key: 't:T1', identity: 'transaction' });
      expect(b.rows[0].digest).toMatch(/^[0-9a-f]{64}$/);
    });
    it('without a transaction id, keys a row by its content and holds identical rows as ambiguous', async () => {
      const b = await buildBatch([sale({ row: 2 }), sale({ row: 3 }), sale({ row: 4, units: 2 })], opts({ mode: 'sales' }));
      expect(b.rows).toHaveLength(1);
      expect(b.rows[0]).toMatchObject({ units: 2, identity: 'row' });
      expect(b.rows[0].key).toMatch(/^r:[0-9a-f]{64}$/);
      expect(b.held.map(h => h.row)).toEqual([2, 3]);
    });
    it('keeps one of a transaction listed twice, and holds a transaction id with two different rows', async () => {
      const b = await buildBatch([sale({ row: 2, transactionId: 'T1' }), sale({ row: 3, transactionId: 'T1' }),
        sale({ row: 4, transactionId: 'T2' }), sale({ row: 5, transactionId: 'T2', units: 3 })], opts({ mode: 'sales' }));
      expect(b.rows.map(r => r.key)).toEqual(['t:T1']);
      expect(b.held.map(h => h.row)).toEqual([4, 5]);
    });
    it('holds a price without a currency or price basis, zero units and unreadable times', async () => {
      const b = await buildBatch([sale({ row: 2, price: 2.5 }), sale({ row: 3, units: 0 }), sale({ row: 4, soldAt: 'yesterday' })], opts({ mode: 'sales' }));
      expect(b.rows).toEqual([]);
      expect(b.held.map(h => h.reason)).toEqual(['a price needs a currency and whether it is per unit or the line total',
        'no units', 'sale time unreadable']);
    });
  });

  describe('stock', () => {
    const count = (o) => rec({ observedAt: '2026-12-10 07:00', ...o });
    const slotsFor = (id, product) => (id === 1 && product === 'Celsius' ? ['A1', 'A2'] : []);
    it('sums slots into a product count only when every known slot was counted', async () => {
      const b = await buildBatch([count({ slot: 'A1', remaining: 0 }), count({ slot: 'A2', remaining: 3 })], opts({ mode: 'stock', slotsFor }));
      expect(b.rows).toEqual([expect.objectContaining({ ref: 'BC Vending', product: 'Celsius', kind: 'count', remaining: 3,
        observedAt: '2026-12-10T12:00:00.000Z' })]);
    });
    it('a partial count with stock says it is there; a partial zero says nothing and is held', async () => {
      const there = await buildBatch([count({ slot: 'A2', remaining: 3 })], opts({ mode: 'stock', slotsFor }));
      expect(there.rows[0]).toMatchObject({ kind: 'sighting' });
      expect(there.rows[0].remaining).toBeUndefined();
      expect(there.incomplete).toBe(1);
      const empty = await buildBatch([count({ slot: 'A1', remaining: 0 })], opts({ mode: 'stock', slotsFor }));
      expect(empty.rows).toEqual([]);
      expect(empty.held[0].reason).toBe('a slot is empty but not every slot was counted, so the total is unknown');
    });
    it('a product-level zero is a valid count', async () => {
      const b = await buildBatch([count({ remaining: 0 })], opts({ mode: 'stock', slotsFor }));
      expect(b.rows[0]).toMatchObject({ kind: 'count', remaining: 0 });
    });
    it('holds readings from the future, negative counts and missing times', async () => {
      const b = await buildBatch([count({ row: 2, remaining: 1, observedAt: '2027-01-01 00:00' }), count({ row: 3, remaining: -1 }),
        count({ row: 4, remaining: 1, observedAt: undefined })], opts({ mode: 'stock', slotsFor }));
      expect(b.rows).toEqual([]);
      expect(b.held.map(h => h.reason)).toEqual(['time is in the future', 'units left missing or below zero', 'count time unreadable']);
    });
  });

  describe('refill', () => {
    const svc = (o) => rec({ observedAt: '2026-12-12 04:00', ...o });
    it('keeps a change in units as a refill or a removal, and holds no change', async () => {
      const b = await buildBatch([svc({ row: 2, value: 6 }), svc({ row: 3, product: 'Doritos', value: -2 }), svc({ row: 4, product: 'Water', value: 0 })],
        opts({ mode: 'refill', refillBasis: 'delta' }));
      expect(b.rows.map(r => [r.product, r.kind, r.delta])).toEqual([['Celsius', 'refill', 6], ['Doritos', 'removal', -2]]);
      expect(b.held.map(h => h.reason)).toEqual(['no change in units']);
    });
    it('a verified count after service is a count; without a basis nothing is guessed', async () => {
      const b = await buildBatch([svc({ value: 8 })], opts({ mode: 'refill', refillBasis: 'verified' }));
      expect(b.rows[0]).toMatchObject({ kind: 'count', remaining: 8 });
      await expect(buildBatch([svc({ value: 8 })], opts({ mode: 'refill' }))).rejects.toThrow(/change in units or a count/);
    });
  });
});

describe('importBatch', () => {
  it('runs import_batch as a dry run unless told to commit', async () => {
    const rpc = vi.fn(async () => ({ data: { committed: false }, error: null }));
    await importBatch({ rpc }, { mode: 'stock' });
    await importBatch({ rpc }, { mode: 'stock' }, { commit: true });
    expect(rpc.mock.calls).toEqual([['import_batch', { p_batch: { mode: 'stock' }, p_commit: false }],
      ['import_batch', { p_batch: { mode: 'stock' }, p_commit: true }]]);
  });
  it('writes nothing while NEXT_PUBLIC_IMPORTS=0 (Q02)', async () => {
    vi.stubEnv('NEXT_PUBLIC_IMPORTS', '0');
    const rpc = vi.fn();
    try {
      expect(await importBatch({ rpc }, {}, { commit: true })).toEqual({ error: { message: 'Imports are paused' } });
      expect(rpc).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('sha256Hex matches the standard digest', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
