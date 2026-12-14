// Shadow-compare (Q02): the same data through the legacy and current readers, before switching readers.
import { describe, it, expect } from 'vitest';
import { compareReports, compareLabels } from './shadow.js';

const T = '2026-12-14T15:00:00Z';
const machines = [{ id: 1, name: 'BC', building: 'Bryan Center', campus: 'west', products: ['Celsius', 'Diet Coke'], location: { lat: 36.0, lng: -78.94 } }];
const ev = (event_type, session_id, search_id, extra) => ({ event_type, session_id, search_id, schema_version: 2, timestamp: T, event_id: `${event_type}-${search_id}-${Math.random()}`, ...extra });

describe('compareReports', () => {
  const events = [
    ev('search_performed', 'A', 's1', { query: 'Celsius', result_count: 1 }),
    ev('search_performed', 'A', 's1', { query: 'Celsius', result_count: 1, campus: 'east' }), // same search, refined
    ev('directions_clicked', 'A', 's1', { machine_id: '1' }),
    ev('availability_reported', 'A', 's1', { machine_id: '1', query: 'found' }),
    ev('search_performed', 'A', 's2', { query: 'Diet Coke', result_count: 1 }),
    ev('no_results_returned', 'B', 's3', { query: 'Zebra Cakes', result_count: 0 }),
  ];
  it('counts each refinement as a search and loses linked finds on the legacy reader', () => {
    const rows = Object.fromEntries(compareReports(events, machines).map(r => [r.metric, [r.current, r.legacy]]));
    expect(rows['Searches']).toEqual([3, 4]);
    expect(rows['Sessions']).toEqual([2, 2]);
    expect(rows['No-result rate']).toEqual([1 / 3, 1 / 4]);
    expect(rows['Engagement rate']).toEqual([1 / 3, 1 / 4]);
    expect(rows['Confirmed finds']).toEqual([1, 0]);
  });
});

describe('compareLabels', () => {
  const now = Date.parse(T);
  const on = [{ ...machines[0], evidence: { 'diet-coke': [{ kind: 'sold_out', source: 'student', observed_at: '2026-12-14T14:50:00Z', expires_at: null, remaining_count: null }] } }];
  const off = [{ ...machines[0], evidence: {} }];
  it('counts how each assortment item would change when evidence labels switch on', () => {
    expect(compareLabels(off, on, now)).toEqual({ 'previously_seen → previously_seen': 1, 'previously_seen → sold_out': 1 });
  });
});
