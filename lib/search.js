// Student search: resolves intent with the shared matcher (lib/matcher.js), then ranks machines.
// Matching lives in the matcher only; this file adds distance and ordering.
import { resolveIntent, machinesFor, productId } from './matcher.js';
import { calculateDistance } from '../src/utils/distance.js';
import { getMachineCampus } from './campus.js';
import { itemStock, STOCK_RANK } from './stockState.js';
import { FILTERS } from './machineFacts.js';
import { distanceBand } from './analytics.js';

const SEARCH_TYPE = { product: 'product', family: 'product', category: 'product', building: 'location' };

export class VendingMachineSearch {
  constructor(machines) {
    this.machines = machines;
  }

  /**
   * @param {string} searchTerm
   * @param {{latitude:number, longitude:number}|null} userLocation
   * @param {{type:string,id:string}} [pick]  explicit suggestion the student tapped
   * @returns {{ results: Array, searchType: string, intent: object }}
   */
  search(searchTerm, userLocation = null, pick = undefined) {
    const intent = resolveIntent(searchTerm, this.machines, { pick });
    const searchType = SEARCH_TYPE[intent.type] || intent.type; // empty | ambiguous | unknown
    const results = machinesFor(intent, this.machines).map(r => ({
      ...r,
      searchType,
      relevanceScore: searchType === 'location' ? 1 : r.products.length,
    }));
    if (userLocation) {
      results.forEach(r => {
        r.distance = calculateDistance(userLocation.latitude, userLocation.longitude, r.machine.location[0], r.machine.location[1]);
      });
    }
    // Machines with the exact product first (a Diet Dr. Pepper-only machine never outranks Dr. Pepper),
    // then nearest when we know where the student is, else most matching products.
    results.sort((a, b) => (b.exact - a.exact) || (userLocation ? a.distance - b.distance : b.relevanceScore - a.relevanceScore));
    return { results, searchType, intent };
  }
}

/**
 * Everything the student page shows, derived in one place from its inputs, so the map and the list can
 * never disagree and no late callback (location fix, catalog refresh) can restore unfiltered results.
 * @param {{ machines: Array, query: {term:string, pick?:object}|null, campusFilter?: string,
 *           userLocation?: object|null, engine?: VendingMachineSearch, campusOf?: (m)=>string,
 *           now?: number, sort?: 'best'|'nearest'|'recent' }} input
 *   now: the clock stock labels are resolved against (re-derive when it moves)
 *   filters: { ids: FILTERS ids, includeUnknown } (U02) — drop machines that fail; keep unverified ones only when
 *            asked, listing what isn't verified in r.unverified
 *   sort: best = exact matches, then credible stock, then distance (default); nearest = straight-line distance only
 *         (needs a location); recent = newest stock evidence first, never-checked last (U01)
 */
export function deriveView({ machines, query, campusFilter = 'both', userLocation = null, engine, campusOf = getMachineCampus, now = Date.now(), sort = 'best', filters = null }) {
  const inCampus = (m) => campusFilter === 'both' || campusOf(m) === campusFilter;
  // Filters: null = fails, else the labels this machine hasn't been verified for (kept only when asked).
  const active = filters?.ids?.length ? FILTERS.filter(f => filters.ids.includes(f.id)) : [];
  const unverifiedFor = (m) => {
    const answers = active.map(f => [f, f.test(m, now)]);
    if (answers.some(([, a]) => a === false)) return null;
    const unknown = answers.filter(([, a]) => a == null).map(([f]) => f.label);
    return unknown.length && !filters.includeUnknown ? null : unknown;
  };
  if (!query) return { searched: false, results: [], visibleMachines: machines.filter(m => inCampus(m) && unverifiedFor(m)), intent: null, hiddenByCampus: 0 };
  const out = (engine || new VendingMachineSearch(machines)).search(query.term, userLocation, query.pick);
  const inCampusResults = out.results.filter(r => inCampus(r.machine));
  const results = inCampusResults.filter(r => { r.unverified = unverifiedFor(r.machine); return r.unverified !== null; });
  if (out.searchType === 'product') {
    for (const r of results) {
      r.stock = Object.fromEntries(r.products.map(p => [p, itemStock(r.machine, p, now)]));
      r.stockRank = Math.min(...r.products.map(p => STOCK_RANK[r.stock[p].state]));
    }
    // Stable sort: keeps the engine's distance/relevance order within each group.
    results.sort((a, b) => (b.exact - a.exact) || (a.stockRank - b.stockRank));
  }
  if (sort === 'nearest' && userLocation) results.sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  if (sort === 'recent') {
    const last = (r) => Math.max(-Infinity, ...Object.values(r.stock || {}).map(s => (s.asOf ? Date.parse(s.asOf) : -Infinity)));
    results.sort((a, b) => { const x = last(b), y = last(a); return x === y ? 0 : x - y; });
  }
  return {
    searched: true,
    results,
    visibleMachines: results.map(r => r.machine),
    intent: out.intent,
    hiddenByCampus: out.results.length - inCampusResults.length, // matches the campus filter is hiding
    hiddenByFilters: inCampusResults.length - results.length,
  };
}

// Put results back in an earlier order (machine ids), so cards keep their places while labels change within one
// search. Machines that weren't in it go last, in their current order.
export function keepPlaces(results, ids) {
  const pos = new Map(ids.map((id, i) => [id, i]));
  return [...results].sort((a, b) => (pos.get(a.machine.id) ?? pos.size) - (pos.get(b.machine.id) ?? pos.size));
}

/**
 * E04 local gap, recorded with a product search when the person picked where they are. Classified from the whole
 * campus (pass a view derived without campus or personal filters): 'none' = a usable match within NEARBY_M of
 * that building; 'access' = nearby usable matches exist but none are open to anyone; 'distance' = usable matches
 * exist but only further away; 'stockout' = matches exist but none are usable; 'assortment' = nothing carries it.
 * Unknown access counts as usable: no gap is claimed without evidence. The band is to the nearest usable match.
 */
export const NEARBY_M = 250; // the band edge closest to the spec's 1,000 ft
export function localGapFields(view, origin, machines) {
  const type = view.intent?.type;
  const here = origin && machines.find(m => m.building === origin && m.location);
  if (!here || (type !== 'product' && type !== 'family')) return {};
  if (view.results.length === 0) return { local_gap: 'assortment' };
  const usable = view.results.filter(r => !(r.stockRank >= 2))
    .map(r => ({ m: r.machine, miles: calculateDistance(here.location[0], here.location[1], r.machine.location[0], r.machine.location[1]) }));
  if (!usable.length) return { local_gap: 'stockout' };
  const distance_band = distanceBand(Math.min(...usable.map(u => u.miles)));
  const near = usable.filter(u => u.miles * 1609.344 < NEARBY_M);
  if (!near.length) return { local_gap: 'distance', distance_band };
  if (near.every(u => u.m.access && u.m.access !== 'public')) return { local_gap: 'access', distance_band };
  return { local_gap: 'none', distance_band };
}

// H03: the band from a starting point ([lat, lng]) to the nearest usable result (not reported sold out or
// disputed), or null when there's no start or nothing usable. Same "usable" as the local gap above.
// The building a shared location counts toward for demand (privacy page: "Approximate context"). Only when the fix is
// precise and next to a machine building; never the coordinates themselves.
const NEAR_MILES = 0.1; // ~160 m: about one building on campus
const MAX_ACCURACY_M = 100;
export function nearestBuilding(machines, pos) {
  if (!pos || pos.accuracy > MAX_ACCURACY_M) return null;
  let best = null;
  for (const m of machines) {
    if (!m.building || !m.location) continue;
    const miles = calculateDistance(pos.latitude, pos.longitude, m.location[0], m.location[1]);
    if (miles <= NEAR_MILES && (!best || miles < best.miles)) best = { building: m.building, miles };
  }
  return best?.building || null;
}

export function nearestBand(view, from) {
  if (!from) return null;
  const miles = view.results.filter(r => !(r.stockRank >= 2) && r.machine.location)
    .map(r => calculateDistance(from[0], from[1], r.machine.location[0], r.machine.location[1]));
  return miles.length ? distanceBand(Math.min(...miles)) : null;
}

// "Popular right now" on the start screen: product ids from /api/machines (popular_products returns totals only), each
// with the machines in view that carry it, nearest first from a shared location. Ids nothing in view carries drop out.
export function popularPicks(machines, ids, from, max = 5) {
  const out = [];
  for (const id of ids || []) {
    const carrying = machines.filter(m => m.products?.some(p => productId(p) === id));
    if (!carrying.length) continue;
    const list = carrying.map(m => ({ machine: m, miles: from && m.location ? calculateDistance(from.latitude, from.longitude, m.location[0], m.location[1]) : null }));
    if (from) list.sort((a, b) => (a.miles ?? Infinity) - (b.miles ?? Infinity));
    out.push({ id, name: carrying[0].products.find(p => productId(p) === id), machines: list });
    if (out.length === max) break;
  }
  return out;
}
