// V01–V02: supply history and demand versus sales, for one org's machines over an explicit window.
//
// History comes only from observations (never the current catalog), using the evidence known by `asOf`, so a
// catalog edit or a late file today can't rewrite last month. Each stretch of time is labelled by what supports it:
//   verified  a count, refill or field check within its lifetime
//   report    a student report within its (shorter) lifetime
//   inferred  between two observations that agree, past the first one's lifetime
//   gap       nothing known: no evidence yet, or the state changed somewhere in between
// A feed that stops leaves a gap; it never becomes zero stock or zero sales.
import { STOCK_DEFAULTS } from './stockState.js';
import { productId } from './matcher.js';

const VERIFIED = new Set(['operator', 'import', 'field_audit']);
const HOUR = 3_600_000;
const t = (v) => (v == null ? null : typeof v === 'number' ? v : Date.parse(v));

function polarity(e) {
  if (e.kind === 'sighting' || e.kind === 'refill') return 1;
  if (e.kind === 'sold_out') return -1;
  if (e.kind === 'count') return e.remaining_count === 0 ? -1 : 1;
  return 0;
}
const stateOf = (e) => (polarity(e) > 0 ? 'in' : 'out');
const lifetime = (e, cfg) => (VERIFIED.has(e.source) ? cfg.verifiedIntervalMs + cfg.verifiedGraceMs
  : polarity(e) > 0 ? cfg.studentSightingMs : cfg.studentSoldOutMs);

// Accepted, current evidence known by asOf, observed before until, oldest first.
function usable(evidence, until, asOf) {
  return evidence
    .filter(e => (e.moderation_state ?? 'accepted') === 'accepted' && !e.superseded_by && e.observed_at != null
      && t(e.received_at ?? e.observed_at) <= asOf && t(e.observed_at) < until)
    .sort((a, b) => t(a.observed_at) - t(b.observed_at));
}

/** V01. One machine and product over [from, until): [{ start, end, state: 'in'|'out'|'unknown', basis }]. */
export function stockTimeline(evidence, { from, until, asOf = until, config } = {}) {
  const cfg = { ...STOCK_DEFAULTS, ...config };
  const pts = usable(evidence, until, asOf).filter(e => polarity(e) !== 0);
  const segs = [];
  const push = (s, e, state, basis) => {
    s = Math.max(s, from); e = Math.min(e, until);
    if (e <= s) return;
    const last = segs.at(-1);
    if (last && last.end === s && last.state === state && last.basis === basis) last.end = e;
    else segs.push({ start: s, end: e, state, basis });
  };
  let covered = from, prev = null;
  pts.forEach((p, i) => {
    const at = t(p.observed_at);
    if (at > covered) {
      const agree = prev && stateOf(prev) === stateOf(p);
      push(covered, at, agree ? stateOf(p) : 'unknown', agree ? 'inferred' : 'gap');
    }
    const next = pts[i + 1] ? t(pts[i + 1].observed_at) : Infinity;
    const end = Math.min(at + lifetime(p, cfg), next);
    push(at, end, stateOf(p), VERIFIED.has(p.source) ? 'verified' : 'report');
    covered = Math.max(covered, end);
    prev = p;
  });
  push(covered, until, 'unknown', 'gap');
  return segs;
}

/**
 * V01. Transitions into zero: from the first observed zero to the next positive, bounded by checks
 * (at least lastZero − start, at most end − lastPositive). Flags unresolved starts, ends and gaps.
 */
export function stockouts(evidence, { from, until, asOf = until, config } = {}) {
  const pts = usable(evidence, until, asOf).filter(e => polarity(e) !== 0 && t(e.observed_at) >= from);
  const timeline = stockTimeline(evidence, { from, until, asOf, config });
  const gapIn = (a, b) => timeline.some(s => s.basis === 'gap' && s.start < b && s.end > a);
  const out = [];
  let lastPositive = null, open = null;
  const close = (end) => {
    out.push({ ...open, end, durationMs: end == null ? null : end - open.start, minMs: open.lastZero - open.start,
      maxMs: end == null || open.lastPositive == null ? null : end - open.lastPositive,
      unresolvedStart: open.lastPositive == null, unresolvedEnd: end == null,
      gap: gapIn(open.lastPositive ?? from, end ?? until) });
    open = null;
  };
  for (const p of pts) {
    const at = t(p.observed_at);
    if (polarity(p) < 0) {
      if (open) open.lastZero = at;
      else open = { start: at, lastZero: at, lastPositive, verified: VERIFIED.has(p.source) };
    } else {
      if (open) close(at);
      lastPositive = at;
    }
  }
  if (open) close(null);
  // Same key order everywhere, so results compare and print the same.
  return out.map(({ start, lastZero, end, lastPositive: lp, durationMs, minMs, maxMs, verified, unresolvedStart, unresolvedEnd, gap }) =>
    ({ start, lastZero, end, lastPositive: lp, durationMs, minMs, maxMs, verified, unresolvedStart, unresolvedEnd, gap }));
}

/**
 * V01 unavailable demand. Searches (times) during verified-out stretches; possible ones (a report, an inferred
 * stretch or a gap) kept apart; rate over the searches whose stock state was known.
 */
export function exposure(timeline, searchTimes) {
  const r = { searches: searchTimes.length, known: 0, unavailable: 0, possible: 0, unknown: 0, rate: null };
  for (const at of searchTimes.map(t)) {
    const s = timeline.find(seg => at >= seg.start && at < seg.end);
    if (!s || s.state === 'unknown') { r.unknown += 1; r.possible += 1; continue; }
    r.known += 1;
    if (s.state === 'out') r[s.basis === 'verified' ? 'unavailable' : 'possible'] += 1;
  }
  r.rate = r.known ? r.unavailable / r.known : null;
  return r;
}

/** When the sales feed is known to have reported: each import's first to last sale, merged. */
export function salesCoverage(sales) {
  const byImport = new Map();
  for (const s of sales) {
    const at = t(s.sold_at), k = s.import_id ?? `row:${s.source_row_id}`;
    const w = byImport.get(k);
    byImport.set(k, w ? { from: Math.min(w.from, at), until: Math.max(w.until, at) } : { from: at, until: at });
  }
  const merged = [];
  for (const w of [...byImport.values()].sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && w.from <= last.until) last.until = Math.max(last.until, w.until);
    else merged.push({ ...w });
  }
  return merged;
}
const covers = (coverage, a, b) => coverage.some(w => w.from <= a && w.until >= b);

// Each sale once: an exact replay or an overlapping export carries the same source row.
export function distinctSales(sales) {
  const seen = new Set();
  return sales.filter(s => {
    const k = `${s.source}|${s.source_row_id}`;
    if (s.source_row_id == null) return true;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * V01. From each verified count: add verified refills, apply removals, subtract each valid sale once, and reconcile
 * to the next count. Returns { estimate, since, reconciliations, flags } where flags (for the current stretch) are
 * sales_gap (no sales data for part of it: the estimate is an upper bound, never "no sales"), negative, stale,
 * and no_count.
 */
export function salesAdjustedStock(evidence, sales, { until, asOf = until, coverage = [], staleAfterMs = 48 * HOUR } = {}) {
  const evs = usable(evidence, until, asOf).filter(e => VERIFIED.has(e.source));
  const counts = evs.filter(e => e.kind === 'count' && e.remaining_count != null);
  if (!counts.length) return { estimate: null, since: null, reconciliations: [], flags: ['no_count'] };
  const moves = [
    ...evs.filter(e => e.delta != null && (e.kind === 'refill' || e.kind === 'removal')).map(e => ({ at: t(e.observed_at), n: e.delta })),
    ...distinctSales(sales).filter(s => t(s.sold_at) < until).map(s => ({ at: t(s.sold_at), n: -Number(s.quantity) })),
  ];
  const stretch = (a, b) => moves.filter(m => m.at > a && m.at <= b).reduce((sum, m) => sum + m.n, 0);
  const reconciliations = [];
  let negative = false;
  for (let i = 1; i < counts.length; i++) {
    const a = t(counts[i - 1].observed_at), b = t(counts[i].observed_at);
    const estimated = counts[i - 1].remaining_count + stretch(a, b);
    reconciliations.push({ at: b, estimated, counted: counts[i].remaining_count, variance: counts[i].remaining_count - estimated, salesGap: !covers(coverage, a, b) });
  }
  const last = counts.at(-1), since = t(last.observed_at);
  const estimate = last.remaining_count + stretch(since, until);
  let running = last.remaining_count;
  for (const m of moves.filter(x => x.at > since && x.at <= until).sort((x, y) => x.at - y.at)) {
    running += m.n;
    if (running < 0) negative = true;
  }
  const flags = [];
  if (!covers(coverage, since, until)) flags.push('sales_gap');
  if (negative) flags.push('negative');
  if (until - since > staleAfterMs) flags.push('stale');
  return { estimate, since, reconciliations, flags };
}

/**
 * V02. Demand versus sales per machine and product over [from, until), joined by org (the caller's rows are one
 * org's), machine, product and window. observations / sales carry machine_id and product (name); events are the
 * org's analytics events. Local intent is product searches made from (or asking for) the machine's building. Sales
 * can't be tied to a search session, so they're only ever counted beside it.
 */
export function demandVsSales({ machines, observations, sales, events, from, until, asOf = until, config }) {
  const coverage = salesCoverage(sales);
  const window = until - from;
  const key = (m, p) => `${m}|${p}`;
  const pairs = new Map();
  for (const r of [...observations, ...sales]) if (r.product) pairs.set(key(r.machine_id, r.product), [r.machine_id, r.product]);

  const searches = new Map(); // search id → event, product and family searches only
  for (const e of events) {
    if (!['search_performed', 'no_results_returned'].includes(e.event_type)) continue;
    if (!['product', 'family'].includes(e.intent_type) || !e.intent_ids) continue;
    const at = t(e.timestamp);
    if (at < from || at >= until) continue;
    searches.set(e.search_id ?? `${e.session_id}|${e.timestamp}`, e);
  }

  const rows = [];
  for (const [machineId, product] of pairs.values()) {
    const m = machines.find(x => x.id === machineId);
    if (!m) continue;
    const obs = observations.filter(o => o.machine_id === machineId && o.product === product);
    const sold = distinctSales(sales.filter(s => s.machine_id === machineId && s.product === product && t(s.sold_at) >= from && t(s.sold_at) < until));
    const timeline = stockTimeline(obs, { from, until, asOf, config });
    const hours = (pred) => timeline.filter(pred).reduce((h, s) => h + (s.end - s.start), 0) / HOUR;
    const pid = productId(product);
    const local = [...searches.values()].filter(e => e.intent_ids.split(',').includes(pid)
      && (e.origin_building || e.desired_building) === m.building);
    const ex = exposure(timeline, local.map(e => e.timestamp));
    const revenue = {};
    let revenueLeftOut = 0;
    for (const s of sold) {
      if (s.price == null) continue;
      if (s.identity !== 'transaction' || !s.currency || !s.price_basis) { revenueLeftOut += 1; continue; }
      revenue[s.currency] = (revenue[s.currency] || 0) + (s.price_basis === 'unit' ? s.price * s.quantity : Number(s.price));
    }
    const covered = coverage.reduce((ms, w) => ms + Math.max(0, Math.min(w.until, until) - Math.max(w.from, from)), 0);
    rows.push({
      machineId, machine: m.name, building: m.building, product,
      units: coverage.length ? sold.reduce((n, s) => n + Number(s.quantity), 0) : null,
      revenue: Object.entries(revenue).map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })),
      revenueLeftOut,
      salesCoverage: window > 0 ? covered / window : 0,
      localSearches: local.length, unavailableSearches: ex.unavailable, possibleSearches: ex.possible, unavailableRate: ex.rate,
      inStockHours: hours(s => s.state === 'in'), knownHours: hours(s => s.state !== 'unknown'), gapHours: hours(s => s.state === 'unknown'),
      refills: obs.filter(o => o.kind === 'refill' && VERIFIED.has(o.source) && t(o.observed_at) >= from && t(o.observed_at) < until).length,
      stockouts: stockouts(obs, { from, until, asOf, config }).length,
    });
  }
  return rows.sort((a, b) => b.localSearches - a.localSearches || a.building.localeCompare(b.building) || a.product.localeCompare(b.product));
}

// Evidence from just before a window can still cover its start.
export const LOOKBACK_MS = STOCK_DEFAULTS.verifiedIntervalMs + STOCK_DEFAULTS.verifiedGraceMs;
const iso = (ms) => new Date(ms).toISOString();
const flat = (rows) => rows.map(({ products, ...r }) => ({ ...r, product: products?.name }));

// Every row, a page at a time until an empty page (the server may return fewer rows than asked for).
export async function readAll(build, pageSize = 1000) {
  const out = [];
  for (;;) {
    const { data, error } = await build().order('id').range(out.length, out.length + pageSize - 1);
    if (error) return { data: out, error, incomplete: out.length > 0 };
    if (!data.length) return { data: out, error: null };
    out.push(...data);
  }
}

// One org's observations (from LOOKBACK_MS before the window) and sales in the window, product names flattened.
export async function fetchSupplyEvidence(supabase, { orgId, from, until }) {
  const [obs, sales] = await Promise.all([
    readAll(() => supabase.from('observations')
      .select('id,machine_id,kind,source,observed_at,received_at,remaining_count,delta,moderation_state,superseded_by,products(name)')
      .eq('org_id', orgId).gte('observed_at', iso(from - LOOKBACK_MS)).lt('observed_at', iso(until))),
    readAll(() => supabase.from('sales')
      .select('id,machine_id,quantity,price,currency,price_basis,identity,source,source_row_id,import_id,sold_at,products(name)')
      .eq('org_id', orgId).gte('sold_at', iso(from)).lt('sold_at', iso(until))),
  ]);
  return {
    observations: flat(obs.data), sales: flat(sales.data), count: obs.data.length + sales.data.length,
    error: obs.error || sales.error, incomplete: !!(obs.incomplete || sales.incomplete),
  };
}
