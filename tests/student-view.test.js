// B03: the map and the list come from one derivation, so filters, a late location fix and a delayed
// catalog refresh can never disagree or restore unfiltered results.
import { describe, it, expect } from 'vitest';
import { deriveView, keepPlaces, localGapFields, nearestBand, nearestBuilding, popularPicks } from '../lib/search.js';
import { getMachineCampus } from '../lib/campus.js';
import { vendingMachines } from '../src/data/vendingMachines.js';

const ids = (ms) => ms.map(m => m.id);
const eastOnly = (ms) => ms.every(m => getMachineCampus(m) === 'east');

describe('deriveView', () => {
  it('East search → location approval → delayed catalog refresh stays East, map == list', () => {
    const query = { term: 'Celsius' };
    const before = deriveView({ machines: vendingMachines, query, campusFilter: 'east' });
    expect(before.results.length).toBeGreaterThan(0);
    expect(eastOnly(before.visibleMachines)).toBe(true);

    // Location arrives later (somewhere on West Campus): results re-sort but stay filtered.
    const located = deriveView({ machines: vendingMachines, query, campusFilter: 'east', userLocation: { latitude: 36.0003, longitude: -78.9393 } });
    expect(eastOnly(located.visibleMachines)).toBe(true);
    expect(ids(located.visibleMachines)).toEqual(ids(located.results.map(r => r.machine)));
    const d = located.results.map(r => r.distance);
    expect([...d].sort((a, b) => a - b)).toEqual(d);

    // Then a newer catalog lands with an extra East machine carrying Celsius.
    const refreshed = [...vendingMachines, { id: 900, name: 'New East', building: 'Pegram Residence Hall', location: [36.0077, -78.9153], products: ['Celsius'] }];
    const after = deriveView({ machines: refreshed, query, campusFilter: 'east', userLocation: { latitude: 36.0003, longitude: -78.9393 } });
    expect(eastOnly(after.visibleMachines)).toBe(true);
    expect(ids(after.visibleMachines)).toContain(900);
    expect(after.results.length).toBe(before.results.length + 1);
  });

  it('browsing shows only the selected campus on the map', () => {
    expect(eastOnly(deriveView({ machines: vendingMachines, query: null, campusFilter: 'east' }).visibleMachines)).toBe(true);
    expect(deriveView({ machines: vendingMachines, query: null }).visibleMachines).toHaveLength(64);
  });

  it('reports matches hidden by the campus filter (for the cross-campus prompt and "broaden campus")', () => {
    const v = deriveView({ machines: vendingMachines, query: { term: 'Perkins' }, campusFilter: 'east' });
    expect(v.results).toEqual([]);
    expect(v.hiddenByCampus).toBe(1);
    expect(v.intent.type).toBe('building');
  });

  it('a suggestion pick survives re-derivation', () => {
    const v = deriveView({ machines: vendingMachines, query: { term: 'anything', pick: { type: 'product', id: 'kitkat' } } });
    expect(v.results.every(r => r.products.includes('KitKat'))).toBe(true);
  });
});

describe('stock-aware ranking (C04)', () => {
  const now = Date.parse('2026-12-14T09:20:00Z');
  const twoWithCelsius = vendingMachines.filter(m => m.products.includes('Celsius')).slice(0, 2);
  const [first, second] = twoWithCelsius.map(m => ({ ...m, evidence: {} }));
  first.evidence = { celsius: [{ kind: 'sold_out', source: 'student', observed_at: '2026-12-14T09:00:00Z' }] };

  it('a reported stockout ranks below credible alternatives, with its label', () => {
    const v = deriveView({ machines: [first, second], query: { term: 'Celsius' }, now });
    expect(v.results.map(r => r.machine.id)).toEqual([second.id, first.id]);
    expect(v.results[1].stock.Celsius.state).toBe('sold_out');
    expect(v.results[0].stock.Celsius.state).toBe('previously_seen');
  });

  it('the stockout stops counting once it expires (re-derived with a later clock)', () => {
    const later = deriveView({ machines: [first, second], query: { term: 'Celsius' }, now: now + 3 * 3600_000 });
    expect(later.results.every(r => r.stock.Celsius.state === 'previously_seen')).toBe(true);
  });
});

describe('keepPlaces (C01: a report never moves the card under the thumb)', () => {
  const now = Date.parse('2026-12-14T09:20:00Z');
  const withCelsius = vendingMachines.filter(m => m.products.includes('Celsius')).slice(0, 3).map(m => ({ ...m, evidence: {} }));
  it('keeps the first ranking while a new sold-out report would rank that machine last', () => {
    const first = deriveView({ machines: withCelsius, query: { term: 'Celsius' }, now });
    const ids = first.results.map(r => r.machine.id);
    const reported = withCelsius.map(m => (m.id === ids[0] ? { ...m, evidence: { celsius: [{ kind: 'sold_out', source: 'student', observed_at: '2026-12-14T09:19:00Z' }] } } : m));
    const next = deriveView({ machines: reported, query: { term: 'Celsius' }, now });
    expect(next.results.at(-1).machine.id).toBe(ids[0]);
    const kept = keepPlaces(next.results, ids);
    expect(kept.map(r => r.machine.id)).toEqual(ids);
    expect(kept[0].stock.Celsius.state).toBe('sold_out');
  });
  it('appends machines that were not in the earlier order', () => {
    const r = (id) => ({ machine: { id } });
    expect(keepPlaces([r(3), r(9), r(1)], [1, 3]).map(x => x.machine.id)).toEqual([1, 3, 9]);
  });
});

describe('result sorts (U01)', () => {
  const now = Date.parse('2026-12-14T09:20:00Z');
  const near = { latitude: 36.0003, longitude: -78.9393 };
  const four = vendingMachines.filter(m => m.products.includes('Celsius')).slice(0, 4).map(m => ({ ...m, evidence: {} }));
  const seen = (iso) => ({ celsius: [{ kind: 'sighting', source: 'student', observed_at: iso }] });
  four[1].evidence = { celsius: [{ kind: 'sold_out', source: 'student', observed_at: '2026-12-14T09:10:00Z' }] };
  four[2].evidence = seen('2026-12-14T09:15:00Z');
  four[3].evidence = seen('2026-12-14T08:00:00Z');
  const ids = (v) => v.results.map(r => r.machine.id);

  it('nearest: pure straight-line distance, a stockout included where it is', () => {
    const v = deriveView({ machines: four, query: { term: 'Celsius' }, userLocation: near, now, sort: 'nearest' });
    const d = v.results.map(r => r.distance);
    expect(d).toEqual([...d].sort((a, b) => a - b));
  });

  it('recently checked: newest evidence first, never-checked last', () => {
    const v = deriveView({ machines: four, query: { term: 'Celsius' }, now, sort: 'recent' });
    expect(ids(v)).toEqual([four[2].id, four[1].id, four[3].id, four[0].id]);
  });

  it('best match (default) keeps credible options ahead of a reported stockout', () => {
    expect(ids(deriveView({ machines: four, query: { term: 'Celsius' }, now })).at(-1)).toBe(four[1].id);
  });
});

describe('access and payment filters (U02)', () => {
  const now = Date.parse('2026-12-14T14:00:00Z');
  const three = vendingMachines.filter(m => m.products.includes('Celsius')).slice(0, 3).map(m => ({ ...m, evidence: {}, paymentAccepted: [], paymentNotAccepted: [] }));
  three[0].paymentAccepted = ['food_points'];
  three[1].paymentNotAccepted = ['food_points'];
  const run = (opts) => deriveView({ machines: three, query: { term: 'Celsius' }, now, ...opts });
  const ids = (v) => v.results.map(r => r.machine.id);

  it('drops machines that fail, and keeps unknowns only when asked, marked as not verified', () => {
    expect(ids(run({ filters: { ids: ['food_points'], includeUnknown: false } }))).toEqual([three[0].id]);
    const v = run({ filters: { ids: ['food_points'], includeUnknown: true } });
    expect(ids(v)).toEqual([three[0].id, three[2].id]);
    expect(v.results.map(r => r.unverified)).toEqual([[], ['Food Points']]);
    expect(v.visibleMachines.map(m => m.id)).toEqual(ids(v)); // the map shows what the list shows
    expect(v.hiddenByFilters).toBe(1);
  });

  it('filters the map before any search too', () => {
    const v = deriveView({ machines: three, query: null, now, filters: { ids: ['food_points'], includeUnknown: false } });
    expect(v.visibleMachines.map(m => m.id)).toEqual([three[0].id]);
  });

  it('changes nothing with no filters on', () => {
    expect(ids(run({}))).toEqual(ids(run({ filters: { ids: [], includeUnknown: false } })));
  });
});


describe('E04 local gap: why a product search from a chosen building has no usable match nearby', () => {
  const soldOut = { 'lays-classic': [{ kind: 'sold_out', source: 'student', observed_at: '2026-12-14T14:00:00Z', moderation_state: 'accepted' }] };
  const machines = [
    { id: 1, building: 'Alpha', location: [36.0, -78.94], products: ['Celsius'], access: 'public' },
    { id: 2, building: 'Beta', location: [36.0054, -78.94], products: ['Celsius', 'Takis Fuego'] }, // ~600 m (1,970 ft)
    { id: 3, building: 'Gamma', location: [36.00135, -78.94], products: ['Doritos Nacho Cheese'], access: 'residents_only' }, // ~150 m (493 ft)
    { id: 4, building: 'Delta', location: [36.0011, -78.94], products: ['Lays Classic'], evidence: soldOut }, // ~120 m, sold out
  ];
  const now = Date.parse('2026-12-14T15:00:00Z');
  const gap = (term, origin = 'Alpha') => localGapFields(deriveView({ machines, query: { term }, now }), origin, machines);

  it('gives the band from any starting point to the nearest usable result (H03), none when nothing is usable', () => {
    const v = (term) => deriveView({ machines, query: { term }, now });
    expect(nearestBand(v('Takis Fuego'), [36.0, -78.94])).toBe('1000_2000ft');
    expect(nearestBand(v('Celsius'), [36.0054, -78.94])).toBe('under_250ft'); // from Beta, its own Celsius
    expect(nearestBand(v('Lays Classic'), [36.0, -78.94])).toBeNull(); // only match reported sold out
    expect(nearestBand(v('Celsius'), null)).toBeNull();
  });

  it('names the reason and the band to the nearest usable match', () => {
    expect(gap('Celsius')).toEqual({ local_gap: 'none', distance_band: 'under_250ft' });
    expect(gap('Takis Fuego')).toEqual({ local_gap: 'distance', distance_band: '1000_2000ft' });
    expect(gap('Doritos Nacho Cheese')).toEqual({ local_gap: 'access', distance_band: '250_500ft' });
    expect(gap('Lays Classic')).toEqual({ local_gap: 'stockout' });
  });

  it('records nothing without a chosen building or for searches that aren\'t for a product', () => {
    expect(gap('Celsius', '')).toEqual({});
    expect(gap('Celsius', 'Nowhere Hall')).toEqual({});
    expect(gap('Alpha')).toEqual({}); // a building lookup
    expect(gap('zzqx')).toEqual({}); // unresolved: could be a typo, not a stocking gap
  });
});


describe('nearest building from a shared location (counts toward demand; never the coordinates)', () => {
  const machines = [
    { id: 1, building: 'Alpha', location: [36.0, -78.94] },
    { id: 2, building: 'Beta', location: [36.0011, -78.94] }, // ~120 m north of Alpha
    { id: 3, building: 'Gamma', location: null },
  ];
  const at = (lat, accuracy = 20) => ({ latitude: lat, longitude: -78.94, accuracy });

  it('names the closest machine building when the fix is close and precise', () => {
    expect(nearestBuilding(machines, at(36.0001))).toBe('Alpha');
    expect(nearestBuilding(machines, at(36.0009))).toBe('Beta');
  });

  it('names nothing when nobody is near a machine building, the fix is vague, or there is no fix', () => {
    expect(nearestBuilding(machines, at(36.004))).toBeNull(); // ~330 m from Beta: somewhere else
    expect(nearestBuilding(machines, at(36.0001, 250))).toBeNull(); // GPS could be off by a building or two
    expect(nearestBuilding(machines, null)).toBeNull();
  });
});

describe('popular right now: what people searched lately, and the machines that carry it', () => {
  const machines = [
    { id: 1, building: 'Alpha', location: [36.0, -78.94], products: ['Celsius', 'Doritos'] },
    { id: 2, building: 'Beta', location: [36.01, -78.94], products: ['Celsius'] },
    { id: 3, building: 'Gamma', location: [36.02, -78.94], products: ['Kit Kat'] },
  ];

  it('keeps the popular order, names each product as the catalog does, and lists the machines carrying it', () => {
    const picks = popularPicks(machines, ['celsius', 'kit-kat'], null);
    expect(picks.map(p => [p.id, p.name, p.machines.map(x => x.machine.building)])).toEqual([
      ['celsius', 'Celsius', ['Alpha', 'Beta']], ['kit-kat', 'Kit Kat', ['Gamma']]]);
  });

  it('puts the nearest machine first from a shared location', () => {
    const [celsius] = popularPicks(machines, ['celsius'], { latitude: 36.011, longitude: -78.94 });
    expect(celsius.machines.map(x => x.machine.building)).toEqual(['Beta', 'Alpha']);
    expect(celsius.machines[0].miles).toBeLessThan(0.1);
  });

  it('drops products no machine in view carries, and stops at the limit', () => {
    expect(popularPicks(machines, ['twix', 'doritos', 'celsius', 'kit-kat'], null, 2).map(p => p.id)).toEqual(['doritos', 'celsius']);
    expect(popularPicks(machines, undefined, null)).toEqual([]);
  });
});
