import { describe, it, expect, vi } from 'vitest';
import { mapMachineRow } from './catalog.js';

describe('mapMachineRow', () => {
  it('maps a DB row (with embedded inventory) to the app machine shape', () => {
    const row = {
      id: 1,
      name: 'BC Vending Machine',
      building: 'Bryan Center',
      floor: 'Middle Floor',
      notes: 'Near McDonalds',
      latitude: 36.001057,
      longitude: -78.940978,
      credit_card_only: true,
      machine_inventory: [
        { products: { name: 'Celsius' } },
        { products: { name: 'Doritos Nacho Cheese' } },
      ],
    };
    expect(mapMachineRow(row)).toEqual({
      id: 1,
      name: 'BC Vending Machine',
      location: [36.001057, -78.940978],
      building: 'Bryan Center',
      floor: 'Middle Floor',
      notes: 'Near McDonalds',
      creditCardOnly: true,
      access: null,
      paymentAccepted: [],
      paymentNotAccepted: [],
      verifiedAt: null,
      equipmentType: null,
      hours: null,
      products: ['Celsius', 'Doritos Nacho Cheese'], // sorted
      stock: { celsius: { state: 'unknown', asOf: null }, 'doritos-nacho-cheese': { state: 'unknown', asOf: null } },
      evidence: {},
      lastUpdated: null, // no updated_at in this row
    });
  });

  it('sorts products and drops null/missing product joins', () => {
    const row = {
      id: 2,
      name: 'M',
      building: 'B',
      latitude: 1,
      longitude: 2,
      machine_inventory: [
        { products: { name: 'Zebra Cakes' } },
        { products: null },
        { products: { name: 'Apple Juice' } },
      ],
    };
    const mapped = mapMachineRow(row);
    expect(mapped.products).toEqual(['Apple Juice', 'Zebra Cakes']);
  });

  // B04 (spec §02): this used to assert that the newest item edit became the machine's freshness,
  // which is the defect. A database edit time cannot prove stock.
  it('never turns item edit times into machine freshness', () => {
    const row = {
      id: 5, name: 'M', building: 'B', latitude: 1, longitude: 2,
      machine_inventory: [
        { available: true, updated_at: '2026-06-10T00:00:00Z', products: { name: 'A' } },
        { available: true, updated_at: '2026-06-14T00:00:00Z', products: { name: 'B' } },
        { available: false, updated_at: '2026-06-15T00:00:00Z', products: { name: 'C' } }, // excluded
      ],
    };
    const m = mapMachineRow(row);
    expect(m.lastUpdated).toBeNull();
    expect(m.stock).toEqual({ a: { state: 'previously_seen', asOf: null }, b: { state: 'previously_seen', asOf: null } });
  });

  it('updating Sprite does not make Diet Coke look fresh, and a missing value stays unknown', () => {
    const m = mapMachineRow({
      id: 1, name: 'M', building: 'B', latitude: 36, longitude: -78.9,
      machine_inventory: [
        { available: true, updated_at: '2026-01-02T12:00:00Z', products: { name: 'Sprite' } },
        { available: true, updated_at: '2026-01-01T08:00:00Z', products: { name: 'Diet Coke' } },
        { available: null, updated_at: '2026-01-01T08:00:00Z', products: { name: 'Water' } },
      ],
    });
    expect(m.lastUpdated).toBeNull();
    expect(m.stock['diet-coke']).toEqual({ state: 'previously_seen', asOf: null });
    expect(m.stock.water.state).toBe('unknown');
  });

  it('lists a product in two slots once, and a planogram slot alone says stock is unknown (B12, D01)', () => {
    const m = mapMachineRow({
      id: 2, name: 'M', building: 'B', latitude: 36, longitude: -78.9,
      machine_inventory: [
        { available: true, status: 'planned', slot: 'A1', products: { name: 'Celsius' } },
        { available: true, status: 'planned', slot: 'A2', products: { name: 'Celsius' } },
        { available: true, status: 'planned', slot: 'B1', products: { name: 'Sprite' } },
        { available: true, status: 'previously_seen', slot: null, products: { name: 'Sprite' } },
      ],
    });
    expect(m.products).toEqual(['Celsius', 'Sprite']);
    expect(m.stock.celsius.state).toBe('unknown');
    expect(m.stock.sprite.state).toBe('previously_seen'); // the hand-entered listing still counts
  });

  it('lastUpdated is null when no timestamps are present (static fallback shape)', () => {
    const row = { id: 6, name: 'M', building: 'B', latitude: 1, longitude: 2, machine_inventory: [{ products: { name: 'A' } }] };
    expect(mapMachineRow(row).lastUpdated).toBeNull();
  });

  it('excludes products explicitly marked unavailable', () => {
    const row = {
      id: 4, name: 'M', building: 'B', latitude: 1, longitude: 2,
      machine_inventory: [
        { available: true, products: { name: 'Celsius' } },
        { available: false, products: { name: 'Monster' } },
        { products: { name: 'Water' } }, // missing available → treated as available
      ],
    };
    expect(mapMachineRow(row).products).toEqual(['Celsius', 'Water']);
  });

  it('defaults optional fields and handles empty inventory', () => {
    const mapped = mapMachineRow({ id: 3, name: 'M', building: 'B', latitude: 1, longitude: 2 });
    expect(mapped.floor).toBe('');
    expect(mapped.notes).toBe('');
    expect(mapped.creditCardOnly).toBe(false);
    expect(mapped.products).toEqual([]);
  });
});

describe('fetchMachinesFromDb', () => {
  it('reports an unconfigured deployment instead of an empty catalog', async () => {
    const { fetchMachinesFromDb } = await import('./catalog.js');
    const saved = process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    try {
      expect(await fetchMachinesFromDb()).toEqual({ status: 'unconfigured' });
    } finally {
      if (saved !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = saved;
    }
  });
});

describe('mapMachineRow evidence (C04)', () => {
  it('groups public evidence by product slug and drops rows without a product name', () => {
    const m = mapMachineRow({ id: 4, name: 'W', building: 'B', latitude: 1, longitude: 2, machine_inventory: [] }, [
      { productName: 'Diet Coke', kind: 'sold_out', source: 'student', observed_at: '2026-12-14T09:00:00Z', expires_at: null, remaining_count: null, machine_id: 4, product_id: 9 },
      { productName: undefined, kind: 'sighting', source: 'student', observed_at: '2026-12-14T09:00:00Z' },
    ]);
    expect(m.evidence).toEqual({ 'diet-coke': [{ kind: 'sold_out', source: 'student', observed_at: '2026-12-14T09:00:00Z', expires_at: null, remaining_count: null }] });
  });
});

describe('fetchMachinesFromDb on an older database (U01, U02)', () => {
  // Each case: the column the database lacks → how many selects it takes and what survives.
  it.each([
    ['hours', 2, { access: 'card_entry', hours: null }],
    ['payment_accepted', 3, { access: null, paymentAccepted: [], verifiedAt: null }],
  ])('reads the newest columns it has when %s is missing, instead of losing the whole catalog', async (missing, tries, kept) => {
    vi.resetModules();
    const selects = [];
    vi.doMock('@supabase/supabase-js', () => ({
      createClient: () => ({
        from: (table) => {
          let cols = '';
          const b = {
            select: (c) => { cols = c; if (table === 'machines') selects.push(c); return b; },
            order: () => b, eq: () => b, neq: () => b, limit: () => b,
            then: (ok, fail) => Promise.resolve(
              table !== 'machines' ? { data: [], error: null }
                : cols.includes(missing) ? { data: null, error: { code: '42703', message: `column machines.${missing} does not exist` } }
                : { data: [{ id: 1, name: 'M', building: 'B', latitude: 36, longitude: -78.94, machine_inventory: [], ...(cols.includes('access') && { access: 'card_entry' }) }], error: null },
            ).then(ok, fail),
          };
          return b;
        },
      }),
    }));
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:1');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    try {
      const { fetchMachinesFromDb } = await import('./catalog.js');
      const r = await fetchMachinesFromDb();
      expect(r.status).toBe('ok');
      expect(r.machines[0]).toMatchObject({ id: 1, ...kept });
      expect(r.popular).toEqual([]); // no popular_products function yet: no list, catalog intact
      expect(selects).toHaveLength(tries);
    } finally {
      vi.doUnmock('@supabase/supabase-js');
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe('mapMachineRow verified facts (U01)', () => {
  it('carries field-checked access and payment through unchanged', () => {
    const m = mapMachineRow({ id: 4, name: 'W', building: 'B', latitude: 1, longitude: 2, access: 'card_entry',
      payment_accepted: ['card', 'dukecard'], payment_not_accepted: ['cash'], verified_at: '2026-12-13T15:00:00Z' });
    expect(m).toMatchObject({ access: 'card_entry', paymentAccepted: ['card', 'dukecard'], paymentNotAccepted: ['cash'], verifiedAt: '2026-12-13T15:00:00Z' });
  });
});


describe('Q02 evidence labels switch', () => {
  it.each([[undefined, true], ['0', false]])('MUNCHR_EVIDENCE_LABELS=%s: reads public evidence = %s', async (flag, reads) => {
    vi.resetModules();
    const tables = [];
    vi.doMock('@supabase/supabase-js', () => ({
      createClient: () => ({
        from: (table) => {
          tables.push(table);
          const b = {
            select: () => b, order: () => b, eq: () => b, neq: () => b, limit: () => b,
            then: (ok, fail) => Promise.resolve(
              table === 'machines' ? { data: [{ id: 4, name: 'W', building: 'B', latitude: 36, longitude: -78.94, machine_inventory: [] }], error: null }
                : table === 'products' ? { data: [{ id: 9, name: 'Diet Coke' }], error: null }
                : { data: [{ machine_id: 4, product_id: 9, kind: 'sold_out', source: 'student', observed_at: '2026-12-14T09:00:00Z' }], error: null },
            ).then(ok, fail),
          };
          return b;
        },
      }),
    }));
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:1');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    if (flag !== undefined) vi.stubEnv('MUNCHR_EVIDENCE_LABELS', flag);
    try {
      const { fetchMachinesFromDb } = await import('./catalog.js');
      const r = await fetchMachinesFromDb();
      expect(r.status).toBe('ok');
      expect(tables.includes('public_item_evidence')).toBe(reads);
      expect(Object.keys(r.machines[0].evidence)).toEqual(reads ? ['diet-coke'] : []);
    } finally {
      vi.doUnmock('@supabase/supabase-js');
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe('Q03 held feeds', () => {
  it.each([
    [undefined, []],
    ['import', [['source', 'in', '(import)']]],
    ['import, student ,made_up', [['source', 'in', '(import,student)']]], // unknown names are ignored, never sent
  ])('MUNCHR_HELD_SOURCES=%s leaves those sources out of public evidence', async (flag, nots) => {
    vi.resetModules();
    const calls = [];
    vi.doMock('@supabase/supabase-js', () => ({
      createClient: () => ({
        from: (table) => {
          const b = {
            select: () => b, order: () => b, eq: () => b, neq: () => b, limit: () => b,
            not: (...a) => { if (table === 'public_item_evidence') calls.push(a); return b; },
            then: (ok, fail) => Promise.resolve(
              table === 'machines' ? { data: [{ id: 4, name: 'W', building: 'B', latitude: 36, longitude: -78.94, machine_inventory: [] }], error: null }
                : { data: [], error: null },
            ).then(ok, fail),
          };
          return b;
        },
      }),
    }));
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:1');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    if (flag !== undefined) vi.stubEnv('MUNCHR_HELD_SOURCES', flag);
    try {
      const { fetchMachinesFromDb } = await import('./catalog.js');
      expect((await fetchMachinesFromDb()).status).toBe('ok');
      expect(calls).toEqual(nots);
    } finally {
      vi.doUnmock('@supabase/supabase-js');
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});

describe('Q03 public labels failing', () => {
  it.each([['42P01', 'relation "public.public_item_evidence" does not exist'], ['57014', 'canceling statement due to statement timeout']])(
    'still serves the machines and their usual items when the evidence read fails (%s)', async (code, message) => {
      vi.resetModules();
      vi.doMock('@supabase/supabase-js', () => ({
        createClient: () => ({
          from: (table) => {
            const b = {
              select: () => b, order: () => b, eq: () => b, neq: () => b, not: () => b, limit: () => b,
              then: (ok, fail) => Promise.resolve(
                table === 'machines' ? { data: [{ id: 4, name: 'W', building: 'B', latitude: 36, longitude: -78.94, machine_inventory: [{ available: true, products: { name: 'Diet Coke' } }] }], error: null }
                  : table === 'products' ? { data: [{ id: 9, name: 'Diet Coke' }], error: null }
                  : { data: null, error: { code, message } },
              ).then(ok, fail),
            };
            return b;
          },
        }),
      }));
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:1');
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
      try {
        const { fetchMachinesFromDb } = await import('./catalog.js');
        const r = await fetchMachinesFromDb();
        expect(r.status).toBe('ok');
        expect(r.machines[0]).toMatchObject({ products: ['Diet Coke'], evidence: {}, stock: { 'diet-coke': { state: 'previously_seen' } } });
      } finally {
        vi.doUnmock('@supabase/supabase-js');
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    });
});

describe('machine type (G02 site checks)', () => {
  it('passes the field-checked equipment type through, null when never checked', () => {
    expect(mapMachineRow({ id: 1, name: 'M', building: 'B', latitude: 36, longitude: -78.94, machine_inventory: [], equipment_type: 'combo' }).equipmentType).toBe('combo');
    expect(mapMachineRow({ id: 1, name: 'M', building: 'B', latitude: 36, longitude: -78.94, machine_inventory: [] }).equipmentType).toBeNull();
  });
});
