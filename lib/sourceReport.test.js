import { describe, it, expect } from 'vitest';
import { computeSourceReport, sourceMix } from './sourceReport.js';
import { scopeToBuilding } from './demandReport.js';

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

describe('A04 how much of a building\'s demand came from each source', () => {
  const T2 = '2026-12-10T15:00:00-05:00';
  const tab = (sid, src, acts) => [
    { event_type: 'app_opened', session_id: sid, query: src, timestamp: T2 },
    ...acts.map(([event_type, extra]) => ({ event_type, session_id: sid, timestamp: T2, schema_version: 2, ...extra })),
  ];
  const search = { origin_building: 'Wilkinson' };
  const request = { desired_building: 'Wilkinson', building_id: 'Wilkinson', query: 'Takis' };
  const events = [
    // Six tabs from the sticker on the Wilkinson machine: all request, two also search.
    ...[1, 2, 3, 4, 5, 6].flatMap(i => tab(`m${i}`, 'machine_4', [['product_requested', request], ...(i <= 2 ? [['no_results_returned', { ...search, search_id: `ms${i}` }]] : [])])),
    // Five direct tabs search at Wilkinson; none request.
    ...[1, 2, 3, 4, 5].flatMap(i => tab(`d${i}`, 'direct', [['search_performed', { ...search, search_id: `ds${i}`, result_count: 2 }]])),
    // Two tabs from a chat link: too few to show on their own.
    ...[1, 2].flatMap(i => tab(`c${i}`, 'quad_chat', [['search_performed', { ...search, search_id: `cs${i}`, result_count: 1 }]])),
    // A sticker tab that never says where it is: the link alone doesn't place it at Wilkinson.
    ...tab('m9', 'machine_4', [['search_performed', { search_id: 'm9s', result_count: 3, building_id: 'Wilkinson' }]]),
  ];

  it('splits local searches and requests by source and folds groups under five tabs together', () => {
    const mix = sourceMix(events, scopeToBuilding(events, 'Wilkinson').events);
    expect(mix.searches).toEqual([
      { source: 'direct', tabs: 5, count: 5, share: 5 / 9 },
      { source: 'Smaller sources', tabs: 4, count: 4, share: 4 / 9 },
    ]);
    expect(mix.requests).toEqual([{ source: 'machine_4', tabs: 6, count: 6, share: 1 }]);
  });

  it('never places a tab at a building because of the link it opened', () => {
    const mix = sourceMix(events, scopeToBuilding(events, 'Wilkinson').events);
    expect(mix.searches.reduce((n, g) => n + g.count, 0)).toBe(9); // m9's search isn't Wilkinson's
  });
});
