import { describe, it, expect } from 'vitest';
import {
  buildProductRow,
  updateMachine,
  setProductAvailability,
  removeInventoryItem,
  addProductToMachine,
} from './catalogAdmin.js';

// Minimal chainable Supabase mock. Records every call; awaiting a chain resolves the next canned response
// for its table (a list is used in order, one entry per query).
function mockClient(byTable = {}) {
  const calls = [];
  const next = t => { const r = byTable[t]; return (Array.isArray(r) ? r.shift() : r) ?? { data: {}, error: null }; };
  function builder() {
    const b = { table: null };
    for (const op of ['update', 'insert', 'upsert', 'delete', 'select', 'eq', 'is', 'match', 'limit', 'single']) {
      b[op] = (...args) => { calls.push([op, ...args]); return b; };
    }
    b.from = t => { b.table = t; calls.push(['from', t]); return b; };
    b.then = (ok, fail) => Promise.resolve(next(b.table)).then(ok, fail);
    return b;
  }
  return { client: { from: t => builder().from(t) }, calls };
}

describe('buildProductRow', () => {
  it('computes category and label and trims the name', () => {
    expect(buildProductRow('  Celsius ')).toEqual({
      name: 'Celsius',
      category: 'Energy/Electrolyte Drinks',
      label: 'Energy Drink',
    });
  });
});

describe('updateMachine', () => {
  it('updates the machines table by id', async () => {
    const { client, calls } = mockClient();
    await updateMachine(client, 7, { name: 'New Name' });
    expect(calls).toContainEqual(['from', 'machines']);
    expect(calls.find(c => c[0] === 'update')[1]).toMatchObject({ name: 'New Name' });
    expect(calls).toContainEqual(['eq', 'id', 7]);
  });
});

describe('setProductAvailability', () => {
  it('updates availability on an inventory row by id', async () => {
    const { client, calls } = mockClient();
    await setProductAvailability(client, 42, false);
    expect(calls).toContainEqual(['from', 'machine_inventory']);
    expect(calls.find(c => c[0] === 'update')[1]).toMatchObject({ available: false });
    expect(calls).toContainEqual(['eq', 'id', 42]);
  });
});

describe('removeInventoryItem', () => {
  it('deletes an inventory row by id', async () => {
    const { client, calls } = mockClient();
    await removeInventoryItem(client, 99);
    expect(calls).toContainEqual(['from', 'machine_inventory']);
    expect(calls).toContainEqual(['delete']);
    expect(calls).toContainEqual(['eq', 'id', 99]);
  });
});

describe('addProductToMachine', () => {
  it('rejects an empty product name without touching the DB', async () => {
    const { client, calls } = mockClient();
    const res = await addProductToMachine(client, 1, '   ');
    expect(res.error).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it('upserts the product then adds a slot-less listing when there is none', async () => {
    const { client, calls } = mockClient({
      products: { data: { id: 200, name: 'Celsius', label: 'Energy Drink' }, error: null },
      machine_inventory: [
        { data: [], error: null },
        { data: { id: 5, available: true, products: { id: 200, name: 'Celsius' } }, error: null },
      ],
    });
    const res = await addProductToMachine(client, 1, 'Celsius', 3);
    expect(res.error).toBeFalsy();
    expect(res.data).toMatchObject({ id: 5, available: true });
    expect(calls).toContainEqual(['from', 'products']);
    // A product can sit in several slots (B12); a hand-added one is the slot-less listing. No ON CONFLICT
    // key, so this works on either side of the slot migration.
    expect(calls).toContainEqual(['match', { machine_id: 1, product_id: 200 }]);
    expect(calls).toContainEqual(['is', 'slot', null]);
    expect(calls.find(c => c[0] === 'insert')[1]).toMatchObject({ machine_id: 1, product_id: 200, available: true, org_id: 3 });
    expect(calls.filter(c => c[0] === 'upsert')).toHaveLength(1);
  });

  it('turns an existing slot-less listing back on instead of adding another', async () => {
    const { client, calls } = mockClient({
      products: { data: { id: 200, name: 'Celsius', label: 'Energy Drink' }, error: null },
      machine_inventory: [{ data: [{ id: 9 }], error: null }, { data: { id: 9, available: true }, error: null }],
    });
    const res = await addProductToMachine(client, 1, 'Celsius');
    expect(res.data).toMatchObject({ id: 9 });
    expect(calls.find(c => c[0] === 'update')[1]).toMatchObject({ available: true });
    expect(calls).toContainEqual(['eq', 'id', 9]);
    expect(calls.some(c => c[0] === 'insert')).toBe(false);
  });

  it('stops and returns the error if the product upsert fails', async () => {
    const { client, calls } = mockClient({
      products: { data: null, error: { message: 'boom' } },
    });
    const res = await addProductToMachine(client, 1, 'Celsius');
    expect(res.error).toEqual({ message: 'boom' });
    expect(calls).not.toContainEqual(['from', 'machine_inventory']);
  });
});
