// G01 geographic coverage: the §15 reproducible catalog example, on the bundled Duke catalog.
import { describe, it, expect } from 'vitest';
import { vendingMachines } from '../src/data/vendingMachines.js';
import { buildingPoints, coverage, placementGain, rankPlacements, greedyPlacements, siteChecks, siteVerdict, coverageRange } from './coverage.js';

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
    expect(coverage(vendingMachines, 'Diet Coke').covered).toHaveLength(51);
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

describe('site checks before any site is suggested (G02)', () => {
  const m = (o) => ({ id: 1, building: 'B', location: [36, -78.94], products: ['Doritos Nacho Cheese'], equipmentType: null, access: null, hours: null, ...o });
  const state = (checks, id) => checks.find(c => c.id === id).state;

  it('fits drinks only where a machine can hold and chill them', () => {
    expect(state(siteChecks(m({ equipmentType: 'drink' }), 'Monster'), 'fit')).toBe('ok');
    expect(state(siteChecks(m({ equipmentType: 'combo' }), 'Monster'), 'fit')).toBe('ok');
    expect(state(siteChecks(m({ equipmentType: 'snack' }), 'Monster'), 'fit')).toBe('fail');
    expect(state(siteChecks(m({}), 'Monster'), 'fit')).toBe('unknown'); // type never checked
    expect(state(siteChecks(m({ equipmentType: 'drink' }), 'Doritos Spicy Sweet Chili'), 'fit')).toBe('fail');
    expect(state(siteChecks(m({ equipmentType: 'snack' }), 'Doritos Spicy Sweet Chili'), 'fit')).toBe('ok');
  });

  it('flags doors and hours, and never knows slots or agreements from the catalog', () => {
    const c = siteChecks(m({ access: 'card_entry', hours: { always: true } }), 'Monster');
    expect(state(c, 'entry')).toBe('limited');
    expect(state(siteChecks(m({ access: 'restricted' }), 'Monster'), 'entry')).toBe('fail');
    expect(state(siteChecks(m({ access: 'public' }), 'Monster'), 'entry')).toBe('ok');
    expect(state(siteChecks(m({}), 'Monster'), 'entry')).toBe('unknown');
    expect(state(c, 'hours')).toBe('ok');
    expect(state(siteChecks(m({}), 'Monster'), 'hours')).toBe('unknown');
    expect(state(c, 'slot')).toBe('unknown');
    expect(state(c, 'agreement')).toBe('unknown');
  });

  it('calls a site unsuitable on any failure, otherwise counts what is still open', () => {
    expect(siteVerdict(siteChecks(m({ equipmentType: 'snack' }), 'Monster'))).toEqual({ suitable: false, open: 4 });
    expect(siteVerdict(siteChecks(m({ equipmentType: 'drink', access: 'public', hours: { always: true } }), 'Monster'))).toEqual({ suitable: true, open: 2 });
  });
});

describe('coverage with hours unknown (G02 uncertainty)', () => {
  const at = Date.parse('2026-12-15T03:00:00Z'); // 10 pm Monday in Durham
  const open = { always: true };
  it('gives a range: machines with unknown hours count only in the upper bound, known-closed ones never', () => {
    const cat = vendingMachines.map(m => ({ ...m, hours: m.id === 57 ? open : null }));
    const r = coverageRange(cat, 'Monster', { at });
    expect(r.high).toBe(42); // every carrier might be open
    expect(r.low).toBe(0); // no carrier is known to be open at 10 pm
    const closed = cat.map(m => (m.products.includes('Monster') ? { ...m, hours: { weekly: {} } } : m));
    expect(coverageRange(closed, 'Monster', { at })).toMatchObject({ low: 0, high: 0 });
  });

  it('is a single number when no time is chosen', () => {
    expect(coverageRange(vendingMachines, 'Monster', {})).toMatchObject({ low: 42, high: 42 });
  });
});
