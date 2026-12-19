// O03: the aggregate CSV is the printed report's numbers, nothing more, and safe to open in a spreadsheet.
import { describe, it, expect } from 'vitest';
import { reportCsv } from './reportCsv.js';
import { parseCsv } from './integrations/csv.js';
import { computeDemandReport } from './demandReport.js';
import { vendingMachines } from '../src/data/vendingMachines.js';

const T = '2026-12-10T15:00:00Z';
let n = 0;
const s = (query, o = {}) => ({ event_type: 'search_performed', session_id: `c${n}`, search_id: `cs${n++}`, query, result_count: 2, timestamp: T, ...o });
const miss = (query) => s(query, { event_type: 'no_results_returned', result_count: 0 });
const events = [
  ...Array.from({ length: 4 }, () => s('Celsius')),
  ...Array.from({ length: 3 }, () => miss('Liquid Death')),
  miss('=HYPERLINK("http://x","y")'), // typed once: folded away, and never a live formula
  miss('my dorm room 4B'), // typed once: free text stays out
  ...['r1', 'r2', 'r3'].map(sid => ({ event_type: 'product_requested', session_id: sid, query: 'Liquid Death', timestamp: T })),
  { event_type: 'search_performed', session_id: 'q1', search_id: 'q1', query: 'Celsius', result_count: 2, timestamp: T, source: 'qr-perkins-1', campaign: 'launch' },
];
const scope = { days: 30, building: 'all', through: '2026-12-18T05:00:00.000Z', complete: true, events: events.length };
const rows = (csv) => parseCsv(csv).rows;
const find = (csv, section, item, measure) => rows(csv).find(r => r.section === section && r.item === item && r.measure === measure)?.value;

describe('reportCsv', () => {
  const report = computeDemandReport(events, vendingMachines);
  const csv = reportCsv(report, scope);

  it('states its scope and completeness first', () => {
    expect(csv.split('\n')[0]).toBe('section,item,measure,value');
    expect(find(csv, 'scope', '', 'period_days')).toBe('30');
    expect(find(csv, 'scope', '', 'building')).toBe('All locations');
    expect(find(csv, 'scope', '', 'data_through')).toBe('2026-12-18T05:00:00.000Z');
    expect(find(csv, 'scope', '', 'complete')).toBe('yes');
    const partial = reportCsv(report, { ...scope, complete: false });
    expect(find(partial, 'scope', '', 'complete')).toBe('no: part of the period failed to load, so every count is low');
  });

  it('carries the printed report\'s numbers from the same report object', () => {
    expect(find(csv, 'headline', '', 'searches')).toBe(String(report.headline.totalSearches));
    expect(find(csv, 'headline', '', 'no_result_searches')).toBe('5');
    expect(find(csv, 'top_searches', 'Celsius', 'searches')).toBe('5');
    expect(find(csv, 'unmet', 'Liquid Death', 'no_result_searches')).toBe('3');
    expect(find(csv, 'requests', 'Liquid Death', 'requests')).toBe('3');
    expect(find(csv, 'by_hour', '10', 'searches')).toBe('10'); // 15:00Z is 10 am in Durham
    expect(find(csv, 'assumptions', '', 'avg_vend_price')).toBe('2');
  });

  it('folds rarely typed unresolved terms into one row', () => {
    expect(csv).not.toContain('dorm');
    expect(csv).not.toContain('HYPERLINK');
    expect(find(csv, 'unmet', 'other terms typed under 3 times', 'no_result_searches')).toBe('2');
    const once = reportCsv(computeDemandReport([...events, { event_type: 'product_requested', session_id: 'r4', query: 'Olipop', timestamp: T }], vendingMachines), scope);
    expect(once).not.toContain('Olipop');
    expect(find(once, 'requests', 'other terms typed under 3 times', 'requests')).toBe('1');
  });

  it('never starts a cell with a formula character, and quotes what needs it', () => {
    const r = { ...report, topSearches: [{ product: '=1+1', count: 3 }, { product: 'Chips, "Hot"', count: 3 }], unmetProducts: [], topRequests: [] };
    const out = reportCsv(r, scope);
    expect(out).toContain("'=1+1");
    expect(find(out, 'top_searches', 'Chips, "Hot"', 'searches')).toBe('3');
  });

  it('leaves out sources and campaigns', () => {
    expect(csv).not.toMatch(/qr-perkins|launch|campaign|source/);
  });
});
