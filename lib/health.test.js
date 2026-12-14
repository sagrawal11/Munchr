// Q03 health signals: lost and duplicate events, feed age and lag, held stock, conflicts, unresolved searches.
import { describe, it, expect } from 'vitest';
import { computeHealth } from './health.js';

const machines = [{ id: 1, name: 'BC', building: 'Bryan Center', campus: 'west', products: ['Celsius', 'Diet Coke'], location: [36.0, -78.94] }];
const at = (hms) => `2026-12-14T${hms}Z`;
let n = 0;
const ev = (event_type, session_id, search_id, ts, extra) => ({ event_id: `e${++n}`, event_type, session_id, search_id, schema_version: 2, timestamp: at(ts), ...extra });
const events = [
  ev('search_performed', 'A', 's0', '00:00:00', { query: 'Celsius', campus: 'west', result_count: 1 }),
  ev('directions_clicked', 'A', 'sx', '00:10:00', { machine_id: '1' }), // first hour: its search may predate the data
  ev('search_performed', 'B', 's1', '02:00:00', { query: 'Celsius', campus: 'west', result_count: 1 }),
  ev('search_performed', 'B', 's1', '02:00:00.800', { query: 'Celsius', campus: 'west', result_count: 1 }), // double-fired
  ev('search_performed', 'B', 's1', '02:00:30', { query: 'Celsius', campus: 'east', result_count: 1 }), // refined, not a duplicate
  ev('directions_clicked', 'B', 's1', '02:01:00', { machine_id: '1' }),
  ev('machine_clicked', 'B', 's1', '02:05:00', { machine_id: '1' }),
  ev('directions_clicked', 'C', 's9', '03:00:00', { machine_id: '1' }), // its search never arrived
  ev('no_results_returned', 'C', 's2', '03:10:00', { query: 'zzqx', intent_type: 'unknown', result_count: 0 }),
];
const ob = (o) => ({ machine_id: 1, moderation_state: 'accepted', superseded_by: null, expires_at: null, remaining_count: null, ...o });
const observations = [
  ob({ product_id: 10, kind: 'sighting', source: 'student', observed_at: at('14:00:00'), received_at: at('14:00:00'), expires_at: at('20:00:00') }),
  ob({ product_id: 10, kind: 'sold_out', source: 'student', observed_at: at('14:30:00'), received_at: at('14:30:00'), expires_at: at('20:00:00') }),
  ob({ product_id: 11, kind: 'count', source: 'import', remaining_count: 5, observed_at: '2026-12-12T15:00:00Z', received_at: '2026-12-13T15:00:00Z' }),
  ob({ product_id: 12, kind: 'count', source: 'import', remaining_count: 99, moderation_state: 'pending', observed_at: '2026-12-13T15:30:00Z', received_at: '2026-12-13T16:00:00Z' }),
  ob({ product_id: 10, kind: 'sighting', source: 'backfill', observed_at: null, received_at: '2026-06-01T00:00:00Z' }),
];
const h = computeHealth({ events, observations, machines, now: Date.parse(at('15:00:00')) });

describe('computeHealth', () => {
  it('counts actions whose search never arrived, skipping the first hour of data', () => {
    expect(h.lostEvents).toMatchObject({ linked: 3, orphans: 1, status: 'act' });
    expect(h.lostEvents.rate).toBeCloseTo(1 / 3);
  });

  it('counts events fired twice within two seconds, not refinements', () => {
    expect(h.duplicates).toMatchObject({ events: 9, duplicates: 1, status: 'act' });
  });

  it('reports each feed: rows, age, median lag, held for review', () => {
    const feed = Object.fromEntries(h.feeds.map(f => [f.source, f]));
    expect(feed.import).toMatchObject({ rows: 2, held: 1, heldShare: 0.5, newestHours: 23, lagHours: 12.25, status: 'act' });
    expect(feed.student).toMatchObject({ rows: 2, held: 0, status: 'ok' });
    expect(feed.operator).toMatchObject({ rows: 0, status: 'insufficient' });
    expect(feed.field_audit).toMatchObject({ rows: 0, status: 'insufficient' });
  });

  it('counts items whose current reports disagree, ignoring backfill and held rows', () => {
    expect(h.conflicts).toMatchObject({ items: 2, conflicts: 1, rate: 0.5, status: 'act' });
  });

  it('counts searches that matched nothing in the catalog', () => {
    expect(h.unresolved).toMatchObject({ searches: 3, unresolved: 1, status: 'act' });
  });

  it('says insufficient rather than ok with no data', () => {
    const empty = computeHealth({ events: [], observations: [], machines, now: Date.parse(at('15:00:00')) });
    expect([empty.lostEvents.status, empty.duplicates.status, empty.conflicts.status, empty.unresolved.status]).toEqual(['insufficient', 'insufficient', 'insufficient', 'insufficient']);
  });
});
