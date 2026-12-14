// B03: the map and the list come from one derivation, so filters, a late location fix and a delayed
// catalog refresh can never disagree or restore unfiltered results.
import { describe, it, expect } from 'vitest';
import { deriveView } from '../lib/search.js';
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
