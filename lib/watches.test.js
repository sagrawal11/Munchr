import { describe, it, expect } from 'vitest';
import { readWatches, toggleWatch, checkWatches, dismissAlert, isWatched, WATCHES_KEY } from './watches.js';
import { FAVORITES_KEY } from './favorites.js';

const H = 3600_000;
const T0 = Date.parse('2026-12-10T15:00:00Z');
const at = (h) => new Date(T0 + h * H).toISOString();
// A fictional machine whose Celsius evidence we write per test.
const machineWith = (evidence) => [{ id: 4, name: 'Wilkinson Vending Machine', building: 'Wilkinson', products: ['Celsius'], evidence: { celsius: evidence } }];
const soldOut = { kind: 'sold_out', source: 'student', observed_at: at(0), session: 's1' };
const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), keys: () => [...m.keys()] }; };
const watch = { machineId: 4, product: 'Celsius', label: 'Wilkinson Vending Machine', absentAsOf: at(0) };

describe('F04 restock watch', () => {
  it('is kept on the device under its own key, apart from favorites and analytics', () => {
    const s = memory();
    const list = toggleWatch(s, watch);
    expect(isWatched(list, 4, 'Celsius')).toBe(true);
    expect(readWatches(s)).toEqual([{ ...watch, backAsOf: null, pending: false }]);
    expect(s.keys()).toEqual([WATCHES_KEY]);
    expect(WATCHES_KEY).not.toBe(FAVORITES_KEY);
    expect(toggleWatch(s, watch)).toEqual([]); // stop watching
  });

  it('alerts once when a verified check finds it back after the known absence', () => {
    const list = [{ ...watch, backAsOf: null, pending: false }];
    const back = machineWith([soldOut, { kind: 'refill', source: 'operator', observed_at: at(2) }]);
    const first = checkWatches(list, back, T0 + 3 * H);
    expect(first.alerts).toEqual([expect.objectContaining({ machineId: 4, product: 'Celsius', asOf: at(2) })]);
    expect(first.list[0]).toMatchObject({ backAsOf: at(2), pending: true });
    // The same return, checked again, doesn't alert again.
    expect(checkWatches(first.list, back, T0 + 4 * H).alerts).toEqual([]);
    // Dismissing clears the pending alert without re-arming.
    const dismissed = dismissAlert(first.list, 4, 'Celsius');
    expect(dismissed[0]).toMatchObject({ pending: false, backAsOf: at(2) });
    expect(checkWatches(dismissed, back, T0 + 4 * H).alerts).toEqual([]);
  });

  it('needs a credible positive: one student report isn\'t enough, two are', () => {
    const list = [{ ...watch, backAsOf: null, pending: false }];
    const one = machineWith([soldOut, { kind: 'sighting', source: 'student', observed_at: at(1), session: 's2' }]);
    // At 1.5 h the 2-hour sold-out report still stands, so reports disagree: no alert either way.
    expect(checkWatches(list, one, T0 + 1.5 * H).alerts).toEqual([]);
    expect(checkWatches(list, one, T0 + 2.5 * H).alerts).toEqual([]);
    const two = machineWith([soldOut, { kind: 'sighting', source: 'student', observed_at: at(1), session: 's2' }, { kind: 'sighting', source: 'student', observed_at: at(1.2), session: 's3' }]);
    expect(checkWatches(list, two, T0 + 1.5 * H).alerts).toEqual([]);
    expect(checkWatches(list, two, T0 + 2.5 * H).alerts).toHaveLength(1);
  });

  it('ignores a positive from before the absence, and an absence that just expires', () => {
    const list = [{ ...watch, absentAsOf: at(5), backAsOf: null, pending: false }];
    const before = machineWith([{ kind: 'count', source: 'operator', observed_at: at(1), remaining_count: 6 }]);
    expect(checkWatches(list, before, T0 + 6 * H).alerts).toEqual([]);
    const expired = machineWith([{ ...soldOut, observed_at: at(5) }]); // a student sold-out lasts 2 h, then it's unknown
    expect(checkWatches(list, expired, T0 + 9 * H).alerts).toEqual([]);
  });

  it('re-arms on a newer absence, so the next return alerts again', () => {
    const list = [{ ...watch, backAsOf: at(2), pending: false }];
    const outAgain = machineWith([{ kind: 'count', source: 'operator', observed_at: at(10), remaining_count: 0 }]);
    const rearmed = checkWatches(list, outAgain, T0 + 11 * H);
    expect(rearmed.alerts).toEqual([]);
    expect(rearmed.list[0]).toMatchObject({ absentAsOf: at(10) });
    const backAgain = machineWith([{ kind: 'count', source: 'operator', observed_at: at(10), remaining_count: 0 }, { kind: 'refill', source: 'import', observed_at: at(12) }]);
    expect(checkWatches(rearmed.list, backAgain, T0 + 13 * H).alerts).toEqual([expect.objectContaining({ asOf: at(12) })]);
  });

  it('marks a watch whose machine or product is gone, and never alerts on it', () => {
    const list = [{ ...watch, machineId: 70, backAsOf: null, pending: false }];
    const r = checkWatches(list, machineWith([]), T0);
    expect(r.alerts).toEqual([]);
    expect(r.list[0].gone).toBe(true);
  });
});
