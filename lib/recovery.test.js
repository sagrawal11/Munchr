import { describe, it, expect } from 'vitest';
import { searchRecovery, RECOVERY_WINDOW_MS } from './recovery.js';

// H01: what happened after a miss, one case per row of the spec's pattern table.
const T = Date.parse('2026-12-01T15:00:00Z');
const at = (s) => new Date(T + s * 1000).toISOString();
const miss = (o) => ({ event_type: 'no_results_returned', session_id: 's1', search_id: 'm1', query: 'Red Bull', campus: 'both', timestamp: at(0), ...o });
const search = (o) => ({ event_type: 'search_performed', session_id: 's1', result_count: 3, timestamp: at(60), ...o });
const one = (events) => searchRecovery(events).items[0];

describe('searchRecovery (H01)', () => {
  it('uses a five-minute window', () => expect(RECOVERY_WINDOW_MS).toBe(5 * 60 * 1000));

  it('Diet Cok → Diet Coke: a probable correction, inferred, with the corrected search’s outcome', () => {
    const r = one([
      miss({ query: 'Diet Cok' }),
      search({ search_id: 'q2', query: 'Diet Coke', intent_source: 'correction' }),
      { event_type: 'directions_clicked', session_id: 's1', search_id: 'q2', building_id: 'Perkins Library', timestamp: at(90) },
    ]);
    expect(r).toMatchObject({ kind: 'correction', link: 'inferred', followUp: 'Diet Coke', outcome: 'directions', destination: 'Perkins Library' });
    expect(one([miss({ query: 'Diet Cok' }), search({ search_id: 'q2', query: 'diet coke' })]).kind).toBe('correction'); // retyped, not tapped
  });

  it('miss → wider campus filter → directions: geographic, explicit, keeping the original failure and the destination', () => {
    const r = one([
      miss({ campus: 'east', origin_building: 'East Duke Building', local_gap: 'distance' }),
      { event_type: 'building_filter_used', session_id: 's1', search_id: 'm1', campus: 'both', timestamp: at(20) },
      { event_type: 'directions_clicked', session_id: 's1', search_id: 'm1', building_id: 'Wilkinson', timestamp: at(30) },
    ]);
    expect(r).toMatchObject({ kind: 'geographic', link: 'explicit', outcome: 'directions', destination: 'Wilkinson' });
    expect(r.failure).toEqual({ query: 'Red Bull', campus: 'east', origin_building: 'East Duke Building', local_gap: 'distance' });
  });

  it('miss → offered alternative → directions: an explicit alternative', () => {
    const r = one([
      miss(),
      { event_type: 'alternative_selected', session_id: 's1', search_id: 'm1', building_id: 'Teer', timestamp: at(15) },
      { event_type: 'directions_clicked', session_id: 's1', search_id: 'm1', building_id: 'Teer', timestamp: at(16) },
    ]);
    expect(r).toMatchObject({ kind: 'alternative', link: 'explicit', outcome: 'directions', destination: 'Teer' });
  });

  it('Red Bull → an independent Celsius search: a possible substitution, inferred and kept apart', () => {
    const r = one([miss(), search({ search_id: 'q2', query: 'Celsius', timestamp: at(180) })]);
    expect(r).toMatchObject({ kind: 'substitution', link: 'inferred', followUp: 'Celsius', outcome: 'none' });
  });

  it('miss → request → leave: one explicit request, one session, never two people', () => {
    const out = searchRecovery([
      miss(),
      { event_type: 'product_requested', session_id: 's1', search_id: 'm1', query: 'Red Bull', timestamp: at(40) },
    ]);
    expect(out.items[0]).toMatchObject({ kind: 'request', link: 'explicit', outcome: 'request' });
    expect(out).toMatchObject({ misses: 1, sessions: 1 });
  });

  it('no later event: no observed recovery', () => {
    expect(one([miss()])).toMatchObject({ kind: 'none', link: null, outcome: 'none' });
  });

  it('ignores follow-ups after the window, in another session, or a plain retry of the same term', () => {
    expect(one([miss(), search({ search_id: 'q2', query: 'Celsius', timestamp: at(301) })]).kind).toBe('none');
    expect(one([miss(), search({ search_id: 'q2', query: 'Celsius', session_id: 's2' })]).kind).toBe('none');
    const retry = one([
      miss(),
      miss({ search_id: 'm2', query: 'red  bull', timestamp: at(30) }),
      search({ search_id: 'q3', query: 'Monster', timestamp: at(90) }),
    ]);
    expect(retry).toMatchObject({ kind: 'substitution', followUp: 'Monster' });
  });

  it('prefers an explicit follow-up over a time-based one', () => {
    const r = one([
      miss(),
      search({ search_id: 'q2', query: 'Celsius', timestamp: at(10) }),
      { event_type: 'product_requested', session_id: 's1', search_id: 'm1', query: 'Red Bull', timestamp: at(40) },
    ]);
    expect(r).toMatchObject({ kind: 'request', link: 'explicit' });
  });

  it('counts a request without the search id inside the window as inferred', () => {
    const r = one([miss(), { event_type: 'product_requested', session_id: 's1', query: 'Red Bull', timestamp: at(100) }]);
    expect(r).toMatchObject({ kind: 'request', link: 'inferred' });
  });

  it('summarises by kind and by how each was linked, counting a retried miss event once', () => {
    const out = searchRecovery([
      miss(), miss(), // the same search sent twice
      miss({ session_id: 's2', search_id: 'm9', timestamp: at(0) }),
      search({ session_id: 's2', search_id: 'q9', query: 'Celsius', timestamp: at(30) }),
    ]);
    expect(out).toMatchObject({ misses: 2, sessions: 2, explicit: 0, inferred: 1 });
    expect(out.byKind).toEqual({ correction: 0, geographic: 0, alternative: 0, substitution: 1, request: 0, none: 1 });
  });
});
