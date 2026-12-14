import { describe, it, expect } from 'vitest';
import { computeSourceReport } from './sourceReport.js';

const T = '2026-12-10T15:00:00-05:00';
const ev = (event_type, session_id, extra = {}) => ({ event_type, session_id, timestamp: T, ...extra });

describe('A02 what each source produced', () => {
  const events = [
    // perkins_board_a: three tabs; one searches, takes directions and reports a find; one only searches.
    ev('app_opened', 'p1', { query: 'perkins_board_a' }),
    ev('search_performed', 'p1', { search_id: 's1' }),
    ev('directions_clicked', 'p1', { search_id: 's1' }),
    ev('availability_reported', 'p1', { query: 'found' }),
    ev('availability_reported', 'p1', { query: 'found' }),
    ev('app_opened', 'p2', { query: 'perkins_board_a' }),
    ev('no_results_returned', 'p2', { search_id: 's2' }),
    ev('product_requested', 'p2', { query: 'Takis' }),
    ev('app_opened', 'p3', { query: 'perkins_board_a' }),
    // quad_chat: one tab that reports a sold-out (a prompted response, not a find).
    ev('app_opened', 'q1', { query: 'quad_chat' }),
    ev('availability_reported', 'q1', { query: 'sold_out' }),
    // Direct visit, and a tab with no recorded landing (before E01): never credited to a source.
    ev('app_opened', 'd1', { query: 'direct' }),
    ev('search_performed', 'x1', { search_id: 's3' }),
    ev('availability_reported', 'x1', { query: 'found' }),
  ];
  const manifest = [
    { id: 'perkins_board_a', src: 'perkins_board_a', copies: 2, posted: '2026-12-05', removed: null },
    { id: 'quad_chat', src: 'quad_chat', copies: null, posted: '2026-12-01', removed: null },
  ];
  const r = computeSourceReport(events, manifest, { since: '2026-11-14', today: '2026-12-14' });
  const row = (s) => r.sources.find(x => x.source === s);

  it('counts sessions per landing source and what those sessions did', () => {
    expect(row('perkins_board_a')).toMatchObject({
      landing: 3, searching: 2, directions: 1, requests: 1, responses: 2, finds: 2, sessionsWithFind: 1,
    });
    expect(row('quad_chat')).toMatchObject({ landing: 1, responses: 1, finds: 0 });
    expect(row('direct')).toMatchObject({ landing: 1, searching: 0 });
  });

  it('compares the share of landing sessions with a find and finds per poster-day', () => {
    expect(row('perkins_board_a').findRate).toBeCloseTo(1 / 3);
    // Two copies up 2026-12-05 to 2026-12-14 inclusive = 10 days each = 20 poster-days.
    expect(row('perkins_board_a')).toMatchObject({ copies: 2, daysDisplayed: 10, posterDays: 20, findsPerPosterDay: 0.1 });
    // Copies not recorded: no poster-days to divide by.
    expect(row('quad_chat')).toMatchObject({ copies: null, posterDays: null, findsPerPosterDay: null });
    expect(row('direct').findRate).toBe(0);
  });

  it('keeps activity from tabs with no recorded landing apart instead of guessing a source', () => {
    expect(r.unattributed).toEqual({ sessions: 1, finds: 1 });
    expect(r.sources.map(x => x.source)).not.toContain(undefined);
  });

  it('only counts poster days inside the report window', () => {
    const late = computeSourceReport([], [{ id: 'a', src: 'a', copies: 1, posted: '2026-10-01', removed: '2026-11-20' }], { since: '2026-11-14', today: '2026-12-14' });
    expect(late.sources.find(x => x.source === 'a')).toMatchObject({ daysDisplayed: 7, posterDays: 7, landing: 0, findRate: null });
  });
});
