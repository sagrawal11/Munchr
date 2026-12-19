// §05 / B01 done-when: every alias and canonical name runs through BOTH consumers (student search and
// the demand report's coverage) with set equality, on the same frozen catalog.
import { describe, it, expect } from 'vitest';
import { vendingMachines } from '../src/data/vendingMachines.js';
import { VendingMachineSearch } from '../lib/search.js';
import { reportCoverage } from '../lib/demandReport.js';
import { LEGACY_ALIAS_KEYS } from './fixtures/legacy-aliases.js';

const engine = new VendingMachineSearch(vendingMachines);
const ids = (machines) => machines.map(m => m.id).sort((a, b) => a - b);
const searchSet = (q) => ids(engine.search(q).results.map(r => r.machine));
const reportSet = (q) => ids(reportCoverage(q, vendingMachines).hits.map(h => h.machine));

const products = [...new Set(vendingMachines.flatMap(m => m.products))];
const buildings = [...new Set(vendingMachines.map(m => m.building))];

describe('search ↔ report parity', () => {
  it.each(LEGACY_ALIAS_KEYS)('legacy alias "%s"', (q) => {
    expect(searchSet(q)).toEqual(reportSet(q));
  });
  it.each(products)('canonical product "%s"', (q) => {
    expect(searchSet(q)).toEqual(reportSet(q));
    expect(searchSet(q).length).toBeGreaterThan(0); // every listed product is findable
  });
  it.each(buildings)('building "%s"', (q) => {
    expect(searchSet(q)).toEqual(reportSet(q));
    expect(searchSet(q).length).toBeGreaterThan(0);
  });
  it('the scoped report resolves intent against the full catalog', () => {
    // Report scoped to one building: "Perkins" is still a building lookup, not an unknown product.
    const wilkinson = vendingMachines.filter(m => m.building === 'Wilkinson');
    expect(reportCoverage('Perkins', wilkinson, vendingMachines).intent.type).toBe('building');
    expect(reportCoverage('Purple Doritos', wilkinson, vendingMachines).intent.primaryProductId).toBe('doritos-spicy-sweet-chili');
  });
});
