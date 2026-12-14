// Demand Report computation — the flagship "what students wanted but couldn't find" artifact.
//
// Pure, framework-agnostic functions. Given raw analytics_events (see lib/analytics.js
// for the event shapes) and the machine catalog (src/data/vendingMachines.js), this
// produces the quantified report that leads every operator conversation.
//
import { resolveIntent, machinesFor } from './matcher.js';

// Design note: we deliberately rely on each search event's own `result_count` and the
// explicit `no_results_returned` events to measure unmet demand, rather than re-deriving
// coverage. That keeps the numbers consistent with what students actually experienced.

// Conservative, transparent defaults. These are shown in the report so the figures are
// never a black box. avgVendPrice = typical campus vend price; conversionRate = the
// fraction of unmet searches we assume would have converted to a sale if stocked nearby.
export const REPORT_DEFAULTS = {
  avgVendPrice: 2.0,
  conversionRate: 0.15,
  minSearchesForRec: 3,
  thinStockThreshold: 2, // stocked in this many machines or fewer = "thinly stocked"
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

  const allSearches = events.filter(e => e.event_type === 'search_performed');
  const allNoResults = events.filter(e => e.event_type === 'no_results_returned');
  const searches = allSearches.filter(e => !isBuildingLookup(e));
  const noResults = allNoResults.filter(e => !isBuildingLookup(e));
  const buildingLookups = allSearches.length + allNoResults.length - searches.length - noResults.length;
  const machineClicks = events.filter(e => e.event_type === 'machine_clicked');
  const directionsClicks = events.filter(e => e.event_type === 'directions_clicked');
  const requests = events.filter(e => e.event_type === 'product_requested');

  // --- Headline demand signal ---
  const uniqueSessions = new Set(events.map(e => e.session_id).filter(Boolean)).size;

  // --- Top searched products (demand) ---
  const queryCounts = tallyBy(searches, e => e.query);
  const topSearches = topN(queryCounts, 10, 'product');

  // --- Unmet demand: zero-result searches ---
  // Combine explicit no_results_returned events with searches whose result_count was 0.
  // We treat the explicit no_results_returned stream as authoritative (every zero-result
  // search fires one), so we count from it rather than re-deriving from result_count.
  const zeroResultByQuery = {};
  for (const e of noResults) {
    if (e.query) zeroResultByQuery[e.query] = (zeroResultByQuery[e.query] || 0) + 1;
  }
  const totalUnmetSearches = Object.values(zeroResultByQuery).reduce((a, b) => a + b, 0);
  const unmetProducts = topN(zeroResultByQuery, 10, 'product').map(item => ({
    ...item,
    intentType: stock.intentFor(item.product).type,
    machinesStocking: stock.machineCountForQuery(item.product),
  }));

  // --- Direct requests: explicit "I wish this had X" submissions (strongest signal) ---
  const requestCounts = tallyBy(requests, e => e.query);
  const topRequests = topN(requestCounts, 10, 'product').map(item => ({
    ...item,
    intentType: stock.intentFor(item.product).type,
    machinesStocking: stock.machineCountForQuery(item.product),
  }));
  const totalRequests = requests.length;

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

  // --- Searches by hour of day (timing of demand) — include both streams ---
  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: 0 }));
  for (const e of [...searches, ...noResults, ...requests]) {
    if (!e.timestamp) continue;
    const d = new Date(e.timestamp);
    const h = d.getHours();
    if (h >= 0 && h < 24) byHour[h].count += 1;
  }

  // --- Per-item drilldown: where & when each searched product shows demand ---
  // Building attribution comes from search_performed (each carries the zone of its top result);
  // unmet (no_results_returned) searches have no building to attribute, but still count by hour.
  const itemAgg = {};
  const ensureItem = (q) => {
    if (!itemAgg[q]) {
      itemAgg[q] = { product: q, total: 0, unmet: 0, requested: 0, byBuilding: {}, byHour: Array.from({ length: 24 }, () => 0) };
    }
    return itemAgg[q];
  };
  for (const e of searches) {
    if (!e.query) continue;
    const it = ensureItem(e.query);
    it.total += 1;
    if (e.building_id) it.byBuilding[e.building_id] = (it.byBuilding[e.building_id] || 0) + 1;
    if (e.timestamp) { const hh = new Date(e.timestamp).getHours(); if (hh >= 0 && hh < 24) it.byHour[hh] += 1; }
  }
  for (const e of noResults) {
    if (!e.query) continue;
    const it = ensureItem(e.query);
    it.total += 1;
    it.unmet += 1;
    if (e.timestamp) { const hh = new Date(e.timestamp).getHours(); if (hh >= 0 && hh < 24) it.byHour[hh] += 1; }
  }
  for (const e of requests) {
    if (!e.query) continue;
    const it = ensureItem(e.query);
    it.total += 1;
    it.requested += 1;
    if (e.building_id) it.byBuilding[e.building_id] = (it.byBuilding[e.building_id] || 0) + 1;
    if (e.timestamp) { const hh = new Date(e.timestamp).getHours(); if (hh >= 0 && hh < 24) it.byHour[hh] += 1; }
  }
  const itemBreakdowns = Object.values(itemAgg)
    .sort((a, b) => b.total - a.total)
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

  return {
    config: cfg,
    headline: {
      totalSearches: totalSearchAttempts,
      uniqueSessions,
      machineViews: machineClicks.length,
      directionsClicks: directionsClicks.length, // raw count only — not a conversion metric
      totalUnmetSearches,
      noResultRate: totalSearchAttempts > 0 ? allNoResults.length / totalSearchAttempts : 0,
      buildingLookups,
      estimatedLostRevenue,
      totalRequests,
    },
    topSearches,
    unmetProducts,
    topRequests,
    thinlyStocked,
    topBuildings,
    topDirections,
    byHour,
    itemBreakdowns,
    recommendations: recommendations.slice(0, 8),
  };
}
