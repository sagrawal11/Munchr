// G01 geographic coverage: the §15 reproducible catalog example, on the bundled Duke catalog.
import { describe, it, expect } from 'vitest';
import { vendingMachines } from '../src/data/vendingMachines.js';
import { buildingPoints, coverage, placementGain, rankPlacements, greedyPlacements } from './coverage.js';

describe('§15 catalog example at 1,000 feet', () => {
  it('uses 52 building points, each the mean of its machines', () => {
    const pts = buildingPoints(vendingMachines);
    expect(pts).toHaveLength(52);
    const fitz = vendingMachines.filter(m => m.building === 'Fitzpatrick Center');
    expect(pts.find(p => p.building === 'Fitzpatrick Center').lat).toBeCloseTo(fitz.reduce((s, m) => s + m.location[0], 0) / fitz.length, 10);
  });

  it.each([
    ['Monster', 11, 42, 57, 6],
    ['Doritos Spicy Sweet Chili', 11, 46, 40, 3],
    ['Fairlife Core Power', 3, 24, 32, 17],
    ['Celsius', 22, 50, 55, 1],
  ])('%s: %i machines, %i buildings in range, adding it at #%i covers %i more', (product, carriers, inRange, id, gain) => {
    const c = coverage(vendingMachines, product);
    expect(c).toMatchObject({ carriers, buildings: 52, inRange });
    expect(placementGain(vendingMachines, product, id).gain).toBe(gain);
    expect(rankPlacements(vendingMachines, product)[0].id).toBe(id); // the example is the best, ties broken by distance saved
  });

  it('names the buildings Monster at #57 newly covers', () => {
    expect(placementGain(vendingMachines, 'Monster', 57).newly.sort()).toEqual([
      'Levine Science Research Center', 'Nello L. Teer Building', 'Old Chemistry Building', 'Reuben Cooke Building',
      'Tel-Com Building', 'Wilkinson',
    ]);
  });

  it('finds no candidate that helps Diet Coke', () => {
    expect(coverage(vendingMachines, 'Diet Coke')).toMatchObject({ carriers: 39, inRange: 51 });
    expect(rankPlacements(vendingMachines, 'Diet Coke')[0].gain).toBe(0);
  });

  it('never offers an existing carrier or an empty machine, and ranks by gain then distance saved', () => {
    const ranked = rankPlacements(vendingMachines, 'Monster');
    const byId = new Map(vendingMachines.map(m => [m.id, m]));
    for (const r of ranked) {
      expect(byId.get(r.id).products).not.toContain('Monster');
      expect(byId.get(r.id).products.length).toBeGreaterThan(0);
    }
    for (let i = 1; i < ranked.length; i++) {
      const [a, b] = [ranked[i - 1], ranked[i]];
      expect(a.gain > b.gain || (a.gain === b.gain && a.savedFt >= b.savedFt)).toBe(true);
    }
  });
});

describe('other limits and cumulative placements', () => {
  it('recomputes the baseline at a different limit', () => {
    const near = coverage(vendingMachines, 'Monster', { limitFt: 500 });
    const far = coverage(vendingMachines, 'Monster', { limitFt: 2000 });
    expect(near.inRange).toBeLessThan(42);
    expect(far.inRange).toBeGreaterThan(42);
    expect(placementGain(vendingMachines, 'Monster', 57, { limitFt: 500 }).gain).toBe(
      coverage(vendingMachines.map(m => (m.id === 57 ? { ...m, products: [...m.products, 'Monster'] } : m)), 'Monster', { limitFt: 500 }).inRange - near.inRange,
    );
  });

  it.each(['Monster', 'Fairlife Core Power', 'Celsius'])('%s: gains after each placement count once and never exceed the original gap', (product) => {
    const gap = 52 - coverage(vendingMachines, product).inRange;
    const steps = greedyPlacements(vendingMachines, product, 5);
    const total = steps.reduce((s, x) => s + x.gain, 0);
    expect(total).toBeLessThanOrEqual(gap);
    expect(new Set(steps.flatMap(x => x.newly)).size).toBe(total); // no building counted twice
    expect(steps.at(-1).inRange).toBe(52 - gap + total);
  });
});
