import { describe, it, expect } from 'vitest';
import { alternativesFor } from './alternatives.js';

// H02: up to three compatible products when nothing usable matched, each with where, how far, doors and evidence.
const now = Date.parse('2026-12-01T15:00:00Z');
const m = (id, lat, products, o = {}) => ({ id, name: `M${id}`, building: `B${id}`, location: [lat, -78.94], products, ...o });
const machines = [
  m(1, 36.000, ['Celsius', 'Doritos Nacho Cheese']),
  m(2, 36.001, ['Monster'], { access: 'card_entry' }),
  m(3, 36.010, ['Celsius', 'Diet Coke']),
  m(4, 36.002, ['Bang'], { evidence: { bang: [{ kind: 'sold_out', source: 'student', observed_at: '2026-12-01T14:30:00Z' }] } }),
  m(5, 36.003, ['Rockstar', 'Coke Zero', 'Coca Cola']),
  m(6, 36.004, ['Red Bull'], { evidence: { 'red-bull': [{ kind: 'sold_out', source: 'student', observed_at: '2026-12-01T14:30:00Z' }] } }),
];

describe('alternativesFor (H02)', () => {
  it('offers up to three products of the same kind, nearest usable first, with distance, doors and stock', () => {
    const alts = alternativesFor('Red Bull', machines, { from: [36.000, -78.94], now });
    expect(alts.map(a => [a.product, a.machine.id])).toEqual([['Celsius', 1], ['Monster', 2], ['Rockstar', 5]]);
    expect(alts[0].miles).toBe(0);
    expect(alts[1]).toMatchObject({ access: 'card_entry' });
    expect(alts[0].stock.state).toBe('previously_seen');
  });

  it('never offers the searched product or one only reported sold out', () => {
    const names = alternativesFor('Red Bull', machines, { from: [36.0, -78.94], now, max: 10 }).map(a => a.product);
    expect(names).not.toContain('Red Bull');
    expect(names).not.toContain('Bang');
    expect(alternativesFor('celsius', machines, { now, exclude: ['Celsius'], max: 10 }).map(a => a.product)).not.toContain('Celsius');
  });

  it('keeps a diet preference: a diet soda is only swapped for another diet or zero-sugar one', () => {
    expect(alternativesFor('Diet Pepsi', machines, { from: [36.0, -78.94], now }).map(a => a.product)).toEqual(['Coke Zero', 'Diet Coke']);
  });

  it('offers nothing when it cannot tell what kind of product was meant', () => {
    expect(alternativesFor('Prime', machines, { now })).toEqual([]);
    expect(alternativesFor('', machines, { now })).toEqual([]);
  });

  it('without a starting point, gives no distance and ranks by how many machines have it', () => {
    const alts = alternativesFor('Red Bull', machines, { now });
    expect(alts[0]).toMatchObject({ product: 'Celsius', miles: null });
  });
});
