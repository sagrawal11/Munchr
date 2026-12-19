import { describe, it, expect } from 'vitest';
import { buildQueue, rowActions } from './moderation.js';

const at = (hhmm) => `2026-12-14T${hhmm}:00Z`;
const now = at('10:00');
let n = 0;
const row = (o) => ({
  id: `r${++n}`, machine_id: 4, product_id: 7, kind: 'sighting', source: 'student', detail: null, session_id: `s${n}`,
  observed_at: o.received_at || at('09:50'), received_at: at('09:50'), expires_at: null, moderation_state: 'accepted', superseded_by: null, ...o,
});

describe('buildQueue (C03)', () => {
  it('groups by machine and item, newest first, and leaves quiet items out of review', () => {
    const q = buildQueue([row({ received_at: at('09:00') }), row({ received_at: at('09:30') }), row({ product_id: 8 })], { now });
    expect(q).toHaveLength(2);
    const celsius = q.find(i => i.productId === 7);
    expect(celsius.rows.map(r => r.received_at)).toEqual([at('09:30'), at('09:00')]);
    expect(q.every(i => !i.needsReview)).toBe(true);
  });

  it('flags opposite answers from students within the window as a contradiction, and puts it first', () => {
    const q = buildQueue([
      row({ product_id: 8, received_at: at('09:59') }),
      row({ kind: 'sighting', received_at: at('09:00') }),
      row({ kind: 'sold_out', received_at: at('09:40') }),
    ], { now });
    expect(q[0]).toMatchObject({ productId: 7, needsReview: true });
    expect(q[0].flags).toContain('contradiction');
    // Older than the window, or undone/superseded: not a contradiction any more.
    expect(buildQueue([row({ kind: 'sighting', received_at: at('06:00') }), row({ kind: 'sold_out' })], { now })[0].flags).not.toContain('contradiction');
    expect(buildQueue([row({ kind: 'sighting', moderation_state: 'withdrawn' }), row({ kind: 'sold_out' })], { now })[0].flags).not.toContain('contradiction');
  });

  it("flags open \"doesn't carry it\" reports, machine problems and held evidence until someone decides", () => {
    const [nc] = buildQueue([row({ kind: 'not_carried' })], { now });
    expect(nc.flags).toEqual(['not_carried']);
    const [pay] = buildQueue([row({ product_id: null, kind: 'payment', detail: 'card' })], { now });
    expect(pay).toMatchObject({ productId: null, kind: 'payment', flags: ['machine_problem'] });
    const [held] = buildQueue([row({ moderation_state: 'pending' })], { now });
    expect(held.flags).toEqual(['pending']);
    // Resolved (expired) or rejected: off the queue.
    expect(buildQueue([row({ kind: 'not_carried', expires_at: at('09:55') })], { now })[0].needsReview).toBe(false);
    expect(buildQueue([row({ product_id: null, kind: 'access', moderation_state: 'rejected' })], { now })[0].needsReview).toBe(false);
  });

  it('flags a burst: many reports about one machine in a short window, across items', () => {
    const many = [0, 2, 4, 6, 8].map((m, i) => row({ product_id: 7 + i, kind: 'sold_out', received_at: at(`09:${String(30 + m).padStart(2, '0')}`) }));
    const q = buildQueue(many, { now });
    expect(q.every(i => i.flags.includes('burst'))).toBe(true);
    const spread = [0, 20, 40, 60, 80].map((m, i) => row({ product_id: 7 + i, received_at: new Date(Date.parse(at('08:00')) + m * 60_000).toISOString() }));
    expect(buildQueue(spread, { now }).some(i => i.flags.includes('burst'))).toBe(false);
  });
});

describe('rowActions', () => {
  it('offers only the moves that change something, and never touches a student-withdrawn row', () => {
    expect(rowActions(row({ moderation_state: 'pending' }), now)).toEqual(['accept', 'reject']);
    expect(rowActions(row({}), now)).toEqual(['reject']);
    expect(rowActions(row({ kind: 'not_carried' }), now)).toEqual(['reject', 'resolve']);
    expect(rowActions(row({ moderation_state: 'rejected' }), now)).toEqual(['accept']);
    expect(rowActions(row({ moderation_state: 'withdrawn' }), now)).toEqual([]);
    expect(rowActions(row({ kind: 'payment', product_id: null, expires_at: at('09:00') }), now)).toEqual(['reject']);
  });
});
