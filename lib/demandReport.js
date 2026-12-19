// Demand Report computation — the flagship "what students wanted but couldn't find" artifact.
//
// Pure, framework-agnostic functions. Given raw analytics_events (see lib/analytics.js
// for the event shapes) and the machine catalog (src/data/vendingMachines.js), this
// produces the quantified report that leads every operator conversation.
//
import { resolveIntent, machinesFor } from './matcher.js';
import { CAMPUS_TZ } from './hours.js';
import { searchRecovery } from './recovery.js';
import { DISTANCE_BANDS, METRE_BANDS } from './analytics.js';
import { getProductLabel } from '../src/data/productCategories.js';

// Definitions follow docs/build/Munchr-Build.md §11 (E04): searches are distinct search ids across the two
// terminal streams, rates carry their denominators and are null ("Insufficient data") when it's empty, hours
// are campus time, and a session is a browser tab, never "a student".

const hourFmt = new Intl.DateTimeFormat('en-US', { timeZone: CAMPUS_TZ, hour: 'numeric', hourCycle: 'h23' });
/** Hour of day on campus (America/New_York), whatever the server's or viewer's timezone (B11). */
export function campusHour(ts) {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : Number(hourFmt.format(d));
}
const rate = (n, d) => (d > 0 ? n / d : null);
/** A rate for display: an empty denominator says so instead of showing 0% (§11 guardrail). */
export const formatRate = (r) => (r == null ? 'Insufficient data' : `${Math.round(r * 100)}%`);

// One row per search: a retried or duplicated event for the same search id counts once. Legacy events carry
// no id, so each one is a search (they can't be linked or deduplicated).
// The Monday (campus date) starting the week an instant falls in.
function campusWeek(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  const day = new Date(`${d.toLocaleDateString('en-CA', { timeZone: CAMPUS_TZ })}T00:00:00Z`);
  return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
}

function distinctSearches(list) {
  const seen = new Set();
  return list.filter(e => {
    if (!e.search_id) return true;
    if (seen.has(e.search_id)) return false;
    seen.add(e.search_id);
    return true;
  });
}

// Design note: we deliberately rely on each search event's own `result_count` and the
// explicit `no_results_returned` events to measure unmet demand, rather than re-deriving
// coverage. That keeps the numbers consistent with what students actually experienced.

// Conservative, transparent defaults. These are shown in the report so the figures are
// never a black box. avgVendPrice = typical campus vend price; conversionRate = the
// fraction of unmet searches we assume would have converted to a sale if stocked nearby.
const SEARCH_EVENTS = new Set(['search_performed', 'no_results_returned']);
const searchPlace = (e) => e.origin_building || e.desired_building || null;

/**
 * The events that belong in one building's report (B07): searches made there or asking for it, requests for it,
 * and the views and directions that followed those searches, wherever they led. A search whose first result
 * is in the building isn't its demand, and an older search with no place stays out (counted in `unplaced`).
 */
export function scopeToBuilding(events, building) {
  const searchIds = new Set();
  const out = [];
  let unplaced = 0;
  const seen = new Set();
  for (const e of events) {
    if (!SEARCH_EVENTS.has(e.event_type)) continue;
    const place = searchPlace(e);
    if (place === building) { out.push(e); if (e.search_id) searchIds.add(e.search_id); }
    else if (!place && !(e.search_id && seen.has(e.search_id))) unplaced += 1;
    if (e.search_id) seen.add(e.search_id);
  }
  for (const e of events) {
    if (e.event_type === 'product_requested' && (e.desired_building || e.building_id) === building) out.push(e);
    else if (e.search_id && searchIds.has(e.search_id) && (e.event_type === 'machine_clicked' || e.event_type === 'directions_clicked')) out.push(e);
  }
  return { events: out, unplaced };
}

export const REPORT_DEFAULTS = {
  avgVendPrice: 2.0,
  conversionRate: 0.15,
  minSearchesForRec: 3,
  thinStockThreshold: 2, // stocked in this many machines or fewer = "thinly stocked"
  minBandSample: 10, // H03: a distance band's directions rate needs this many searches
  minPairSessions: 5, // H04: a co-search pair needs this many sessions…
  minPairDays: 3, // …on this many campus days before joint placement is suggested
};

// Coverage comes from the same matcher the student search uses (lib/matcher.js), so a query
// resolves to the same machine set here as on the student's screen (spec §05, B01). Intent is
// resolved against the full catalog; coverage is counted within the machines in scope.
export function reportCoverage(query, machines, catalog = machines) {
  const intent = resolveIntent(query, catalog);
  return { intent, hits: machinesFor(intent, machines) };
}

function buildStockIndex(machines, catalog) {
  const cache = new Map();
  const resolve = (query) => {
    if (!cache.has(query)) cache.set(query, reportCoverage(query, machines, catalog));
    return cache.get(query);
  };
  return {
    intentFor: (query) => resolve(query).intent,
    machineCountForQuery: (query) => resolve(query).hits.length,
    buildingsForQuery: (query) => [...new Set(resolve(query).hits.map(h => h.machine.building).filter(Boolean))],
  };
}

// One product however it was spelled (B09): the matcher's product, else the term ignoring case and spacing.
function productKeyFor(stock) {
  const labels = new Map();
  return (q) => {
    const raw = String(q ?? '').trim().replace(/\s+/g, ' ');
    if (!raw) return null;
    const intent = stock.intentFor(q);
    if (intent.type === 'product' || intent.type === 'family') return intent.label;
    if (!labels.has(raw.toLowerCase())) labels.set(raw.toLowerCase(), raw);
    return labels.get(raw.toLowerCase());
  };
}

function tallyBy(items, keyFn) {
  const counts = {};
  for (const it of items) {
    const key = keyFn(it);
    if (key === null || key === undefined || key === '') continue;
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function topN(counts, n, labelKey = 'label') {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([label, count]) => ({ [labelKey]: label, count }));
}

/**
 * @param {Array} events  rows from analytics_events
 * @param {Array} machines  vending machine catalog
 * @param {Object} opts  overrides for REPORT_DEFAULTS
 * @returns structured report object ready to render
 */
export function computeDemandReport(events, machines, opts = {}) {
  const { catalog = machines, ...overrides } = opts;
  const cfg = { ...REPORT_DEFAULTS, ...overrides };
  const stock = buildStockIndex(machines, catalog);
  // A building name typed into search ("Perkins") is a location lookup, not product demand.
  const isBuildingLookup = (e) => !!e.query && stock.intentFor(e.query).type === 'building';

  const productKey = productKeyFor(stock);

  const terminal = distinctSearches(events.filter(e => e.event_type === 'search_performed' || e.event_type === 'no_results_returned'));
  const allSearches = terminal.filter(e => e.event_type === 'search_performed');
  const allNoResults = terminal.filter(e => e.event_type === 'no_results_returned');
  const searches = allSearches.filter(e => !isBuildingLookup(e));
  const noResults = allNoResults.filter(e => !isBuildingLookup(e));
  const buildingLookups = allSearches.length + allNoResults.length - searches.length - noResults.length;
  // Search volume by kind (§11): what the search meant when it happened, re-derived for older events; searches
  // without an id (before E01) are also their own series.
  const KIND = { product: 'products', family: 'products', category: 'categories', building: 'buildings' };
  const volume = { products: 0, categories: 0, buildings: 0, unresolved: 0, linked: 0, legacy: 0 };
  for (const e of terminal) {
    volume[KIND[e.intent_type || stock.intentFor(e.query).type] || 'unresolved'] += 1;
    volume[e.search_id ? 'linked' : 'legacy'] += 1;
  }
  // Local gap (§11): product searches from a chosen building with no usable match nearby, over the product
  // searches classified when they happened (lib/search.js localGapFields). The rest are unknown, not non-gaps.
  const productSearches = terminal.filter(e => KIND[e.intent_type || stock.intentFor(e.query).type] === 'products');
  const classified = productSearches.filter(e => e.local_gap);
  const byReason = { distance: 0, access: 0, stockout: 0, assortment: 0 };
  for (const e of classified) if (e.local_gap in byReason) byReason[e.local_gap] += 1;
  const gapCount = classified.filter(e => e.local_gap !== 'none').length;
  const localGap = { searches: classified.length, gaps: gapCount, rate: rate(gapCount, classified.length), byReason, unknown: productSearches.length - classified.length };
  const machineClicks = events.filter(e => e.event_type === 'machine_clicked');
  const directionsClicks = events.filter(e => e.event_type === 'directions_clicked');
  const requests = events.filter(e => e.event_type === 'product_requested');

  // --- Headline demand signal ---
  const uniqueSessions = new Set(events.map(e => e.session_id).filter(Boolean)).size;

  // --- Top searched products (demand) ---
  const queryCounts = tallyBy(searches, e => productKey(e.query));
  const topSearches = topN(queryCounts, 10, 'product');

  // --- Unmet demand: zero-result searches ---
  // Combine explicit no_results_returned events with searches whose result_count was 0.
  // We treat the explicit no_results_returned stream as authoritative (every zero-result
  // search fires one), so we count from it rather than re-deriving from result_count.
  const zeroResultByQuery = {};
  for (const e of noResults) {
    const key = productKey(e.query);
    if (key) zeroResultByQuery[key] = (zeroResultByQuery[key] || 0) + 1;
  }
  const totalUnmetSearches = Object.values(zeroResultByQuery).reduce((a, b) => a + b, 0);
  const unmetProducts = topN(zeroResultByQuery, 10, 'product').map(item => ({
    ...item,
    intentType: stock.intentFor(item.product).type,
    machinesStocking: stock.machineCountForQuery(item.product),
  }));

  // --- Direct requests: explicit "I wish this had X" submissions (strongest signal) ---
  const requestCounts = tallyBy(requests, e => productKey(e.query));
  const topRequests = topN(requestCounts, 10, 'product').map(item => ({
    ...item,
    intentType: stock.intentFor(item.product).type,
    machinesStocking: stock.machineCountForQuery(item.product),
  }));
  const totalRequests = requests.length; // raw, kept separately (§11)
  // Explicit demand: distinct session × product × place. Combined reach: a miss plus a request from the same
  // tab for the same product counts once.
  const explicitDemand = new Set(requests.map(e => `${e.session_id}|${productKey(e.query)}|${e.building_id || e.desired_building || ''}`)).size;
  const combinedReach = new Set([...noResults, ...requests].filter(e => productKey(e.query)).map(e => `${e.session_id}|${productKey(e.query)}`)).size;

  // H01: what each no-result search led to in the next five minutes (lib/recovery.js), with probable corrections
  // grouped for alias review. The misses still count as misses everywhere else.
  const { items: recovered, ...recoverySummary } = searchRecovery(events);
  const pairs = new Map();
  for (const i of recovered.filter(x => x.kind === 'correction')) {
    const from = productKey(i.failure.query), to = productKey(i.followUp);
    const p = pairs.get(`${from}|${to}`) || { from, to, count: 0 };
    p.count += 1;
    pairs.set(`${from}|${to}`, p);
  }
  const recovery = { ...recoverySummary, corrections: [...pairs.values()].sort((a, b) => b.count - a.count || a.from.localeCompare(b.from)).slice(0, 10) };

  // H02: each offered alternative (search × product) once, and whether that search then chose it. A choice with no
  // logged offer, or the "Next closest" machine offer (no product), isn't a product alternative and isn't counted.
  const offers = new Map();
  for (const e of events.filter(x => x.event_type === 'alternative_shown' && x.search_id && x.product_id)) {
    const k = `${e.search_id}|${e.product_id}`;
    if (!offers.has(k)) offers.set(k, { search: e.search_id, id: e.product_id, product: e.query || e.product_id, rank: e.result_rank || 0 });
  }
  const chosen = new Set(events.filter(x => x.event_type === 'alternative_selected' && x.search_id && x.product_id)
    .map(e => `${e.search_id}|${e.product_id}`).filter(k => offers.has(k)));
  const byAlt = new Map();
  for (const [k, o] of offers) {
    const a = byAlt.get(o.id) || { product: o.product, offers: 0, chosen: 0, rankSum: 0 };
    a.offers += 1;
    a.rankSum += o.rank;
    if (chosen.has(k)) a.chosen += 1;
    byAlt.set(o.id, a);
  }
  const alternatives = {
    searches: new Set([...offers.values()].map(o => o.search)).size,
    chosen: new Set([...chosen].map(k => offers.get(k).search)).size,
    items: [...byAlt.values()]
      .map(({ rankSum, ...a }) => ({ ...a, avgRank: rankSum / a.offers, rate: rate(a.chosen, a.offers) }))
      .sort((a, b) => b.offers - a.offers || a.product.localeCompare(b.product))
      .slice(0, 10),
  };

  // H03 distance sensitivity: eligible searches (a usable result; an older search with no eligible count counts if
  // it had results) that carry a search id, by the band from the person's starting point to the nearest usable
  // result, and how many got directions on that search. Directions are also counted by the chosen machine's own
  // band, which needn't be the nearest. A rate needs minBandSample searches. A click doesn't show distance walked.
  const BANDS = [...DISTANCE_BANDS, 'older', 'unknown'];
  const bandOf = (b) => (DISTANCE_BANDS.includes(b) ? b : METRE_BANDS.includes(b) ? 'older' : 'unknown');
  const eligibleSearches = searches.filter(e => (e.eligible_count ?? e.result_count ?? 0) > 0);
  const linkedSearches = eligibleSearches.filter(e => e.search_id);
  const directedIds = new Set(directionsClicks.filter(e => e.search_id).map(e => e.search_id));
  const bandTable = (list) => BANDS.map(band => {
    const inBand = list.filter(e => bandOf(e.distance_band) === band);
    const directed = inBand.filter(e => directedIds.has(e.search_id)).length;
    return { band, searches: inBand.length, directed, rate: inBand.length >= cfg.minBandSample ? directed / inBand.length : null };
  });
  const sliceBy = (keyFn) => {
    const groups = {};
    for (const e of linkedSearches) (groups[keyFn(e)] ||= []).push(e);
    return Object.fromEntries(Object.entries(groups).map(([k, list]) => [k, bandTable(list)]));
  };
  const chosenTrips = new Map();
  for (const e of directionsClicks) if (e.search_id && !chosenTrips.has(`${e.search_id}|${e.machine_id}`)) chosenTrips.set(`${e.search_id}|${e.machine_id}`, bandOf(e.distance_band));
  const distance = {
    bands: BANDS,
    minSample: cfg.minBandSample,
    unlinked: eligibleSearches.length - linkedSearches.length,
    all: bandTable(linkedSearches),
    byCategory: sliceBy(e => getProductLabel(productKey(e.query))),
    byHour: sliceBy(e => campusHour(e.timestamp)),
    selected: BANDS.map(band => ({ band, directions: [...chosenTrips.values()].filter(b => b === band).length })),
  };

  // H04 product affinity (exploratory): products searched in the same session, each unordered pair once. Spellings
  // merge through the product key; a misspelling that was then corrected, and a miss followed by a search for
  // something else (a likely replacement, H01), don't make pairs. lift = joint share ÷ (share A × share B), over
  // sessions that searched for any product. Joint placement needs minPairSessions sessions on minPairDays days.
  const PRODUCTISH = new Set(['product', 'family', 'unknown']);
  const corrected = new Set(recovered.filter(i => i.kind === 'correction').map(i => `${i.session_id}|${productKey(i.failure.query)}`));
  const replaced = new Set(recovered.filter(i => i.kind === 'substitution')
    .map(i => `${i.session_id}|${[productKey(i.failure.query), productKey(i.followUp)].sort().join('|')}`));
  const sought = new Map();
  for (const e of terminal) {
    if (!e.session_id || !PRODUCTISH.has(e.intent_type || stock.intentFor(e.query).type)) continue;
    const p = productKey(e.query);
    if (!p || corrected.has(`${e.session_id}|${p}`)) continue;
    const s = sought.get(e.session_id) || { products: new Set(), first: e.timestamp };
    s.products.add(p);
    if (e.timestamp < s.first) s.first = e.timestamp;
    sought.set(e.session_id, s);
  }
  const productSessions = new Map();
  const coSearch = new Map();
  for (const [sid, s] of sought) {
    const list = [...s.products].sort();
    for (const p of list) productSessions.set(p, (productSessions.get(p) || 0) + 1);
    for (let x = 0; x < list.length; x++) {
      for (let y = x + 1; y < list.length; y++) {
        const k = `${list[x]}|${list[y]}`;
        if (replaced.has(`${sid}|${k}`)) continue;
        const pair = coSearch.get(k) || { a: list[x], b: list[y], sessions: 0, days: new Set() };
        pair.sessions += 1;
        pair.days.add(new Date(s.first).toLocaleDateString('en-CA', { timeZone: CAMPUS_TZ }));
        coSearch.set(k, pair);
      }
    }
  }
  const sessionsSought = sought.size;
  const affinity = {
    sessions: sessionsSought,
    minSessions: cfg.minPairSessions,
    minDays: cfg.minPairDays,
    pairs: [...coSearch.values()]
      .map(p => ({
        a: p.a, b: p.b, sessions: p.sessions, days: p.days.size,
        lift: (p.sessions / sessionsSought) / ((productSessions.get(p.a) / sessionsSought) * (productSessions.get(p.b) / sessionsSought)),
        supported: p.sessions >= cfg.minPairSessions && p.days.size >= cfg.minPairDays,
      }))
      .sort((p, q) => q.sessions - p.sessions || q.lift - p.lift || p.a.localeCompare(q.a))
      .slice(0, 10),
  };

  // --- Thinly-stocked high-demand: searched a lot, stocked in very few machines ---
  const thinlyStocked = Object.entries(queryCounts)
    .map(([product, count]) => ({
      product,
      count,
      machinesStocking: stock.machineCountForQuery(product),
    }))
    .filter(it => it.count >= cfg.minSearchesForRec && it.machinesStocking > 0 && it.machinesStocking <= cfg.thinStockThreshold)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  // --- Where students look for machines (high-intent building demand) ---
  const buildingClicks = tallyBy(machineClicks, e => e.building_id);
  const topBuildings = topN(buildingClicks, 10, 'building');
  const directionsByBuilding = tallyBy(directionsClicks, e => e.building_id);
  const topDirections = topN(directionsByBuilding, 5, 'building');

  // Total search demand = searches that found something + searches that found nothing, including
  // building lookups. The app fires `no_results_returned` INSTEAD of `search_performed` for a
  // zero-result search (see app/page.js), so the two streams are disjoint and additive.
  const totalSearchAttempts = allSearches.length + allNoResults.length;

  // --- Search engagement (§11, B08) ---
  // Distinct searches with at least one linked machine view or directions tap. v2 actions carry their search id;
  // a legacy action counts once for its session, if that session searched. An action with no search behind it
  // (a map tap) is reported separately, so five views and two taps on one search are one engaged search.
  const searchIds = new Set(terminal.map(e => e.search_id).filter(Boolean));
  const legacySessions = new Set(terminal.filter(e => !e.search_id).map(e => e.session_id).filter(Boolean));
  const linkOf = (a) => {
    if (a.search_id) return searchIds.has(a.search_id) ? `q:${a.search_id}` : null;
    if (!(a.schema_version >= 2) && legacySessions.has(a.session_id)) return `s:${a.session_id}`;
    return null;
  };
  const linked = (actions) => new Set(actions.map(linkOf).filter(Boolean));
  const viewed = linked(machineClicks);
  const directed = linked(directionsClicks);
  const engaged = new Set([...viewed, ...directed]);
  // Confirmed finds (§11): distinct searches with a "found" answer, by campus week. Responses are over searches that
  // showed the prompt; finds over resolved product outcomes. Access failures are counted apart. Answers as sent.
  const reports = events.filter(e => e.event_type === 'availability_reported');
  const prompted = new Set(events.filter(e => e.event_type === 'outcome_prompt_shown' && e.search_id).map(e => e.search_id));
  const responded = new Set(reports.filter(e => prompted.has(e.search_id)).map(e => e.search_id));
  const found = reports.filter(e => e.query === 'found');
  const confirmedWeeks = {};
  const confirmed = new Set();
  for (const e of found) {
    if (!e.search_id || confirmed.has(e.search_id)) continue;
    confirmed.add(e.search_id);
    const w = campusWeek(e.timestamp);
    if (w) confirmedWeeks[w] = (confirmedWeeks[w] || 0) + 1;
  }
  const resolved = reports.filter(e => ['found', 'sold_out', 'not_carried'].includes(e.query)).length;
  const finds = {
    confirmed: confirmed.size,
    weekly: Object.keys(confirmedWeeks).sort().map(week => ({ week, confirmed: confirmedWeeks[week] })),
    prompted: prompted.size,
    responded: responded.size,
    responseRate: rate(responded.size, prompted.size),
    found: found.length,
    resolved,
    findRate: rate(found.length, resolved),
    accessFailures: reports.filter(e => e.query === 'cant_get_in').length,
  };

  // Reliability (§11), self-reports only: the stock state a result showed before the trip (shown_state on the view
  // or directions tap) against the person's later stock answer for that search and machine. Only "available" and
  // "sold out" are claims about now; "previously seen", unknown and disputed are counted apart.
  const shown = new Map();
  for (const a of [...machineClicks, ...directionsClicks]) {
    if (a.search_id && a.machine_id && a.shown_state) shown.set(`${a.search_id}|${a.machine_id}`, a.shown_state);
  }
  const answer = new Map();
  for (const e of reports) {
    if (e.search_id && e.machine_id && ['found', 'sold_out', 'not_carried'].includes(e.query)) answer.set(`${e.search_id}|${e.machine_id}`, e.query);
  }
  const reliability = { claims: 0, answered: 0, agreements: 0, contradictions: 0, noClaim: 0 };
  for (const [k, state] of shown) {
    if (state !== 'available' && state !== 'sold_out') { reliability.noClaim += 1; continue; }
    reliability.claims += 1;
    const got = answer.get(k);
    if (!got) continue;
    reliability.answered += 1;
    reliability[(state === 'available') === (got === 'found') ? 'agreements' : 'contradictions'] += 1;
  }
  reliability.coverage = rate(reliability.answered, reliability.claims);
  reliability.agreementRate = rate(reliability.agreements, reliability.answered);

  // Where searches led: distinct engaged searches per machine building, a view or a directions tap alike (B07).
  const ledTo = {};
  for (const a of [...machineClicks, ...directionsClicks]) {
    const k = linkOf(a);
    if (k && a.building_id) (ledTo[a.building_id] ||= new Set()).add(k);
  }
  const destinations = topN(Object.fromEntries(Object.entries(ledTo).map(([b, s]) => [b, s.size])), 10, 'building');

  // --- Searches by campus hour (timing of demand): both search streams, never requests (B09, B11) ---
  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: 0 }));
  for (const e of [...searches, ...noResults]) {
    const h = campusHour(e.timestamp);
    if (h != null) byHour[h].count += 1;
  }

  // --- Per-item drilldown: where & when each searched product shows demand ---
  // A search's building is where the person said they were, or the building they asked about. Its first
  // result is not its place (B07): searches without one, including every older event, stay unplaced.
  const itemAgg = {};
  const ensureItem = (q) => {
    if (!itemAgg[q]) {
      itemAgg[q] = { product: q, total: 0, unmet: 0, requested: 0, byBuilding: {}, byHour: Array.from({ length: 24 }, () => 0) };
    }
    return itemAgg[q];
  };
  // `total` and `byHour` are searches only; requests are counted beside them, never as searches (B09).
  for (const e of [...searches, ...noResults]) {
    const key = productKey(e.query);
    if (!key) continue;
    const it = ensureItem(key);
    it.total += 1;
    if (e.event_type === 'no_results_returned') it.unmet += 1;
    const place = searchPlace(e);
    if (place) it.byBuilding[place] = (it.byBuilding[place] || 0) + 1;
    const hh = campusHour(e.timestamp);
    if (hh != null) it.byHour[hh] += 1;
  }
  for (const e of requests) {
    const key = productKey(e.query);
    if (key) ensureItem(key).requested += 1;
  }
  const itemBreakdowns = Object.values(itemAgg)
    .sort((a, b) => (b.total + b.requested) - (a.total + a.requested))
    .slice(0, 30)
    .map(it => ({
      product: it.product,
      total: it.total,
      unmet: it.unmet,
      requested: it.requested,
      machinesStocking: stock.machineCountForQuery(it.product),
      topBuildings: topN(it.byBuilding, 6, 'building'),
      byHour: it.byHour.map((count, hour) => ({ hour, count })),
    }));

  // --- Estimated lost revenue (transparent, conservative) ---
  const estimatedLostRevenue = Math.round(
    totalUnmetSearches * cfg.avgVendPrice * cfg.conversionRate
  );

  // --- Rule-based recommendations (simple, explainable — no AI) ---
  // Spelling problems come before stocking advice: an ambiguous term ("hot cheetos") or a probable
  // typo ("diet cok") is never turned into an "add this product" suggestion.
  const actionable = (query) => {
    const i = stock.intentFor(query);
    return i.type !== 'ambiguous' && !(i.type === 'unknown' && i.corrections?.length);
  };
  const recommendations = [];
  for (const item of unmetProducts) {
    if (item.count < cfg.minSearchesForRec || !actionable(item.product)) continue;
    if (item.machinesStocking === 0) {
      recommendations.push({
        type: 'add_product',
        priority: item.count,
        text: `Add "${item.product}" to the catalog — searched ${item.count} time${item.count !== 1 ? 's' : ''} with no in-stock result anywhere on campus.`,
      });
    } else {
      recommendations.push({
        type: 'expand_availability',
        priority: item.count,
        text: `Expand "${item.product}" — ${item.count} searches returned no nearby result, though it's stocked in ${item.machinesStocking} machine${item.machinesStocking !== 1 ? 's' : ''}. Add it to higher-traffic machines.`,
      });
    }
  }
  for (const item of thinlyStocked) {
    recommendations.push({
      type: 'thinly_stocked',
      priority: item.count,
      text: `"${item.product}" is searched ${item.count} times but stocked in only ${item.machinesStocking} machine${item.machinesStocking !== 1 ? 's' : ''}. Consider wider placement.`,
    });
  }
  // Direct requests carry extra weight — someone took the time to ask. Prioritize those
  // not stocked nearby (a +1000 boost keeps explicit requests above inferred demand).
  for (const item of topRequests) {
    if (item.count < cfg.minSearchesForRec || !actionable(item.product)) continue;
    if (item.machinesStocking === 0) {
      recommendations.push({
        type: 'add_requested',
        priority: 1000 + item.count,
        text: `"${item.product}" was directly requested ${item.count} time${item.count !== 1 ? 's' : ''} and isn't stocked here — a clear add.`,
      });
    } else {
      recommendations.push({
        type: 'expand_requested',
        priority: 500 + item.count,
        text: `"${item.product}" was directly requested ${item.count} time${item.count !== 1 ? 's' : ''}; it's stocked in ${item.machinesStocking} machine${item.machinesStocking !== 1 ? 's' : ''} — consider adding it here.`,
      });
    }
  }
  recommendations.sort((a, b) => b.priority - a.priority);
  // Rollout switch (Q02): NEXT_PUBLIC_RECOMMENDATIONS=0 hides the suggestions; the numbers they come from stay.
  const recommendationsOff = process.env.NEXT_PUBLIC_RECOMMENDATIONS === '0';
  if (recommendationsOff) recommendations.length = 0;

  return {
    config: cfg,
    headline: {
      totalSearches: totalSearchAttempts,
      uniqueSessions,
      machineViews: machineClicks.length,
      directionsClicks: directionsClicks.length, // raw count only — not a conversion metric
      engagement: {
        engaged: engaged.size,
        rate: rate(engaged.size, totalSearchAttempts),
        viewRate: rate(viewed.size, totalSearchAttempts),
        directionsRate: rate(directed.size, totalSearchAttempts),
        mapOnly: [...machineClicks, ...directionsClicks].filter(a => !linkOf(a)).length,
      },
      totalUnmetSearches,
      noResultRate: rate(allNoResults.length, totalSearchAttempts),
      buildingLookups,
      volume,
      estimatedLostRevenue,
      totalRequests,
      explicitDemand,
      combinedReach,
    },
    topSearches,
    unmetProducts,
    recovery,
    alternatives,
    distance,
    affinity,
    topRequests,
    thinlyStocked,
    topBuildings,
    topDirections,
    destinations,
    finds,
    localGap,
    reliability,
    byHour,
    itemBreakdowns,
    recommendations: recommendations.slice(0, 8),
    recommendationsOff,
  };
}

/**
 * Every analytics event since `since`, read in stable pages (timestamp, then id) so a busy period isn't cut off at
 * the API's row limit (B11). Each page starts where the last one ended and reading stops at an empty page, so a
 * server limit lower than `pageSize` can't end it early. Test traffic (?test=1) is left out; a database that
 * predates the flag is read as it is.
 * ponytail: pages in the browser; move to a server-side aggregate if one period ever holds ~100k events.
 */
// G03: where demand for one product came from, by one declared definition at a time.
//   sessions → distinct tabs that searched for it from a building they chose (origin_building; a building filter
//              isn't where someone is)
//   requests → distinct tabs that asked for it at a building
// Demand with no building is counted as unlocated, never spread over buildings. weeks = distinct campus weeks.
// O02: what's growing. A qualifying search is any search that isn't a building lookup, hit or miss, once per
// search id, so a product nobody stocks can still grow. Each product's share per 100 qualifying searches is set
// beside the same window just before, with the raw counts. A product under minGroup in both windows is hidden and
// counted. The comparison is called inadequate when either window is thin, part of the read failed, or a gap of
// maxGapHours with no events of any kind (a launch or an outage) falls inside the two windows.
const DAY_MS = 86400000;
const weekdayFmt = new Intl.DateTimeFormat('en-US', { timeZone: CAMPUS_TZ, weekday: 'short' });
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const campusDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: CAMPUS_TZ });
export const DEMAND_SLICES = {
  all: { label: 'All days and times', test: () => true },
  weekday: { label: 'Weekdays', test: (d) => d >= 1 && d <= 5 },
  weekend: { label: 'Weekends', test: (d) => d === 0 || d === 6 },
  morning: { label: 'Morning (6–11 am)', test: (d, h) => h >= 6 && h < 11 },
  midday: { label: 'Midday (11 am–2 pm)', test: (d, h) => h >= 11 && h < 14 },
  afternoon: { label: 'Afternoon (2–5 pm)', test: (d, h) => h >= 14 && h < 17 },
  evening: { label: 'Evening (5–10 pm)', test: (d, h) => h >= 17 && h < 22 },
  late: { label: 'Late night (10 pm–6 am)', test: (d, h) => h >= 22 || h < 6 },
};
// One inadequate-evidence reason in words, for the dashboard card and the monthly publication.
const shortDay = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: CAMPUS_TZ, month: 'short', day: 'numeric' });
export function explainEvidence(r) {
  if (r.kind === 'incomplete') return 'part of the data failed to load';
  if (r.kind === 'thin') return `${r.window === 'prior' ? 'the period before' : 'this period'} has ${r.count} qualifying searches, under the ${r.min} a comparison needs`;
  return `nothing at all was recorded for ${r.hours} hours, ${shortDay(r.from)} to ${shortDay(r.to)} (a launch or an outage)`;
}
export const EMERGING_DEFAULTS = { minGroup: 5, minQualifying: 30, maxGapHours: 48, limit: 10 };

export function emergingDemand(events, machines, { days, now = Date.now(), slice = 'all', exams = [], incomplete = false, catalog = machines, ...overrides } = {}) {
  const { minGroup, minQualifying, maxGapHours, limit } = { ...EMERGING_DEFAULTS, ...overrides };
  const stock = buildStockIndex(machines, catalog);
  const productKey = productKeyFor(stock);
  const to = now, mid = now - days * DAY_MS, from = now - 2 * days * DAY_MS;
  const inSlice = DEMAND_SLICES[slice].test;
  const qualifying = distinctSearches(events.filter(e => SEARCH_EVENTS.has(e.event_type)))
    .filter(e => {
      if (!e.query || stock.intentFor(e.query).type === 'building' || !productKey(e.query)) return false;
      return inSlice(WEEKDAYS.indexOf(weekdayFmt.format(new Date(e.timestamp))), campusHour(e.timestamp));
    });
  const within = (a, b) => qualifying.filter(e => { const t = Date.parse(e.timestamp); return t >= a && t < b; });
  const cur = tallyBy(within(mid, to), e => productKey(e.query));
  const pri = tallyBy(within(from, mid), e => productKey(e.query));
  const total = (c) => Object.values(c).reduce((a, b) => a + b, 0);
  const curN = total(cur), priN = total(pri);
  const per100 = (k, n) => (n > 0 ? (k / n) * 100 : null);
  let suppressed = 0;
  const all = [];
  for (const product of new Set([...Object.keys(cur), ...Object.keys(pri)])) {
    const c = cur[product] || 0, p = pri[product] || 0;
    if (Math.max(c, p) < minGroup) { suppressed += 1; continue; }
    const currentPer100 = per100(c, curN), priorPer100 = per100(p, priN);
    all.push({
      product, current: c, prior: p, currentPer100, priorPer100, isNew: p === 0,
      change: currentPer100 == null || priorPer100 == null ? null : currentPer100 - priorPer100,
    });
  }
  all.sort((a, b) => (b.change ?? -1e9) - (a.change ?? -1e9) || b.current - a.current || a.product.localeCompare(b.product));

  const reasons = [];
  if (incomplete) reasons.push({ kind: 'incomplete' });
  if (priN < minQualifying) reasons.push({ kind: 'thin', window: 'prior', count: priN, min: minQualifying });
  if (curN < minQualifying) reasons.push({ kind: 'thin', window: 'current', count: curN, min: minQualifying });
  const marks = [from, ...events.map(e => Date.parse(e.timestamp)).filter(t => t >= from && t < to).sort((a, b) => a - b), to];
  let gap = { ms: 0 };
  for (let i = 1; i < marks.length; i++) if (marks[i] - marks[i - 1] > gap.ms) gap = { ms: marks[i] - marks[i - 1], a: marks[i - 1], b: marks[i] };
  if (gap.ms > maxGapHours * 3600000) {
    reasons.push({ kind: 'gap', from: new Date(gap.a).toISOString(), to: new Date(gap.b).toISOString(), hours: Math.round(gap.ms / 3600000) });
  }

  // Exam periods are campus dates, inclusive; each is noted against the window(s) it touches.
  const span = { prior: [campusDay(from), campusDay(mid - 1)], current: [campusDay(mid), campusDay(to - 1)] };
  const touches = (x, [a, b]) => x.from <= b && x.to >= a;
  const examNotes = exams
    .map(x => ({ ...x, window: touches(x, span.prior) ? (touches(x, span.current) ? 'both' : 'prior') : touches(x, span.current) ? 'current' : null }))
    .filter(x => x.window);

  return {
    days, slice, minGroup, suppressed,
    current: { from: new Date(mid).toISOString(), to: new Date(to).toISOString(), qualifying: curN },
    prior: { from: new Date(from).toISOString(), to: new Date(mid).toISOString(), qualifying: priN },
    items: all.slice(0, limit), listed: all.length,
    evidence: { adequate: reasons.length === 0, reasons },
    exams: examNotes,
  };
}

export const DEMAND_DEFINITIONS = { sessions: 'product-seeking sessions', requests: 'local requests' };

export function placementDemand(events, machines, product, { definition = 'sessions', catalog = machines } = {}) {
  const productKey = productKeyFor(buildStockIndex(machines, catalog));
  const rows = definition === 'requests'
    ? events.filter(e => e.event_type === 'product_requested').map(e => [e, e.building_id || e.desired_building])
    : distinctSearches(events.filter(e => SEARCH_EVENTS.has(e.event_type))).map(e => [e, e.origin_building]);
  const by = new Map();
  const unlocated = new Set();
  for (const [e, place] of rows) {
    if (!e.session_id || productKey(e.query) !== product) continue;
    if (!place) { unlocated.add(e.session_id); continue; }
    const b = by.get(place) || { sessions: new Set(), weeks: new Set() };
    b.sessions.add(e.session_id);
    b.weeks.add(campusWeek(e.timestamp));
    by.set(place, b);
  }
  const buildings = [...by].map(([building, b]) => ({ building, count: b.sessions.size, weeks: b.weeks.size }))
    .sort((a, b) => b.count - a.count || a.building.localeCompare(b.building));
  return { definition, product, buildings, located: buildings.reduce((s, b) => s + b.count, 0), unlocated: unlocated.size };
}

export async function fetchReportEvents(supabase, { since, until, pageSize = 1000, excludeTest = true }) {
  const out = [];
  let skipTest = excludeTest;
  const page = (from) => {
    let q = supabase.from('analytics_events').select('*').gte('timestamp', since);
    if (until) q = q.lt('timestamp', until);
    if (skipTest) q = q.eq('is_test', false);
    return q.order('timestamp').order('id').range(from, from + pageSize - 1);
  };
  // A later page failing keeps what was read, marked incomplete, so a view can say so rather than show nothing.
  for (;;) {
    let r = await page(out.length);
    if (r.error?.code === '42703' && skipTest) { skipTest = false; r = await page(out.length); }
    if (r.error) return { data: out.length ? out : null, error: r.error, incomplete: out.length > 0 };
    if (!r.data?.length) return { data: out, error: null, incomplete: false };
    out.push(...r.data);
  }
}

