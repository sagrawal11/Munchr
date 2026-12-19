import { describe, it, expect, vi } from 'vitest';
import { computeDemandReport, REPORT_DEFAULTS, fetchReportEvents, ANALYTICS_START, startNote, scopeToBuilding, placementDemand, emergingDemand } from './demandReport.js';
import { reportCsv } from './reportCsv.js';
import { parseCsv } from './integrations/csv.js';
import { vendingMachines } from '../src/data/vendingMachines.js';
import { sampleReport } from './demo/sampleDemandData.js';

// Minimal catalog: Celsius stocked in 1 machine, Coke in 1, nothing else.
const machines = [
  { id: 1, building: 'Bryan Center', products: ['Celsius', 'Doritos Nacho Cheese', 'Water'] },
  { id: 2, building: 'Perkins Library', products: ['Coca Cola', 'Lays Classic'] },
];

const T = '2026-06-14T14:30:00-04:00'; // 2:30 pm on campus (EDT)

function ev(overrides) {
  return { session_id: 's1', timestamp: T, ...overrides };
}

describe('computeDemandReport', () => {
  const events = [
    // found searches
    ev({ event_type: 'search_performed', query: 'celsius', result_count: 1, session_id: 'a' }),
    ev({ event_type: 'search_performed', query: 'celsius', result_count: 1, session_id: 'b' }),
    ev({ event_type: 'search_performed', query: 'doritos', result_count: 1, session_id: 'a' }),
    // unmet (zero-result) searches — fired as no_results_returned
    ev({ event_type: 'no_results_returned', query: 'red bull', session_id: 'c' }),
    ev({ event_type: 'no_results_returned', query: 'red bull', session_id: 'd' }),
    ev({ event_type: 'no_results_returned', query: 'red bull', session_id: 'e' }),
    ev({ event_type: 'no_results_returned', query: 'monster', session_id: 'a' }),
    // engagement
    ev({ event_type: 'machine_clicked', building_id: 'Bryan Center', session_id: 'a' }),
    ev({ event_type: 'machine_clicked', building_id: 'Bryan Center', session_id: 'b' }),
    ev({ event_type: 'directions_clicked', building_id: 'Bryan Center', session_id: 'a' }),
  ];

  const report = computeDemandReport(events, machines);

  it('counts total demand as found + unmet searches (disjoint streams)', () => {
    // 3 search_performed + 4 no_results_returned = 7
    expect(report.headline.totalSearches).toBe(7);
    expect(report.headline.totalUnmetSearches).toBe(4);
  });

  it('computes no-result rate against the full denominator', () => {
    expect(report.headline.noResultRate).toBeCloseTo(4 / 7, 5);
  });

  it('estimates lost revenue transparently from defaults', () => {
    const expected = Math.round(4 * REPORT_DEFAULTS.avgVendPrice * REPORT_DEFAULTS.conversionRate);
    expect(report.headline.estimatedLostRevenue).toBe(expected);
  });

  it('ranks unmet products and flags catalog coverage', () => {
    const top = report.unmetProducts[0];
    expect(top.product).toBe('red bull');
    expect(top.count).toBe(3);
    expect(top.machinesStocking).toBe(0); // not in catalog
  });

  it('recommends adding the most-searched unstocked product', () => {
    const rec = report.recommendations[0];
    expect(rec.type).toBe('add_product');
    expect(rec.text).toContain('red bull');
  });

  it('aggregates building demand from machine clicks', () => {
    expect(report.topBuildings[0]).toEqual({ building: 'Bryan Center', count: 2 });
  });

  it('buckets demand by campus hour across both search streams', () => {
    // 3 found + 4 unmet searches all at 14:30 Duke time
    expect(report.byHour[14].count).toBe(7);
  });

  it('returns zeros and no crash on empty input', () => {
    const empty = computeDemandReport([], machines);
    expect(empty.headline.totalSearches).toBe(0);
    expect(empty.headline.noResultRate).toBeNull(); // §11: an empty denominator is "Insufficient data", not 0%
    expect(empty.headline.estimatedLostRevenue).toBe(0);
    expect(empty.recommendations).toEqual([]);
  });
});

// §11 definitions (E04, B08, B09, B11). v2 events link a search's follow-up actions by search_id.
const v2 = (o) => ({ schema_version: 2, timestamp: T, ...o });
const real = [
  { id: 1, building: 'Bryan Center', products: ['Celsius', 'KitKat'] },
  { id: 2, building: 'Perkins Library', products: ['Coca Cola'] },
];

describe('§11 validation fixture', () => {
  // Four product searches, two misses; one success opens five machines, the other goes straight to
  // directions; one miss prompts a request.
  const events = [
    v2({ event_type: 'search_performed', search_id: 'q1', session_id: 'a', query: 'Celsius', result_count: 1 }),
    ...[1, 2, 3, 4, 5].map(() => v2({ event_type: 'machine_clicked', search_id: 'q1', session_id: 'a', machine_id: '1' })),
    v2({ event_type: 'search_performed', search_id: 'q2', session_id: 'b', query: 'KitKat', result_count: 1 }),
    v2({ event_type: 'directions_clicked', search_id: 'q2', session_id: 'b', machine_id: '1' }),
    v2({ event_type: 'no_results_returned', search_id: 'q3', session_id: 'c', query: 'Red Bull', result_count: 0 }),
    v2({ event_type: 'product_requested', search_id: 'q3', session_id: 'c', query: 'Red Bull', building_id: 'Perkins Library' }),
    v2({ event_type: 'no_results_returned', search_id: 'q4', session_id: 'd', query: 'Monster', result_count: 0 }),
  ];
  const h = computeDemandReport(events, real).headline;

  it('gives 50% no results, 50% engagement, 25% directions, one request, four searches', () => {
    expect(h.totalSearches).toBe(4);
    expect(h.noResultRate).toBe(0.5);
    expect(h.engagement).toMatchObject({ engaged: 2, rate: 0.5, viewRate: 0.25, directionsRate: 0.25, mapOnly: 0 });
    expect(h.totalRequests).toBe(1);
    expect(h.combinedReach).toBe(2); // the Red Bull miss and its request are one; Monster is the other
  });

  it('counts a repeated event for the same search once', () => {
    const again = computeDemandReport([...events, events[0], events[6]], real).headline;
    expect(again.totalSearches).toBe(4);
  });
});

describe('B08 engagement can never exceed 100%', () => {
  it('one search + five views + two directions = one engaged search (legacy events without links)', () => {
    const ev = [{ event_type: 'search_performed', query: 'Celsius', session_id: 's', result_count: 3, timestamp: T }];
    for (let i = 0; i < 5; i++) ev.push({ event_type: 'machine_clicked', machine_id: String(i), session_id: 's' });
    ev.push({ event_type: 'directions_clicked', machine_id: '1', session_id: 's' }, { event_type: 'directions_clicked', machine_id: '2', session_id: 's' });
    const h = computeDemandReport(ev, real).headline;
    expect(h.engagement.engaged).toBe(1);
    expect(h.engagement.rate).toBe(1);
  });

  it('keeps map-only actions separate from search engagement', () => {
    const ev = [
      v2({ event_type: 'search_performed', search_id: 'q1', session_id: 'a', query: 'Celsius', result_count: 1 }),
      v2({ event_type: 'machine_clicked', session_id: 'a', machine_id: '1' }), // tapped a marker, no search
      v2({ event_type: 'directions_clicked', session_id: 'z', machine_id: '2' }),
    ];
    expect(computeDemandReport(ev, real).headline.engagement).toMatchObject({ engaged: 0, rate: 0, mapOnly: 2 });
  });
});

describe('B09 one product however it is spelled; requests are not searches', () => {
  it('KitKat, Kit Kat and kitkat are one product in the report', () => {
    const ev = ['KitKat', 'Kit Kat', 'kitkat'].map(q => ({ event_type: 'search_performed', query: q, session_id: q, result_count: 5, timestamp: T }));
    expect(computeDemandReport(ev, real).topSearches).toEqual([{ product: 'KitKat', count: 3 }]);
  });

  it('groups unknown terms by case and spacing, keeping the first spelling as the label', () => {
    const ev = ['Takis Fuego', 'takis  fuego'].map(q => ({ event_type: 'no_results_returned', query: q, session_id: q, timestamp: T }));
    expect(computeDemandReport(ev, real).unmetProducts[0]).toMatchObject({ product: 'Takis Fuego', count: 2 });
  });

  it('keeps requests out of the searches-by-hour histogram and out of item search totals', () => {
    const ev = [{ event_type: 'product_requested', query: 'Takis', session_id: 's', timestamp: '2026-09-01T15:00:00Z' }];
    const r = computeDemandReport(ev, real);
    expect(r.byHour.reduce((a, b) => a + b.count, 0)).toBe(0);
    expect(r.itemBreakdowns[0]).toMatchObject({ product: 'Takis', total: 0, requested: 1 });
  });

  it('counts explicit demand once per session, product and place, and keeps the raw count', () => {
    const req = (session, q, b) => ({ event_type: 'product_requested', query: q, session_id: session, building_id: b, timestamp: T });
    const h = computeDemandReport([req('s', 'Takis', 'Perkins Library'), req('s', 'takis', 'Perkins Library'), req('s', 'Takis', 'Bryan Center')], real).headline;
    expect(h.totalRequests).toBe(3);
    expect(h.explicitDemand).toBe(2);
  });
});

describe('B11 hours are campus time (America/New_York)', () => {
  it('bins in Duke time on a UTC machine, across the DST switch', () => {
    const prev = process.env.TZ;
    process.env.TZ = 'UTC';
    try {
      // 2026-03-08 07:30Z = 03:30 EDT (clocks sprang forward at 02:00 local that morning).
      const ev = [{ event_type: 'search_performed', query: 'Celsius', session_id: 's', result_count: 1, timestamp: '2026-03-08T07:30:00Z' }];
      expect(computeDemandReport(ev, real).byHour[3].count).toBe(1);
      // and in standard time: 2026-12-14 14:00Z = 09:00 EST
      const winter = [{ event_type: 'search_performed', query: 'Celsius', session_id: 's', result_count: 1, timestamp: '2026-12-14T14:00:00Z' }];
      expect(computeDemandReport(winter, real).byHour[9].count).toBe(1);
    } finally { process.env.TZ = prev; }
  });
});

describe('B10 the /demo sample uses the real report model', () => {
  it('has the same price and conversion, and was generated with the current definitions', () => {
    expect(sampleReport.config.avgVendPrice).toBe(REPORT_DEFAULTS.avgVendPrice);
    expect(sampleReport.config.conversionRate).toBe(REPORT_DEFAULTS.conversionRate);
    expect(sampleReport.headline.engagement.rate).toBeLessThanOrEqual(1); // regenerate the demo after changing §11 code
    expect(sampleReport.byHour.reduce((a, b) => a + b.count, 0)).toBe(sampleReport.headline.totalSearches);
  });
});

describe('B11 fetching more events than one response allows', () => {
  // A stand-in for PostgREST: honours order, range and filters, and never returns more than maxRows.
  function client(rows, { maxRows = 1000, hasIsTest = true, failFrom = Infinity } = {}) {
    const calls = [];
    return {
      calls,
      from: () => {
        const q = { filters: [], orders: [] };
        const b = {
          select: () => b,
          gte: (c, v) => (q.filters.push(r => r[c] >= v), b),
          lt: (c, v) => (q.filters.push(r => r[c] < v), b),
          eq: (c, v) => (q.filters.push(r => r[c] === v), q.eqCol = c, b),
          order: (c) => (q.orders.push(c), b),
          range: (from, to) => (q.from = from, q.to = to, b),
          then: (ok, fail) => {
            calls.push({ ...q });
            if (q.eqCol === 'is_test' && !hasIsTest) return Promise.resolve({ data: null, error: { code: '42703' } }).then(ok, fail);
            if (q.from >= failFrom) return Promise.resolve({ data: null, error: { code: '57014' } }).then(ok, fail);
            const sorted = rows.filter(r => q.filters.every(f => f(r)))
              .sort((a, b) => q.orders.reduce((d, c) => d || (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0), 0));
            return Promise.resolve({ data: sorted.slice(q.from, Math.min(q.to + 1, q.from + maxRows)), error: null }).then(ok, fail);
          },
        };
        return b;
      },
    };
  }
  // 2,500 events sharing a handful of timestamps, so only the id tiebreak keeps pages stable.
  const rows = Array.from({ length: 2500 }, (_, i) => ({
    id: `e${String(i).padStart(5, '0')}`, timestamp: `2026-12-0${1 + (i % 5)}T12:00:00Z`, is_test: i % 10 === 0, event_type: 'search_performed',
  }));

  it('says when a period reaches back before the public start', () => {
    const start = Date.parse(ANALYTICS_START), day = 86400000;
    expect(startNote(7, start - day)).toMatch(/starts January 6/);
    expect(startNote(7, start + 3 * day)).toMatch(/started January 6/);
    expect(startNote(7, start + 7 * day)).toBeNull();
  });

  it('reads nothing before the public start, January 6 2027 in Duke time, unless told to', async () => {
    const around = [
      { id: 'a', timestamp: '2027-01-06T04:59:59.000Z', is_test: false },
      { id: 'b', timestamp: '2027-01-06T05:00:00.000Z', is_test: false },
      { id: 'c', timestamp: '2027-01-07T12:00:00.000Z', is_test: false },
    ];
    expect(ANALYTICS_START).toBe('2027-01-06T05:00:00.000Z');
    expect((await fetchReportEvents(client(around), { since: '2026-12-01T00:00:00Z' })).data.map(e => e.id)).toEqual(['b', 'c']);
    expect((await fetchReportEvents(client(around), { since: '2027-01-07T00:00:00Z' })).data.map(e => e.id)).toEqual(['c']);
    expect((await fetchReportEvents(client(around), { since: '2026-12-01T00:00:00Z', start: null })).data).toHaveLength(3);
  });

  it('reads every real event across pages, once each, without test traffic', async () => {
    const c = client(rows);
    const { data, error } = await fetchReportEvents(c, { start: null, since: '2026-11-01T00:00:00Z' });
    expect(error).toBeNull();
    expect(data).toHaveLength(2250);
    expect(new Set(data.map(r => r.id)).size).toBe(2250);
    expect(c.calls[0].orders).toEqual(['timestamp', 'id']);
  });

  it('reads until a page comes back empty, so a lower server row limit cannot cut the report short', async () => {
    const all = rows.map(r => ({ ...r, is_test: false }));
    expect((await fetchReportEvents(client(all, { maxRows: 400 }), { start: null, since: '2026-11-01T00:00:00Z' })).data).toHaveLength(2500);
    const exact = client(all.slice(0, 2000));
    expect((await fetchReportEvents(exact, { start: null, since: '2026-11-01T00:00:00Z' })).data).toHaveLength(2000);
    expect(exact.calls).toHaveLength(3); // 1000, 1000, then an empty page
  });

  it('keeps the pages it read when a later one fails, and says the data is incomplete (O01, O03)', async () => {
    const all = rows.map(r => ({ ...r, is_test: false }));
    const r = await fetchReportEvents(client(all, { failFrom: 1000 }), { start: null, since: '2026-11-01T00:00:00Z' });
    expect(r).toMatchObject({ incomplete: true, error: { code: '57014' } });
    expect(r.data).toHaveLength(1000);
    const first = await fetchReportEvents(client(all, { failFrom: 0 }), { start: null, since: '2026-11-01T00:00:00Z' });
    expect(first).toMatchObject({ data: null, incomplete: false });
    expect((await fetchReportEvents(client(all), { start: null, since: '2026-11-01T00:00:00Z' })).incomplete).toBe(false);
  });

  it('carries every page into the report and its CSV, past the 1,000-row API limit (O03)', async () => {
    const big = Array.from({ length: 2500 }, (_, i) => ({
      id: `b${String(i).padStart(5, '0')}`, timestamp: `2026-12-0${1 + (i % 5)}T15:00:00Z`, is_test: false,
      event_type: 'search_performed', search_id: `bs${i}`, session_id: `bt${i % 400}`, query: i % 2 ? 'Celsius' : 'Monster', result_count: 3,
    }));
    const { data, incomplete } = await fetchReportEvents(client(big), { start: null, since: '2026-11-01T00:00:00Z' });
    const report = computeDemandReport(data, vendingMachines);
    const rows = parseCsv(reportCsv(report, { days: 30, building: 'all', through: '2026-12-06T00:00:00.000Z', complete: !incomplete, events: data.length })).rows;
    const get = (section, item, measure) => rows.find(r => r.section === section && r.item === item && r.measure === measure)?.value;
    expect(get('scope', '', 'events_read')).toBe('2500');
    expect(get('scope', '', 'complete')).toBe('yes');
    expect(get('headline', '', 'searches')).toBe('2500');
    expect([get('top_searches', 'Celsius', 'searches'), get('top_searches', 'Monster', 'searches')]).toEqual(['1250', '1250']);
    expect(get('by_hour', '10', 'searches')).toBe('2500');
  });

  it('stops at until when given one, so an old month doesn\'t read everything since', async () => {
    const { data } = await fetchReportEvents(client(rows), { start: null, since: '2026-11-01T00:00:00Z', until: '2026-12-03T00:00:00Z' });
    expect(data).toHaveLength(750); // Dec 1 (500, half of them test traffic) and Dec 2 (500)
    expect(data.every(r => r.timestamp < '2026-12-03')).toBe(true);
  });

  it('still reads a database that predates the test flag', async () => {
    const c = client(rows.slice(0, 1500), { hasIsTest: false });
    expect((await fetchReportEvents(c, { start: null, since: '2026-11-01T00:00:00Z' })).data).toHaveLength(1500);
  });
});

describe('B07 a report for one building counts where people were, not where the first result was', () => {
  const v2 = { schema_version: 2, timestamp: T };
  const events = [
    // A miss by someone who said they were at Wilkinson: no result, so no first-result building.
    { ...v2, event_type: 'no_results_returned', session_id: 'a', search_id: 's1', query: 'Takis Fuego', origin_building: 'Wilkinson Building' },
    // Someone at Wilkinson whose first result, view and directions were all in French.
    { ...v2, event_type: 'search_performed', session_id: 'b', search_id: 's2', query: 'Celsius', result_count: 3, building_id: 'French Family Science Center', origin_building: 'Wilkinson Building' },
    { ...v2, event_type: 'machine_clicked', session_id: 'b', search_id: 's2', building_id: 'French Family Science Center' },
    { ...v2, event_type: 'directions_clicked', session_id: 'b', search_id: 's2', building_id: 'French Family Science Center' },
    // The miss's tab later taps directions straight from a result list: still one search, led to Bryan.
    { ...v2, event_type: 'search_performed', session_id: 'a', search_id: 's4', query: 'Celsius', result_count: 1, building_id: 'Bryan Center', origin_building: 'Wilkinson Building' },
    { ...v2, event_type: 'directions_clicked', session_id: 'a', search_id: 's4', building_id: 'Bryan Center' },
    // First result in Wilkinson, but the searcher's place is unknown: not Wilkinson demand.
    { ...v2, event_type: 'search_performed', session_id: 'c', search_id: 's3', query: 'Celsius', result_count: 2, building_id: 'Wilkinson Building' },
    { event_type: 'search_performed', session_id: 'd', query: 'KitKat', result_count: 4, building_id: 'Wilkinson Building', timestamp: T },
    // A request for Wilkinson stays there.
    { ...v2, event_type: 'product_requested', session_id: 'e', query: 'Takis Fuego', building_id: 'Wilkinson Building', desired_building: 'Wilkinson Building' },
  ];

  it('keeps the Wilkinson miss and counts the French destination apart from it', () => {
    const scoped = scopeToBuilding(events, 'Wilkinson Building');
    const r = computeDemandReport(scoped.events, machines);
    expect(r.headline.totalSearches).toBe(3);
    expect(r.headline.totalUnmetSearches).toBe(1);
    expect(r.unmetProducts.map(i => i.product)).toEqual(['Takis Fuego']);
    expect(r.headline.totalRequests).toBe(1);
    expect(r.headline.engagement.engaged).toBe(2);
    expect(r.destinations).toHaveLength(2); // ties, in no particular order
    expect(r.destinations).toEqual(expect.arrayContaining([
      { building: 'Bryan Center', count: 1 }, // directions only, no detail view
      { building: 'French Family Science Center', count: 1 }, // a view and directions: one search
    ]));
  });

  it('does not count a trip to French as French demand', () => {
    const r = computeDemandReport(scopeToBuilding(events, 'French Family Science Center').events, machines);
    expect(r.headline.totalSearches).toBe(0);
    expect(r.headline.noResultRate).toBeNull();
  });

  it('leaves older and unplaced searches unknown instead of using their first result', () => {
    expect(scopeToBuilding(events, 'Wilkinson Building').unplaced).toBe(2);
    const celsius = computeDemandReport(events, machines).itemBreakdowns.find(i => i.product === 'Celsius');
    expect(celsius.topBuildings).toEqual([{ building: 'Wilkinson Building', count: 2 }]);
  });
});


describe('E04 search volume by kind, with legacy searches as their own series', () => {
  const v2 = (event_type, search_id, extra) => ({ event_type, session_id: 's', search_id, schema_version: 2, timestamp: T, ...extra });
  const r = computeDemandReport([
    v2('search_performed', 'a', { query: 'Celsius', intent_type: 'product', result_count: 1 }),
    v2('no_results_returned', 'b', { query: 'chips', intent_type: 'category' }),
    v2('search_performed', 'c', { query: 'Perkins', intent_type: 'building', result_count: 2 }),
    v2('no_results_returned', 'd', { query: 'zzqx', intent_type: 'unknown' }),
    { event_type: 'search_performed', session_id: 'old', query: 'Celsius', result_count: 1, timestamp: T }, // before search ids
  ], machines).headline.volume;

  it('counts each kind once and keeps unlinked searches apart', () => {
    expect(r).toEqual({ products: 2, categories: 1, buildings: 1, unresolved: 1, linked: 4, legacy: 1 });
  });
});

describe('E04 confirmed finds', () => {
  const at = (iso) => ({ schema_version: 2, timestamp: iso, session_id: 's' });
  const MON = '2026-12-07T10:00:00-05:00';
  const NEXT = '2026-12-14T10:00:00-05:00';
  const events = [
    ...['a', 'b', 'c', 'd'].map(id => ({ ...at(MON), event_type: 'search_performed', search_id: id, query: 'Celsius', result_count: 2 })),
    ...['a', 'b', 'c', 'd'].map(id => ({ ...at(MON), event_type: 'outcome_prompt_shown', search_id: id, machine_id: '1' })),
    { ...at(MON), event_type: 'availability_reported', search_id: 'a', query: 'found' },
    { ...at(MON), event_type: 'availability_reported', search_id: 'a', query: 'found' }, // same search, second machine: one confirmed find
    { ...at(MON), event_type: 'availability_reported', search_id: 'b', query: 'sold_out' },
    { ...at(MON), event_type: 'availability_reported', search_id: 'c', query: 'cant_get_in' },
    { ...at(NEXT), event_type: 'search_performed', search_id: 'e', query: 'Celsius', result_count: 1 },
    { ...at(NEXT), event_type: 'availability_reported', search_id: 'e', query: 'found' }, // answered without a recorded prompt
  ];
  const f = computeDemandReport(events, machines).finds;

  it('counts distinct searches with a find, by campus week', () => {
    expect(f.confirmed).toBe(2);
    expect(f.weekly).toEqual([{ week: '2026-12-07', confirmed: 1 }, { week: '2026-12-14', confirmed: 1 }]);
  });

  it('divides responses by prompted searches and finds by resolved product outcomes, access apart', () => {
    expect(f).toMatchObject({ prompted: 4, responded: 3, responseRate: 3 / 4 });
    expect(f).toMatchObject({ found: 3, resolved: 4, findRate: 3 / 4, accessFailures: 1 });
  });

  it('says insufficient instead of 0% with nothing prompted', () => {
    const empty = computeDemandReport([], machines).finds;
    expect(empty).toMatchObject({ confirmed: 0, responseRate: null, findRate: null, weekly: [] });
  });
});

describe('E04 local gap', () => {
  const s = (search_id, extra) => ({ event_type: 'search_performed', session_id: 's', search_id, schema_version: 2, timestamp: T, query: 'Celsius', intent_type: 'product', result_count: 1, ...extra });
  it('divides gaps by classified product searches, splits the reasons and shows the unknowns', () => {
    const g = computeDemandReport([
      s('a', { origin_building: 'Bryan Center', local_gap: 'none' }),
      s('b', { origin_building: 'Bryan Center', local_gap: 'distance' }),
      s('c', { origin_building: 'Bryan Center', local_gap: 'stockout' }),
      s('d', { origin_building: 'Bryan Center', local_gap: 'distance' }),
      s('e'), // no building chosen: unknown, not a gap and not a non-gap
      s('f', { query: 'chips', intent_type: 'category', origin_building: 'Bryan Center' }), // not a product search
    ], machines).localGap;
    expect(g).toEqual({ searches: 4, gaps: 3, rate: 3 / 4, byReason: { distance: 2, access: 0, stockout: 1, assortment: 0 }, unknown: 1 });
  });

  it('says insufficient with nothing classified', () => {
    expect(computeDemandReport([s('e')], machines).localGap).toMatchObject({ searches: 0, rate: null, unknown: 1 });
  });
});

describe('E04 reliability: what was shown before a trip against what the person found', () => {
  const v = (event_type, search_id, machine_id, extra) => ({ event_type, search_id, machine_id, session_id: 's', schema_version: 2, timestamp: T, ...extra });
  const events = [
    ...['a', 'b', 'c', 'd', 'e', 'f'].map(id => v('search_performed', id, null, { query: 'Celsius', result_count: 2 })),
    v('directions_clicked', 'a', '1', { shown_state: 'available' }), v('availability_reported', 'a', '1', { query: 'found' }), // agrees
    v('directions_clicked', 'b', '1', { shown_state: 'available' }), v('availability_reported', 'b', '1', { query: 'sold_out' }), // contradicts
    v('machine_clicked', 'c', '2', { shown_state: 'sold_out' }), v('directions_clicked', 'c', '2', { shown_state: 'sold_out' }),
    v('availability_reported', 'c', '2', { query: 'found' }), // contradicts (one visit, though viewed and directed)
    v('directions_clicked', 'd', '1', { shown_state: 'available' }), // no answer yet
    v('directions_clicked', 'e', '3', { shown_state: 'previously_seen' }), v('availability_reported', 'e', '3', { query: 'found' }), // no current claim
    v('directions_clicked', 'f', '1', { shown_state: 'available' }), v('availability_reported', 'f', '1', { query: 'cant_get_in' }), // not a stock answer
  ];
  const r = computeDemandReport(events, machines).reliability;

  it('counts agreements and contradictions only where a current state was shown', () => {
    expect(r).toMatchObject({ claims: 5, answered: 3, agreements: 1, contradictions: 2, noClaim: 1 });
    expect(r.coverage).toBeCloseTo(3 / 5);
    expect(r.agreementRate).toBeCloseTo(1 / 3);
  });

  it('says insufficient with nothing answered', () => {
    expect(computeDemandReport([], machines).reliability).toMatchObject({ claims: 0, coverage: null, agreementRate: null });
  });
});

describe('Q02 recommendations switch', () => {
  const misses = Array.from({ length: 12 }, (_, i) => ({ event_type: 'no_results_returned', session_id: `s${i}`, search_id: `m${i}`, schema_version: 2, timestamp: T, query: 'Celsius', result_count: 0 }));
  it('suggests nothing while NEXT_PUBLIC_RECOMMENDATIONS=0, and the numbers stay', () => {
    expect(computeDemandReport(misses, machines).recommendations.length).toBeGreaterThan(0);
    vi.stubEnv('NEXT_PUBLIC_RECOMMENDATIONS', '0');
    try {
      const r = computeDemandReport(misses, machines);
      expect(r.recommendations).toEqual([]);
      expect(r.recommendationsOff).toBe(true);
      expect(r.headline.totalSearches).toBe(12);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});


describe('placementDemand (G03: one declared definition at a time)', () => {
  const ev = (o) => ({ event_type: 'search_performed', timestamp: '2026-12-01T15:00:00Z', is_test: false, ...o });
  const events = [
    ev({ session_id: 's1', search_id: 'q1', query: 'monster', origin_building: 'Wilkinson' }),
    ev({ session_id: 's1', search_id: 'q1', query: 'monster', origin_building: 'Wilkinson' }), // retried event
    ev({ session_id: 's1', search_id: 'q2', query: 'Monster', origin_building: 'Wilkinson' }), // same tab again
    ev({ session_id: 's2', search_id: 'q3', query: 'Monster', origin_building: 'Wilkinson', timestamp: '2026-12-09T15:00:00Z' }),
    ev({ session_id: 's3', search_id: 'q4', event_type: 'no_results_returned', query: 'monster', origin_building: 'Perkins Library' }),
    ev({ session_id: 's4', search_id: 'q5', query: 'monster' }), // no building chosen
    ev({ session_id: 's5', search_id: 'q6', query: 'celsius', origin_building: 'Wilkinson' }), // another product
    ev({ session_id: 's6', search_id: 'q7', query: 'monster', desired_building: 'Wilkinson' }), // a filter, not an origin
    { event_type: 'product_requested', session_id: 's7', query: 'Monster', building_id: 'Perkins Library', timestamp: '2026-12-02T15:00:00Z' },
    { event_type: 'product_requested', session_id: 's7', query: 'monster', building_id: 'Perkins Library', timestamp: '2026-12-03T15:00:00Z' },
    { event_type: 'product_requested', session_id: 's8', query: 'monster', timestamp: '2026-12-03T15:00:00Z' },
  ];

  it('counts distinct product-seeking sessions by origin building, with weeks, and reports the rest as unlocated', () => {
    const d = placementDemand(events, vendingMachines, 'Monster');
    expect(d.definition).toBe('sessions');
    expect(d.buildings).toEqual([
      { building: 'Wilkinson', count: 2, weeks: 2 },
      { building: 'Perkins Library', count: 1, weeks: 1 },
    ]);
    expect(d).toMatchObject({ located: 3, unlocated: 2 });
  });

  it('counts distinct local requests the same way when that definition is chosen', () => {
    const d = placementDemand(events, vendingMachines, 'Monster', { definition: 'requests' });
    expect(d.buildings).toEqual([{ building: 'Perkins Library', count: 1, weeks: 1 }]);
    expect(d).toMatchObject({ definition: 'requests', located: 1, unlocated: 1 });
  });
});

describe('search recovery in the report (H01)', () => {
  const ev = (o) => ({ is_test: false, ...o });
  it('summarises what followed each miss and lists probable corrections for alias review', () => {
    const r = computeDemandReport([
      ev({ event_type: 'no_results_returned', session_id: 's1', search_id: 'm1', query: 'Celcius', timestamp: '2026-12-01T15:00:00Z' }),
      ev({ event_type: 'search_performed', session_id: 's1', search_id: 'q1', query: 'Celsius', result_count: 3, timestamp: '2026-12-01T15:01:00Z' }),
      ev({ event_type: 'no_results_returned', session_id: 's2', search_id: 'm2', query: 'celcius', timestamp: '2026-12-01T16:00:00Z' }),
      ev({ event_type: 'search_performed', session_id: 's2', search_id: 'q2', query: 'celsius', result_count: 3, timestamp: '2026-12-01T16:00:30Z' }),
      ev({ event_type: 'no_results_returned', session_id: 's3', search_id: 'm3', query: 'Prime', timestamp: '2026-12-01T17:00:00Z' }),
    ], vendingMachines);
    expect(r.recovery).toMatchObject({ misses: 3, sessions: 3, inferred: 2, explicit: 0 });
    expect(r.recovery.byKind).toMatchObject({ correction: 2, none: 1 });
    expect(r.recovery.corrections).toEqual([{ from: 'Celcius', to: 'Celsius', count: 2 }]); // a real miss here; "Diet Cok" already resolves by substring
    expect(r.recovery.items).toBeUndefined(); // the report carries the summary, not every miss
  });

  it('is in the demo sample, every miss classified once', () => {
    const k = sampleReport.recovery.byKind;
    expect(Object.values(k).reduce((a, b) => a + b, 0)).toBe(sampleReport.recovery.misses);
    expect(sampleReport.recovery.misses).toBeGreaterThan(0);
  });
});

describe('alternatives offered (H02)', () => {
  const e = (event_type, search_id, product_id, o = {}) => ({ event_type, session_id: 's', search_id, product_id, query: product_id === 'monster' ? 'Monster' : 'Celsius', timestamp: '2026-12-01T15:00:00Z', ...o });
  it('gives each offered alternative its offers, display rank, choices and selection rate', () => {
    const r = computeDemandReport([
      e('alternative_shown', 'a', 'monster', { result_rank: 1 }),
      e('alternative_shown', 'a', 'monster', { result_rank: 1 }), // the same offer sent twice
      e('alternative_shown', 'a', 'celsius', { result_rank: 2 }),
      e('alternative_shown', 'b', 'monster', { result_rank: 2 }),
      e('alternative_shown', 'b', 'celsius', { result_rank: 1 }),
      e('alternative_selected', 'a', 'monster', { result_rank: 1 }),
      e('alternative_selected', 'c', 'monster'), // chosen without a logged offer: not counted
      { event_type: 'alternative_selected', session_id: 's', search_id: 'b', machine_id: '4', timestamp: '2026-12-01T15:00:00Z' }, // "Next closest" machine, not a product offer
    ], vendingMachines);
    expect(r.alternatives).toMatchObject({ searches: 2, chosen: 1 });
    expect(r.alternatives.items).toEqual([
      { product: 'Celsius', offers: 2, chosen: 0, avgRank: 1.5, rate: 0 },
      { product: 'Monster', offers: 2, chosen: 1, avgRank: 1.5, rate: 0.5 },
    ]);
  });
});

describe('distance sensitivity (H03)', () => {
  const s = (id, band, o = {}) => ({ event_type: 'search_performed', session_id: `s${id}`, search_id: `q${id}`, query: 'Celsius', result_count: 3, eligible_count: 2, distance_band: band, timestamp: '2026-12-01T15:00:00Z', ...o });
  const d = (id, band) => ({ event_type: 'directions_clicked', session_id: `s${id}`, search_id: `q${id}`, machine_id: '4', distance_band: band, timestamp: '2026-12-01T15:01:00Z' });
  const near = Array.from({ length: 12 }, (_, i) => s(i, 'under_250ft'));
  const events = [
    ...near, d(0, 'under_250ft'), d(0, 'under_250ft'), d(1, '250_500ft'), d(2, 'under_250ft'), // q0 twice: one search
    s(20, '1000_2000ft', { query: 'Doritos Nacho Cheese', timestamp: '2026-12-01T03:00:00Z' }), d(20, '1000_2000ft'),
    s(21, null), s(22, '500m_1km'), // no starting point; an older metre band
    s(23, 'under_250ft', { eligible_count: 0 }), // nothing usable: not eligible
    s(24, 'under_250ft', { search_id: null }), // can't be linked to directions
    s(25, 'under_250ft', { query: 'Wilkinson' }), // a building lookup
  ];
  const r = computeDemandReport(events, vendingMachines).distance;
  const row = (rows, band) => rows.find(x => x.band === band);

  it('divides eligible searches with directions by eligible searches in each nearest band, unknown and older apart', () => {
    expect(r.bands).toEqual(['under_250ft', '250_500ft', '500_1000ft', '1000_2000ft', '2000ft_plus', 'older', 'unknown']);
    expect(row(r.all, 'under_250ft')).toEqual({ band: 'under_250ft', searches: 12, directed: 3, rate: 0.25 });
    expect(row(r.all, '1000_2000ft')).toEqual({ band: '1000_2000ft', searches: 1, directed: 1, rate: null }); // too few to rate
    expect(row(r.all, 'unknown')).toMatchObject({ searches: 1 });
    expect(row(r.all, 'older')).toMatchObject({ searches: 1 });
    expect(r.all.reduce((n, x) => n + x.searches, 0)).toBe(15);
    expect(r).toMatchObject({ unlinked: 1, minSample: 10 });
  });

  it('slices by category or by campus hour', () => {
    expect(row(r.byCategory['Energy Drink'], 'under_250ft').searches).toBe(12);
    expect(row(r.byCategory.Chips, '1000_2000ft').searches).toBe(1);
    expect(row(r.byHour[22], '1000_2000ft').searches).toBe(1); // 03:00 UTC is 10 pm in Durham
    expect(r.byHour[10].reduce((n, x) => n + x.searches, 0)).toBe(14);
  });

  it('counts directions by the chosen machine’s own band, apart from the nearest result', () => {
    expect(row(r.selected, '250_500ft')).toEqual({ band: '250_500ft', directions: 1 });
    expect(row(r.selected, 'under_250ft')).toEqual({ band: 'under_250ft', directions: 2 }); // q0's repeat counts once
  });
});

describe('product affinity (H04, exploratory)', () => {
  let n = 0;
  const q = (session, query, day, o = {}) => ({ event_type: 'search_performed', session_id: session, search_id: `a${n++}`, query, result_count: 3, timestamp: `2026-12-${day}T15:00:00Z`, ...o });
  const both = (session, day) => [q(session, 'Celsius', day), q(session, 'Doritos Nacho Cheese', day)];
  const events = [
    ...both('s1', '01'), ...both('s2', '01'), ...both('s3', '02'), ...both('s4', '03'), ...both('s5', '04'), ...both('s6', '04'),
    ...both('s12', '01'), ...both('s12', '01'), // searched twice in one session: one co-search
    q('s7', 'Monster', '05'), q('s7', 'Cheetos', '05'), q('s8', 'Monster', '05'), q('s8', 'Cheetos', '05'),
    q('s9', 'kitkat', '05'), q('s9', 'Kit Kat', '05'), // one product, two spellings
    q('s10', 'Celcius', '06', { event_type: 'no_results_returned', result_count: 0 }), // corrected a minute later
    q('s10', 'Celsius', '06', { timestamp: '2026-12-06T15:01:00Z' }), q('s10', 'Cheetos', '06', { timestamp: '2026-12-06T15:30:00Z' }),
    q('s11', 'Red Bull', '07', { event_type: 'no_results_returned', result_count: 0 }), // replaced by Monster
    q('s11', 'Monster', '07', { timestamp: '2026-12-07T15:01:00Z' }),
    q('s13', 'chips', '07'), q('s13', 'Celsius', '07'), // a category isn't a product
  ];
  const a = computeDemandReport(events, vendingMachines).affinity;

  it('counts each unordered pair once per session, without aliases, corrections or likely replacements', () => {
    expect(a.sessions).toBe(13);
    expect(a.pairs.map(p => [p.a, p.b, p.sessions])).toEqual([
      ['Celsius', 'Doritos Nacho Cheese', 7], ['Cheetos', 'Monster', 2], ['Celsius', 'Cheetos', 1],
    ]);
  });

  it('gives lift as joint share over the product of each share, and asks for support before suggesting a pair', () => {
    expect(a.pairs[0].lift).toBeCloseTo(13 / 9, 5); // (7/13) / ((9/13) × (7/13))
    expect(a.pairs[0]).toMatchObject({ days: 4, supported: true });
    expect(a.pairs[1]).toMatchObject({ days: 1, supported: false });
    expect(a).toMatchObject({ minSessions: 5, minDays: 3 });
  });
});

describe('emerging demand (O02)', () => {
  const now = Date.parse('2026-12-15T12:00:00Z'); // Tue; current = Dec 8 12:00Z to now, prior = the 7 days before
  let n = 0;
  const s = (query, iso, o = {}) => ({ event_type: 'search_performed', session_id: `t${n}`, search_id: `o${n++}`, query, result_count: 2, timestamp: iso, ...o });
  const at = (day, hourZ) => `2026-12-${String(day).padStart(2, '0')}T${String(hourZ).padStart(2, '0')}:00:00Z`;
  const times = (k, q, iso) => Array.from({ length: k }, () => s(q, iso));
  const events = [];
  for (let d = 1; d <= 14; d++) events.push(s('Doritos', at(d, 15)), ...times(3, 'Coca Cola', at(d, 15))); // 10 am campus, every day
  for (const d of [1, 2, 3, 4, 7]) events.push(s('Celsius', at(d, 16))); // 11 am campus, weekdays
  for (const d of [8, 9, 10, 11, 14]) events.push(...times(3, 'Celsius', at(d, 23))); // 6 pm campus, weekdays
  const monster = times(6, 'Monster', at(12, 17)); // Saturday midday
  events.push(...monster, { ...monster[0], event_type: 'no_results_returned', result_count: 0 }); // same search, logged twice
  events.push(...times(2, 'Takis', at(3, 16)), ...times(3, 'Takis', at(9, 16)));
  events.push(...times(10, 'Perkins', at(10, 16))); // building lookups don't qualify
  const run = (o = {}, list = events) => emergingDemand(list, vendingMachines, { days: 7, now, ...o });

  it('compares each product\'s share of qualifying searches with the window before, with raw counts', () => {
    const r = run();
    expect([r.prior.qualifying, r.current.qualifying]).toEqual([35, 52]);
    expect(r.items.map(i => [i.product, i.prior, i.current])).toEqual([
      ['Celsius', 5, 15], ['Monster', 0, 6], ['Doritos', 7, 7], ['Coca Cola', 21, 21],
    ]);
    const [celsius, monster] = r.items;
    expect(celsius.change).toBeCloseTo(1500 / 52 - 500 / 35, 6);
    expect(celsius).toMatchObject({ isNew: false });
    expect(monster).toMatchObject({ isNew: true, priorPer100: 0 });
    expect(monster.currentPer100).toBeCloseTo(600 / 52, 6);
  });

  it('hides products under the minimum in both windows, and says how many', () => {
    const r = run();
    expect(r.items.some(i => i.product === 'Takis')).toBe(false);
    expect(r).toMatchObject({ suppressed: 1, minGroup: 5, evidence: { adequate: true, reasons: [] } });
  });

  it('slices by weekday or time of day, and calls a thin slice inadequate', () => {
    const weekend = run({ slice: 'weekend' });
    expect([weekend.prior.qualifying, weekend.current.qualifying]).toEqual([8, 14]);
    expect(weekend.items.find(i => i.product === 'Monster')).toMatchObject({ current: 6, isNew: true });
    expect(weekend.items.some(i => i.product === 'Celsius')).toBe(false);
    expect(weekend.evidence.adequate).toBe(false);
    expect(weekend.evidence.reasons).toContainEqual({ kind: 'thin', window: 'prior', count: 8, min: 30 });
    const evening = run({ slice: 'evening' });
    expect(evening.items).toEqual([expect.objectContaining({ product: 'Celsius', prior: 0, current: 15, isNew: true, change: null })]);
  });

  it('reports a launch or missing days instead of a comparison', () => {
    const late = run({}, events.filter(e => e.timestamp >= at(4, 15)));
    expect(late.evidence.adequate).toBe(false);
    expect(late.evidence.reasons).toContainEqual({ kind: 'gap', from: '2026-12-01T12:00:00.000Z', to: '2026-12-04T15:00:00.000Z', hours: 75 });
    expect(run({ incomplete: true }).evidence.reasons).toContainEqual({ kind: 'incomplete' });
  });

  it('notes exam periods that touch either window', () => {
    const exams = [
      { name: 'Fall finals', from: '2026-12-10', to: '2026-12-19' },
      { name: 'Midterms', from: '2026-10-01', to: '2026-10-05' },
      { name: 'Reading days', from: '2026-12-05', to: '2026-12-09' },
    ];
    expect(run({ exams }).exams).toEqual([
      { name: 'Fall finals', from: '2026-12-10', to: '2026-12-19', window: 'current' },
      { name: 'Reading days', from: '2026-12-05', to: '2026-12-09', window: 'both' },
    ]);
  });
});

describe('R01 count-only baseline', () => {
  const miss = (q, i) => ({ event_type: 'no_results_returned', session_id: `m${q}${i}`, search_id: `m${q}${i}`, timestamp: T, query: q, result_count: 0 });
  const ask = (q, i) => ({ event_type: 'product_requested', session_id: `r${q}${i}`, timestamp: T, query: q, desired_building: 'Perkins Library' });
  it('ranks by unmet searches plus requests alone: a request gets no fixed boost', () => {
    const r = computeDemandReport([
      ...[0, 1, 2, 3, 4].map(i => miss('Red Bull', i)),
      ...[0, 1, 2].map(i => ask('Prime', i)),
    ], machines);
    expect(r.recommendations.map(x => [x.product, x.priority])).toEqual([['Red Bull', 5], ['Prime', 3]]);
    expect(r.recommendations[1].text).toBe('"Prime": 3 requests, and nothing in the catalog carries it.');
  });

  it('adds a product\'s searches and requests together, and has no rule about how few machines carry it', () => {
    const searched = [0, 1, 2, 3].map(i => ({ event_type: 'search_performed', session_id: `c${i}`, search_id: `c${i}`, timestamp: T, query: 'Celsius', result_count: 1 }));
    const r = computeDemandReport([...searched, miss('Celsius', 9), ask('Celsius', 0), ask('Celsius', 1)], machines);
    expect(r.recommendations).toEqual([expect.objectContaining({ type: 'expand_availability', product: 'Celsius', priority: 3 })]);
    expect(r).not.toHaveProperty('thinlyStocked');
  });
});
