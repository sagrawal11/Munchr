import { describe, it, expect } from 'vitest';
import { proposeChecks, reviewMetrics, fixtureDetection } from './photoAssist.js';

// A fictional catalog and one cabinet's listed products.
const products = [
  { id: 1, name: 'Celsius' }, { id: 2, name: 'Doritos Nacho Cheese' }, { id: 3, name: 'Doritos Cool Ranch' },
  { id: 4, name: 'Doritos Spicy Sweet Chili' }, { id: 5, name: 'Cheetos' }, { id: 6, name: 'Takis' },
];
const rows = [{ productId: 1, name: 'Celsius' }, { productId: 2, name: 'Doritos Nacho Cheese' }, { productId: 5, name: 'Cheetos' }];

describe('F02 photo-assisted proposals', () => {
  it('proposes only what it read clearly, never a count, a removal or a guess', () => {
    const p = proposeChecks({ slots: [
      { label: 'A1', text: 'Celsius', confidence: 0.95, price: 3.25 },
      { label: 'A2', text: 'red doritos', confidence: 0.9 },           // a curated alias: Doritos Nacho Cheese
      { label: 'B1', text: 'Takis', confidence: 0.93 },                // not listed here: an addition to review
      { label: 'B2', text: 'Cheetos', confidence: 0.97, flags: ['glare'] },
      { label: 'B3', text: 'Doritos', confidence: 0.96 },              // several flavors: never pick one
      { label: 'C1', text: 'Celsius', confidence: 0.6 },               // low confidence, and Celsius is already seen
      { label: 'C2', text: 'Mystery Bar', confidence: 0.9 },
      { label: 'C3', empty: true },
    ] }, rows, products);
    expect(p.seen).toEqual([
      { productId: 1, name: 'Celsius', slot: 'A1', listed: true },
      { productId: 2, name: 'Doritos Nacho Cheese', slot: 'A2', listed: true },
      { productId: 6, name: 'Takis', slot: 'B1', listed: false },
    ]);
    expect(p.uncertain.map(u => [u.slot, u.flags])).toEqual([['B2', ['glare']], ['B3', ['several_matches']], ['C1', ['low_confidence']]]);
    expect(p.unrecognized).toEqual([{ slot: 'C2', text: 'Mystery Bar', flags: [] }]);
    expect(p.emptySlots).toEqual(['C3']); // an empty slot isn't tied to a product
    expect(p.notSeen).toEqual([5]);      // listed but not read: left unknown, not proposed as gone
    expect(JSON.stringify(p)).not.toMatch(/count|remaining|absent|sold_out/);
  });

  it('holds back a package matched only by part of its name', () => {
    const p = proposeChecks({ slots: [{ label: 'A1', text: 'Cheeto', confidence: 0.97 }] }, rows, products);
    expect(p.seen).toEqual([]);
    expect(p.uncertain).toEqual([{ slot: 'A1', text: 'Cheeto', flags: ['weak_match'], productId: 5, name: 'Cheetos' }]);
  });

  it('proposes nothing for an opaque cabinet', () => {
    const p = proposeChecks({ opaque: true, slots: [{ label: 'A1', text: 'Celsius', confidence: 0.99 }] }, rows, products);
    expect(p).toMatchObject({ opaque: true, seen: [], notSeen: [1, 2, 5] });
  });

  it('measures the proposals against what the reviewer recorded at the machine', () => {
    const p = proposeChecks({ slots: [
      { label: 'A1', text: 'Celsius', confidence: 0.95 }, { label: 'B1', text: 'Takis', confidence: 0.93 },
    ] }, rows, products);
    // The reviewer kept Celsius, found Takis wasn't there, and saw Cheetos the assistant missed.
    const final = { 1: { result: 'seen' }, 6: { result: 'absent' }, 5: { result: 'seen' }, 2: { result: 'unknown' } };
    expect(reviewMetrics(p, final, 95_000)).toEqual({ proposed: 2, confirmed: 1, falseAdditions: 1, falseRemovals: 0, missed: 1, uncertain: 0, unrecognized: 0, reviewMs: 95_000 });
  });

  it('has a fixture detector that exercises every branch of the review', () => {
    const p = proposeChecks(fixtureDetection(rows), rows, products);
    expect(p.seen.map(s => s.name)).toEqual(['Celsius', 'Doritos Nacho Cheese']);
    expect(p.uncertain).toHaveLength(1);
    expect(p.unrecognized).toHaveLength(1);
    expect(p.emptySlots).toHaveLength(1);
  });
});
