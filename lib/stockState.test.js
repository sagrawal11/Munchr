import { describe, it, expect } from 'vitest';
import { resolveStock, stockLabel, itemStock, shownState, assortmentLabel } from './stockState.js';

const at = (hhmm) => `2026-12-14T${hhmm}:00.000Z`;
const ev = (o) => ({ moderation_state: 'accepted', ...o });

describe('resolveStock: the spec §08 clock test', () => {
  const count8 = ev({ kind: 'count', source: 'operator', observed_at: at('08:00'), remaining_count: 6 });
  const soldOut9 = ev({ kind: 'sold_out', source: 'student', observed_at: at('09:00'), session: 's1' });
  const refill920 = ev({ kind: 'refill', source: 'operator', observed_at: at('09:20') });
  const late7 = ev({ kind: 'count', source: 'import', observed_at: at('07:00'), remaining_count: 0 }); // arrives last

  it('8 am count of six, 9 am sold-out → uncertain at 9:05', () => {
    const s = resolveStock([count8, soldOut9], { now: at('09:05') });
    expect(s).toMatchObject({ state: 'conflict', reason: 'reports_disagree', count: null, review: true });
    expect(stockLabel(s, at('09:05'))).toBe('Recent reports disagree');
  });

  it('a verified 9:20 refill resolves it', () => {
    const s = resolveStock([count8, soldOut9, refill920], { now: at('09:25') });
    expect(s).toMatchObject({ state: 'available', reason: 'operator_refill', asOf: at('09:20') });
  });

  it('a delayed 7 am file changes history only', () => {
    const s = resolveStock([count8, soldOut9, refill920, late7], { now: at('09:45') });
    expect(s).toMatchObject({ state: 'available', asOf: at('09:20') });
  });

  it('a 9:30 edit that is not stock evidence leaves the refill time untouched', () => {
    const price = ev({ kind: 'price', source: 'operator', observed_at: at('09:30') });
    expect(resolveStock([count8, soldOut9, refill920, price], { now: at('09:35') }).asOf).toBe(at('09:20'));
  });

  it('is deterministic: the same evidence at the same time gives the same state', () => {
    const all = [late7, refill920, soldOut9, count8];
    expect(resolveStock(all, { now: at('09:45') })).toEqual(resolveStock([...all].reverse(), { now: at('09:45') }));
  });
});

describe('resolveStock: rules', () => {
  it('requires an explicit clock', () => {
    expect(() => resolveStock([])).toThrow(/clock/);
  });

  it('no evidence → unknown; old survey only → previously seen, stock unknown', () => {
    expect(resolveStock([], { now: at('12:00') }).state).toBe('unknown');
    const backfill = ev({ kind: 'sighting', source: 'backfill', observed_at: null });
    const s = resolveStock([backfill], { now: at('12:00') });
    expect(s).toMatchObject({ state: 'previously_seen', asOf: null });
    expect(stockLabel(s, at('12:00'))).toBe('Previously seen here. Current stock unknown');
  });

  it('a student sighting lasts four hours, a sold-out report two', () => {
    const seen = ev({ kind: 'sighting', source: 'student', observed_at: at('08:00'), session: 'a' });
    expect(resolveStock([seen], { now: at('11:59') }).state).toBe('available');
    expect(resolveStock([seen], { now: at('12:01') }).state).toBe('previously_seen');
    const out = ev({ kind: 'sold_out', source: 'student', observed_at: at('08:00') });
    expect(resolveStock([out], { now: at('09:59') }).state).toBe('sold_out');
    expect(resolveStock([out], { now: at('10:01') }).state).toBe('unknown');
  });

  it('two distinct sessions → "Reported twice"; one session twice still counts once', () => {
    const a = ev({ kind: 'sighting', source: 'student', observed_at: at('08:00'), session: 'a' });
    const a2 = ev({ kind: 'sighting', source: 'student', observed_at: at('08:10'), session: 'a' });
    const b = ev({ kind: 'sighting', source: 'student', observed_at: at('08:20'), session: 'b' });
    expect(resolveStock([a, a2], { now: at('08:30') }).reports).toBe(1);
    const s = resolveStock([a, a2, b], { now: at('08:30') });
    expect(stockLabel(s, at('08:30'))).toBe('Reported twice, last 10 minutes ago');
    expect(stockLabel(resolveStock([a], { now: at('08:25') }), at('08:25'))).toBe('Reported available 25 minutes ago');
  });

  it('ignores undone, superseded, unmoderated and future evidence', () => {
    const base = { kind: 'sold_out', source: 'student', observed_at: at('08:00') };
    for (const e of [ev({ ...base, undone: true }), ev({ ...base, superseded_by: 'x' }), { ...base, moderation_state: 'pending' }, ev({ ...base, observed_at: at('09:00') })]) {
      expect(resolveStock([e], { now: at('08:30') }).state).toBe('unknown');
    }
  });

  it('counts a report that is only seconds "ahead" of a lagging page clock or phone, and says just now', () => {
    const e = ev({ kind: 'sold_out', source: 'student', observed_at: '2026-12-14T08:00:40Z' });
    const s = resolveStock([e], { now: at('08:00') });
    expect(s.state).toBe('sold_out');
    expect(stockLabel(s, at('08:00'))).toBe('Reported sold out just now');
  });

  it('shows a count only when count semantics are verified', () => {
    const c = ev({ kind: 'count', source: 'operator', observed_at: at('06:00'), remaining_count: 6 });
    expect(resolveStock([c], { now: at('08:00') }).count).toBeNull();
    const s = resolveStock([c], { now: at('08:00'), config: { countsVerified: true } });
    expect(stockLabel(s, at('08:00'))).toBe('Operator reported 6 remaining, 2 hours ago');
  });

  it('an operator zero count is a measured sold-out', () => {
    const c = ev({ kind: 'count', source: 'operator', observed_at: at('06:00'), remaining_count: 0 });
    expect(resolveStock([c], { now: at('08:00') }).state).toBe('sold_out');
  });

  it('a student "doesn\'t carry it" flags review without touching stock', () => {
    const seen = ev({ kind: 'sighting', source: 'field_audit', observed_at: at('08:00') });
    const nc = ev({ kind: 'not_carried', source: 'student', observed_at: at('08:30') });
    expect(resolveStock([seen, nc], { now: at('09:00') })).toMatchObject({ state: 'available', reason: 'field_check', review: true });
  });

  it('reports the next expiry so cached results re-evaluate', () => {
    const seen = ev({ kind: 'sighting', source: 'student', observed_at: at('08:00') });
    expect(resolveStock([seen], { now: at('08:30') }).expiresAt).toBe(at('12:00'));
    const capped = ev({ ...seen, expires_at: at('09:00') });
    expect(resolveStock([capped], { now: at('08:30') }).expiresAt).toBe(at('09:00'));
  });
});

describe('itemStock', () => {
  const machine = { products: ['Diet Coke', 'Water'], stock: { 'diet-coke': { state: 'previously_seen' }, water: { state: 'unknown' } },
    evidence: { 'diet-coke': [{ kind: 'sold_out', source: 'student', observed_at: at('09:00') }] } };
  it('uses live evidence first', () => {
    expect(itemStock(machine, 'Diet Coke', at('09:20')).state).toBe('sold_out');
  });
  it('falls back to the assortment once the report expires, never to "available"', () => {
    expect(itemStock(machine, 'Diet Coke', at('11:30'))).toMatchObject({ state: 'previously_seen', reason: 'assortment' });
  });
  it('keeps an unknown assortment entry unknown, and a bundled-survey machine reads previously seen', () => {
    expect(itemStock(machine, 'Water', at('09:20')).state).toBe('unknown');
    expect(itemStock({ products: ['Celsius'] }, 'Celsius', at('09:20')).state).toBe('previously_seen');
    expect(itemStock({ products: ['Celsius'] }, 'Monster', at('09:20')).state).toBe('unknown');
  });
});

describe('shownState (E04 reliability)', () => {
  it('is the best state among the matched products, or null without stock', () => {
    expect(shownState({ a: { state: 'sold_out' }, b: { state: 'available' } })).toBe('available');
    expect(shownState({ a: { state: 'sold_out' } })).toBe('sold_out');
    expect(shownState(undefined)).toBeNull();
  });
});


describe('assortmentLabel (Q03 dated usual assortment)', () => {
  const now = Date.parse('2026-12-14T15:00:00Z');
  it('dates the item list by the last in-person check, in campus time', () => {
    expect(assortmentLabel('2026-12-03T15:00:00Z', now)).toBe('Item list checked in person Dec 3');
    expect(assortmentLabel('2026-12-04T03:00:00Z', now)).toBe('Item list checked in person Dec 3'); // 10 pm in Durham
    expect(assortmentLabel('2025-11-30T15:00:00Z', now)).toBe('Item list checked in person Nov 30, 2025');
  });
  it('says so when the list was never checked in person', () => {
    expect(assortmentLabel(null, now)).toBe('Item list not checked in person yet');
  });
});
