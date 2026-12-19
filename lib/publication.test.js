// O04: the monthly publication is a dated draft of aggregates from the same report layer, safe to store and share.
import { describe, it, expect } from 'vitest';
import { monthWindow, monthlyPublication, publicationScope } from './publication.js';
import { computeDemandReport } from './demandReport.js';
import { reportCsv } from './reportCsv.js';
import { vendingMachines } from '../src/data/vendingMachines.js';

describe('monthWindow', () => {
  it('runs from campus midnight on the 1st to campus midnight on the next 1st, across the clock change', () => {
    expect(monthWindow('2026-11')).toEqual({ from: '2026-11-01T04:00:00.000Z', to: '2026-12-01T05:00:00.000Z', days: 30 });
    expect(monthWindow('2026-12').days).toBe(31);
    expect(monthWindow('nope')).toBeNull();
  });
});

describe('monthlyPublication', () => {
  let n = 0;
  const s = (query, iso, o = {}) => ({ event_type: 'search_performed', session_id: `p${n % 7}`, search_id: `ps${n++}`, query, result_count: 2, timestamp: iso, ...o });
  const req = (query, iso) => ({ event_type: 'product_requested', session_id: `p${n++}`, query, timestamp: iso });
  const nov = (d, h = 15) => `2026-11-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00Z`;
  const events = [
    ...Array.from({ length: 6 }, (_, i) => s('Celsius', nov(3 + i), { source: 'qr-perkins-1', campaign: 'fall-flyer' })),
    ...Array.from({ length: 3 }, (_, i) => s('Monster', nov(10 + i, 22))),
    ...Array.from({ length: 3 }, (_, i) => req('Liquid Death', nov(12 + i))),
    req('my dorm room 4B', nov(20)),
    s('Celsius', '2026-10-20T15:00:00Z'), // the month before: only feeds the comparison
    s('Celsius', '2026-12-01T06:00:00Z'), // after the month ends
  ];
  const opts = { month: '2026-11', generatedAt: '2026-12-02T14:00:00.000Z', complete: true, eventsRead: events.length };
  const pub = monthlyPublication(events, vendingMachines, opts);

  it('is dated and counts only its own month', () => {
    expect(pub).toMatchObject({ version: 1, month: '2026-11', generatedAt: '2026-12-02T14:00:00.000Z', window: monthWindow('2026-11') });
    expect(pub.report.headline.totalSearches).toBe(9);
    expect(pub.report.topSearches[0]).toEqual({ product: 'Celsius', count: 6 });
  });

  it('holds top searches, local requests, sites, peak hours, changes, limitations, suggestions and trials', () => {
    expect(pub.report.topRequests[0]).toMatchObject({ product: 'Liquid Death', count: 3 });
    expect(pub.peakHours[0]).toEqual({ hour: 10, count: 6 }); // 15:00Z is 10 am in Durham
    expect(pub.peakHours.length).toBeLessThanOrEqual(3);
    expect(pub.changes.days).toBe(30);
    expect(pub.changes.prior.qualifying).toBe(1);
    expect(pub.changes.evidence.adequate).toBe(false);
    expect(pub.limitations).toContain('Searches and requests show interest, not purchases.');
    expect(pub.limitations.some(l => l.startsWith('Changes aren\'t compared:'))).toBe(true);
    expect(pub.limitations).toContain('No product search had a starting building, so local gaps can\'t be counted.');
    expect(pub.suggestions.length).toBeLessThanOrEqual(3);
    expect(pub.trials).toEqual({ recorded: [], note: 'No trial decisions are recorded yet.' });
  });

  it('lists the trial decisions recorded in the month, without their reasons or who made them', () => {
    const m = vendingMachines[0];
    const trial = (id, outcome, at) => ({ id, product_added: 'Celsius', machine_id: m.id, outcome, outcome_at: at,
      outcome_reason: 'Rose $4 a day', outcome_by: 'ops@example.test' });
    const withTrials = monthlyPublication(events, vendingMachines, { ...opts, trials: [
      trial(1, 'reverse', '2026-11-20T15:00:00Z'), trial(2, 'expand', '2026-12-01T04:30:00Z'), // 11:30 pm Nov 30 in Durham; the next is midnight Dec 1
      trial(3, 'inconclusive', '2026-12-01T05:00:00Z'), trial(4, null, null),
    ] });
    expect(withTrials.trials.recorded).toEqual([
      { product: 'Celsius', machine: m.name, outcome: 'Reverse', decidedOn: '2026-11-20' },
      { product: 'Celsius', machine: m.name, outcome: 'Expand', decidedOn: '2026-11-30' },
    ]);
    expect(JSON.stringify(withTrials.trials)).not.toMatch(/Rose|ops@/);
  });

  it('keeps one-off free text, sources and campaigns out of what it stores', () => {
    const text = JSON.stringify(pub);
    expect(text).not.toMatch(/dorm|qr-perkins|fall-flyer|campaign|"source"/);
    expect(pub.report.topRequests.at(-1)).toEqual({ product: 'other terms typed under 3 times', count: 1, intentType: 'other' });
  });

  it('says when part of the month failed to load', () => {
    const partial = monthlyPublication(events, vendingMachines, { ...opts, complete: false });
    expect(partial.limitations[0]).toBe('Part of the month failed to load, so every count is low.');
  });

  it('exports the same CSV from the stored snapshot as from the live report', () => {
    const monthEvents = events.filter(e => e.timestamp >= pub.window.from && e.timestamp < pub.window.to);
    const live = reportCsv(computeDemandReport(monthEvents, vendingMachines), publicationScope(pub));
    const stored = reportCsv(JSON.parse(JSON.stringify(pub)).report, publicationScope(pub));
    expect(stored).toBe(live);
    expect(publicationScope(pub)).toEqual({ days: 30, building: 'all', through: '2026-12-01T05:00:00.000Z', complete: true, events: events.length });
  });
});
