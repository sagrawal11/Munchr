// R01–R02 (spec §19): candidate actions, each tied to a product, a building, the window and a reason, from local
// evidence only (searches made from a chosen building, requests for one). Fixes come first: a term that matches
// no product, or a listed product students found sold out that nobody has checked. Then operations (refill earlier,
// when a verified stockout met searches). Slot changes come last and alone are scored. The score orders
// suggestions within one group scored on the same factors; it is never a probability. A count-only rank sits
// beside it as the baseline, and anything under the review threshold is listed to collect more evidence.
import { resolveIntent, productId, buildingId, normalizeText } from './matcher.js';
import { productKeyer, distinctSearches, reportCoverage, REPORT_DEFAULTS } from './demandReport.js';
import { buildingPoints, placementGain, siteChecks, siteVerdict } from './coverage.js';
import { itemStock } from './stockState.js';
import { NEARBY_M } from './search.js';
import { DISTANCE_BANDS } from './analytics.js';
import { calculateDistance } from '../src/utils/distance.js';
import { CAMPUS_TZ } from './hours.js';

export const MODEL_VERSION = 'rank-v1-2026-12';
export const FACTORS = [
  { id: 'localGap', label: 'Local gap', weight: 30 },
  { id: 'requests', label: 'Local requests', weight: 25 },
  { id: 'coverage', label: 'Additional coverage (buildings newly in reach)', weight: 15 },
  { id: 'distance', label: 'Distance sensitivity', weight: 10 },
  { id: 'trend', label: 'Trend', weight: 10 },
  { id: 'sales', label: 'Comparable sales', weight: 10 },
];
// Every action an operator can decide on (R03). The ranking proposes the first six; the rest are chosen by hand.
export const ACTIONS = {
  fix_spelling: 'Fix a spelling',
  verify_inventory: 'Check the stock',
  refill_earlier: 'Refill earlier',
  add: 'Add the product',
  expand: 'Add it closer',
  investigate_site: 'Look into a new site',
  rotate: 'Rotate a product',
  adjust_slots: 'Adjust slots',
  seasonal_change: 'Schedule a seasonal change',
};
// A starting review threshold, to be validated against outcomes (X01), not a significance test.
export const REVIEW = { sessions: 5, days: 3 };
export const SCENARIO_RATES = [0.05, 0.15, 0.3];
// The same edge the search uses for a local gap (lib/search.js), so "in reach" means one thing everywhere.
export const LIMIT_FT = Math.round(NEARBY_M * 3.28084);

const TOTAL_WEIGHT = FACTORS.reduce((s, f) => s + f.weight, 0);
const day = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: CAMPUS_TZ });
const plural = (n, word) => `${n} ${n === 1 ? word : /(s|x|ch|sh)$/.test(word) ? `${word}es` : `${word}s`}`;

// 100 × the weighted mean of the factors that are available, with the share of the weights they cover.
export function scoreFactors(scaled) {
  const used = FACTORS.filter(f => scaled[f.id] != null);
  const w = used.reduce((s, f) => s + f.weight, 0);
  return {
    score: w ? Math.round((100 * used.reduce((s, f) => s + f.weight * scaled[f.id], 0)) / w) : null,
    coverage: w / TOTAL_WEIGHT,
    used: used.map(f => f.id),
    missing: FACTORS.filter(f => scaled[f.id] == null).map(f => f.id),
  };
}

// Each factor to 0–1 across the cohort (zero included, so a lone positive is 1 and a lone fall is 0).
export function scaleCohort(rows) {
  for (const f of FACTORS) {
    const vals = rows.map(r => r.raw[f.id]).filter(v => v != null);
    const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    for (const r of rows) {
      const v = r.raw[f.id];
      r.scaled[f.id] = v == null ? null : hi === lo ? 0 : (v - lo) / (hi - lo);
    }
  }
  return rows;
}

// How much engagement drops in this band against the nearest band, from the report's distance table (H03). A band
// without enough searches has no rate, so the factor is missing rather than guessed.
export function distanceSensitivity(table, band) {
  const rate = (b) => table?.find(r => r.band === b)?.rate ?? null;
  const near = rate(DISTANCE_BANDS[0]), here = band ? rate(band) : null;
  if (near == null || here == null || near === 0) return null;
  return Math.max(0, (near - here) / near);
}

// Possible gross sales before displacement: sessions × an assumed conversion × price. Hidden without a price.
export function revenueScenarios(sessions, price, rates = SCENARIO_RATES) {
  if (!(price > 0) || !(sessions > 0)) return null;
  return rates.map(rate => ({ rate, amount: Math.round(sessions * rate * price * 100) / 100 }));
}

const mode = (list) => {
  const n = {};
  for (const x of list) n[x] = (n[x] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

export function candidateActions({
  events, machines, catalog = machines, from, until, now = until, limitFt = LIMIT_FT,
  distance = null, trend = null, supply = [], price = REPORT_DEFAULTS.avgVendPrice,
}) {
  const key = productKeyer(machines, catalog);
  const intents = new Map();
  const intentOf = (q) => {
    if (!intents.has(q)) intents.set(q, resolveIntent(q, catalog));
    return intents.get(q);
  };
  const at = (e) => Date.parse(e.timestamp);
  const inWindow = events.filter(e => at(e) >= from && at(e) < until);
  const searches = distinctSearches(inWindow.filter(e => e.event_type === 'search_performed' || e.event_type === 'no_results_returned'));
  const sessionOf = (e) => e.session_id || e.search_id || `${e.timestamp}|${e.query}`;
  const track = (g, e) => {
    g.days.add(day(at(e)));
    g.first = Math.min(g.first, at(e));
    g.last = Math.max(g.last, at(e));
  };

  // A term that matches no product but looks like one, or could mean several: fix the spelling before anything else.
  const terms = new Map();
  // Product demand by (product, building).
  const groups = new Map();
  const group = (product, building) => {
    const k = `${product}|${building}`;
    if (!groups.has(k)) {
      groups.set(k, { product, building, searches: 0, met: 0, unclassified: 0, gap: new Map(), requests: new Set(), bands: [], days: new Set(), first: Infinity, last: -Infinity });
    }
    return groups.get(k);
  };
  let unlocated = 0;
  for (const e of searches) {
    if (!e.query) continue;
    const intent = intentOf(e.query);
    if (intent.type === 'ambiguous' || (intent.type === 'unknown' && intent.corrections?.some(c => c.type === 'product'))) {
      const k = normalizeText(e.query);
      const g = terms.get(k) || { term: e.query.trim(), intent, sessions: new Set(), places: new Set(), days: new Set(), first: Infinity, last: -Infinity };
      g.sessions.add(sessionOf(e));
      if (e.origin_building) g.places.add(e.origin_building);
      track(g, e);
      terms.set(k, g);
      continue;
    }
    // A product the catalog doesn't carry is demand under its own name (the report's key); a misspelled building isn't.
    const named = intent.type === 'product' || intent.type === 'family' || (intent.type === 'unknown' && !intent.corrections?.length);
    if (!named) continue;
    if (!e.origin_building) { unlocated += 1; continue; }
    const g = group(key(e.query), e.origin_building);
    g.searches += 1;
    if (!e.local_gap) g.unclassified += 1;
    else if (e.local_gap === 'none') g.met += 1;
    else {
      g.gap.set(sessionOf(e), e.local_gap);
      if (e.distance_band) g.bands.push(e.distance_band);
      track(g, e);
    }
  }
  for (const e of inWindow.filter(x => x.event_type === 'product_requested')) {
    const place = e.desired_building || e.building_id;
    const product = key(e.query);
    if (!place || !product) continue;
    const g = group(product, place);
    g.requests.add(sessionOf(e));
    track(g, e);
  }

  const located = machines.filter(m => Array.isArray(m.location) && Number.isFinite(m.location[0]) && Number.isFinite(m.location[1]));
  const points = new Map(buildingPoints(machines).map(p => [p.building, p]));
  const ftFrom = (p, m) => calculateDistance(p.lat, p.lng, m.location[0], m.location[1]) * 5280;
  const when = { from: new Date(from).toISOString(), until: new Date(until).toISOString() };
  const out = [];

  for (const g of terms.values()) {
    const options = g.intent.type === 'ambiguous'
      ? g.intent.candidates.map(c => c.value)
      : g.intent.corrections.filter(c => c.type === 'product').map(c => c.value);
    if (!options.length) continue; // an alias to products the catalog no longer has
    out.push({
      id: `fix_spelling:${productId(g.term)}:`, kind: 'fix_spelling', product: options[0] || g.term, term: g.term,
      building: null, places: [...g.places].sort(), ...when,
      sessions: g.sessions.size, days: g.days.size, first: g.first, last: g.last,
      reason: g.intent.type === 'ambiguous'
        ? `"${g.term}" could mean ${options.join(' or ')}, so ${plural(g.sessions.size, 'session')} got a question instead of a result.`
        : `"${g.term}" matches no product; ${plural(g.sessions.size, 'session')} searched it, and it looks like ${options.join(' or ')}.`,
      counter: [], evidence: { searches: g.sessions.size },
      trial: g.intent.type === 'ambiguous'
        ? `Decide which product "${g.term}" should mean, or keep asking, and watch whether those searches end in a choice.`
        : `Add "${g.term}" as a spelling of ${options[0]} and watch whether its searches find results.`,
    });
  }

  for (const g of groups.values()) {
    const gapOnly = [...g.gap.keys()].filter(s => !g.requests.has(s)).length;
    if (gapOnly + g.requests.size === 0) continue; // local evidence or nothing
    const reasons = { distance: 0, access: 0, stockout: 0, assortment: 0 };
    for (const r of g.gap.values()) if (r in reasons) reasons[r] += 1;
    const pt = points.get(g.building) || null;
    const carriers = reportCoverage(g.product, located, catalog).hits.map(h => h.machine)
      .map(m => ({ m, ft: pt ? ftFrom(pt, m) : null }))
      .sort((a, b) => (a.ft ?? Infinity) - (b.ft ?? Infinity));
    const near = pt ? carriers.filter(c => c.ft <= limitFt) : [];
    const nearest = carriers[0] && carriers[0].ft != null
      ? { id: carriers[0].m.id, machine: carriers[0].m.name, building: carriers[0].m.building, ft: Math.round(carriers[0].ft) }
      : null;
    const sessions = new Set([...g.gap.keys(), ...g.requests]).size;
    const c = {
      product: g.product, building: g.building, ...when,
      sessions, days: g.days.size, first: g.first, last: g.last, nearest, carriers: carriers.length,
      evidence: { searches: g.searches, localGap: gapOnly, requests: g.requests.size, reasons, met: g.met, unclassified: g.unclassified },
      counter: [],
    };
    if (g.met) c.counter.push(`${plural(g.met, 'search')} from ${g.building} found it within reach.`);
    if (nearest && nearest.ft <= limitFt) c.counter.push(`${nearest.machine} (${nearest.building}) carries it ${nearest.ft.toLocaleString()} ft away.`);

    // Stockouts near the building come before any new slot: check the evidence, or refill earlier if it was verified.
    if (reasons.stockout && near.length) {
      const verified = supply.filter(r => r.product === g.product && near.some(n => n.m.id === r.machineId) && r.unavailableSearches > 0);
      const target = verified[0] ? near.find(n => n.m.id === verified[0].machineId).m : near[0].m;
      const stock = itemStock(target, g.product, now);
      c.site = { id: target.id, machine: target.name, building: target.building };
      c.stock = stock.state;
      if (verified.length) {
        Object.assign(c, {
          kind: 'refill_earlier',
          reason: `${g.product} ran out at ${target.name} (verified) while ${plural(verified[0].unavailableSearches, 'search')} from ${g.building} asked for it.`,
          trial: `Refill ${g.product} at ${target.name} before it ran out, for four weeks, and compare searches made while it was out with the weeks before.`,
        });
      } else {
        Object.assign(c, {
          kind: 'verify_inventory',
          reason: `${plural(reasons.stockout, 'search')} from ${g.building} found ${g.product} listed nearby but reported out, and no verified check backs that.`,
          trial: `Check ${g.product} at ${target.name} in person and record what's there before changing anything.`,
        });
      }
      c.counter.push(`${target.name}'s current evidence for it: ${stock.state.replace('_', ' ')}.`);
      out.push({ ...c, id: `${c.kind}:${productId(g.product)}:${buildingId(g.building)}` });
      continue;
    }

    // A slot: the best suitable machine in reach of the building that doesn't carry it (its own building first).
    const sites = pt ? located
      .filter(m => (m.products || []).length > 0 && !carriers.some(x => x.m.id === m.id) && ftFrom(pt, m) <= limitFt)
      .map(m => ({ m, checks: siteChecks(m, g.product) }))
      .filter(x => siteVerdict(x.checks).suitable)
      .map(x => ({ ...x, gain: placementGain(machines, g.product, x.m.id, { limitFt }) }))
      .sort((a, b) => (b.m.building === g.building) - (a.m.building === g.building) || b.gain.gain - a.gain.gain || b.gain.savedFt - a.gain.savedFt)
      : [];
    const site = sites[0];
    // Only the evidence there is: searches that found nothing usable, requests, or both.
    const demand = [gapOnly && `${plural(gapOnly, 'session')} from ${g.building} searched for it`, g.requests.size && `${plural(g.requests.size, 'session')} asked for it there`]
      .filter(Boolean).join(' and ');
    if (site) {
      c.kind = carriers.length ? 'expand' : 'add';
      c.site = { id: site.m.id, machine: site.m.name, building: site.m.building, checks: site.checks, open: siteVerdict(site.checks).open };
      c.reason = carriers.length
        ? `No usable ${g.product} within ${limitFt.toLocaleString()} ft of ${g.building}: ${demand}. The nearest is ${nearest ? `${nearest.ft.toLocaleString()} ft away` : 'not located'}.`
        : `Nothing on campus carries ${g.product}; ${demand}.`;
      c.trial = `Add ${g.product} to ${site.m.name} for four weeks and compare the local gap and finds from ${g.building} with the four weeks before${supply.some(r => r.units != null) ? ', and revenue per open day against a comparison machine' : ''}.`;
      const open = siteVerdict(site.checks).open;
      if (open) c.counter.push(`${plural(open, 'site check')} at ${site.m.name} not done or limited (doors, hours, slot, agreement).`);
    } else {
      c.kind = 'investigate_site';
      c.site = null;
      c.reason = pt
        ? `No usable ${g.product} in reach of ${g.building} (${demand}), and no suitable machine within ${limitFt.toLocaleString()} ft can take it.`
        : `${g.building} has no machine; ${demand}.`;
      c.trial = `Visit ${g.building}: doors, hours, power and space for a machine, and who would use it, before proposing a placement.`;
    }
    const comparable = supply.filter(r => r.product === g.product && r.machineId !== c.site?.id && r.units != null && r.inStockHours > 0);
    c.raw = {
      localGap: gapOnly,
      requests: g.requests.size,
      coverage: site ? site.gain.gain : null,
      distance: distanceSensitivity(distance?.all, mode(g.bands)),
      trend: trend?.evidence?.adequate ? (trend.items.find(i => i.product === g.product)?.change ?? null) : null,
      sales: comparable.length ? (comparable.reduce((n, r) => n + r.units, 0) / comparable.reduce((h, r) => h + r.inStockHours, 0)) * 24 : null,
    };
    if (c.raw.trend != null && c.raw.trend < 0) c.counter.push(`Its share of searches fell ${Math.abs(c.raw.trend).toFixed(1)} per 100 against the period before.`);
    c.scaled = {};
    c.scenarios = revenueScenarios(sessions, price);
    out.push({ ...c, id: `${c.kind}:${productId(g.product)}:${buildingId(g.building)}` });
  }

  for (const c of out) c.ready = c.sessions >= REVIEW.sessions && c.days >= REVIEW.days;
  const bySessions = (a, b) => b.sessions - a.sessions || a.product.localeCompare(b.product);
  // Only review-ready slot changes are scored and ranked; a thin one would move the others' scale.
  const slots = out.filter(c => c.raw && c.ready);
  scaleCohort(slots);
  for (const c of slots) Object.assign(c, scoreFactors(c.scaled));
  // The baseline: the same candidates ranked by count of local sessions alone.
  [...slots].sort(bySessions).forEach((c, i) => { c.countRank = i + 1; });

  const ready = out.filter(c => c.ready);
  const groupsOut = new Map();
  for (const c of slots) {
    const k = c.used.join(',');
    if (!groupsOut.has(k)) groupsOut.set(k, { used: c.used, missing: c.missing, coverage: c.coverage, items: [] });
    groupsOut.get(k).items.push(c);
  }
  const slotGroups = [...groupsOut.values()].sort((a, b) => b.coverage - a.coverage);
  for (const s of slotGroups) s.items.sort((a, b) => b.score - a.score || bySessions(a, b));
  return {
    modelVersion: MODEL_VERSION, limitFt, ...when,
    fixes: ready.filter(c => c.kind === 'fix_spelling' || c.kind === 'verify_inventory').sort(bySessions),
    operations: ready.filter(c => c.kind === 'refill_earlier').sort(bySessions),
    slots: slotGroups,
    collect: out.filter(c => !c.ready).sort(bySessions),
    unlocated,
  };
}
