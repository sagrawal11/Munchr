// X02–X03 (spec §20): what a trial changed. The baseline and the trial period are each measured at the trial machine
// and at its comparison machine; the adjusted change is the trial's change minus the comparison's. Revenue counts only
// days a sales feed covered, and only sales with a transaction ID, a currency and a price basis. Without that, the
// outcomes are service ones (the local gap at the building, confirmed finds, how many students responded) and no
// revenue is claimed. A comparison like this is sensitive to traffic differences and can't by itself prove causality
// or profit; the case study says so.
import { salesCoverage, distinctSales } from './supply.js';
import { productId } from './matcher.js';
import { campusTimeToUtc } from './hours.js';
import { getProductLabel } from '../src/data/productCategories.js';

const DAY = 86_400_000;
export const METRICS = {
  revenue_per_day: { label: 'Machine revenue per day with sales data', sales: true, money: true },
  units_per_day: { label: 'Units of the added product per day with sales data', sales: true },
  local_gap_rate: { label: 'Share of product searches at the building with no usable option nearby', sales: false, lowerIsBetter: true },
  find_rate: { label: 'Share of student reports at the machine that found the product', sales: false },
};
export const OUTCOMES = { expand: 'Expand', continue: 'Continue', revise: 'Revise', reverse: 'Reverse', inconclusive: 'Inconclusive' };
export const BASELINE_DAYS = 28; // four comparable weeks, when volumes allow
const MIN_SERVICE = 5; // classified searches or reports before a rate is shown
export const CAVEATS = [
  'One comparison machine stands in for everything else that changed on campus; differences in traffic between the two can move the result.',
  'This compares periods. It can’t by itself prove the change caused the difference, or that it made a profit.',
  'Demand the new product took from other products or nearby machines shows in the category and total results, not in its own units.',
];

const t = (v) => (typeof v === 'number' ? v : Date.parse(v));
const nextDay = (d) => new Date(Date.parse(`${d}T12:00:00Z`) + DAY).toISOString().slice(0, 10);
// A campus-date range, both ends included, as [start, end) in ms.
export const dateSpan = (from, to) => [campusTimeToUtc(`${from}T00:00`), campusTimeToUtc(`${nextDay(to)}T00:00`)];

export const adjustedChange = (trial, comparison) =>
  [trial?.before, trial?.after, comparison?.before, comparison?.after].some(v => v == null)
    ? null
    : (trial.after - trial.before) - (comparison.after - comparison.before);

// One machine over [a, b).
export function measure(machine, [a, b], { sales = [], events = [], product, coverage = salesCoverage(sales) }) {
  const days = Math.max(0, (b - a) / DAY);
  const salesDays = coverage.reduce((ms, w) => ms + Math.max(0, Math.min(w.until, b) - Math.max(w.from, a)), 0) / DAY;
  const sold = distinctSales(sales.filter(s => s.machine_id === machine.id && t(s.sold_at) >= a && t(s.sold_at) < b));
  const currencies = new Set();
  let revenue = 0, uncounted = 0;
  const byCategory = {};
  for (const s of sold) {
    if (s.price == null) continue;
    if (s.identity !== 'transaction' || !s.currency || !s.price_basis) { uncounted += 1; continue; }
    const amount = s.price_basis === 'unit' ? s.price * s.quantity : Number(s.price);
    currencies.add(s.currency);
    revenue += amount;
    const label = getProductLabel(s.product || '');
    byCategory[label] = (byCategory[label] || 0) + amount;
  }
  const mixed = currencies.size > 1;
  const covered = salesDays >= 1;
  const units = covered ? sold.filter(s => s.product === product).reduce((n, s) => n + Number(s.quantity), 0) : null;

  const within = (e) => t(e.timestamp) >= a && t(e.timestamp) < b;
  const seen = new Set();
  const searches = events.filter(e => (e.event_type === 'search_performed' || e.event_type === 'no_results_returned')
    && e.origin_building === machine.building && within(e)
    && (!e.search_id || (!seen.has(e.search_id) && seen.add(e.search_id))));
  const classified = searches.filter(e => e.local_gap);
  const gaps = classified.filter(e => e.local_gap !== 'none').length;
  const reports = events.filter(e => e.event_type === 'availability_reported' && String(e.machine_id) === String(machine.id)
    && e.product_id === productId(product) && within(e));
  const found = reports.filter(e => e.query === 'found').length;
  const soldOut = reports.filter(e => e.query === 'sold_out').length;
  const asked = events.filter(e => e.event_type === 'product_requested' && (e.desired_building || e.building_id) === machine.building && within(e));
  const responded = new Set([...searches, ...reports, ...asked].map(e => e.session_id).filter(Boolean)).size;

  return {
    days, salesDays, revenue: covered && !mixed ? Math.round(revenue * 100) / 100 : null,
    currency: currencies.size === 1 ? [...currencies][0] : null, mixed, uncounted, units, byCategory,
    searches: searches.length, classified: classified.length, gaps, found, soldOut, responded,
    value: {
      revenue_per_day: covered && !mixed ? revenue / salesDays : null,
      units_per_day: covered ? units / salesDays : null,
      local_gap_rate: classified.length >= MIN_SERVICE ? gaps / classified.length : null,
      find_rate: found + soldOut >= MIN_SERVICE ? found / (found + soldOut) : null,
    },
  };
}

// What to read for a trial: a week either side of its baseline and trial, never past now. Coverage runs from an
// import's first sale to its last, so reading only the periods themselves would cut every feed at their edges.
export const EVIDENCE_MARGIN_MS = 7 * DAY;
export function evidenceWindow(trial, now) {
  return [dateSpan(trial.baseline_from, trial.baseline_from)[0] - EVIDENCE_MARGIN_MS,
    Math.min(dateSpan(trial.ends_on, trial.ends_on)[1] + EVIDENCE_MARGIN_MS, now)];
}

export function trialResult(trial, { machines, sales = [], events = [], now = Date.now() }) {
  const machine = machines.find(m => m.id === trial.machine_id);
  const comparison = machines.find(m => m.id === trial.comparison_machine_id) || null;
  const before = dateSpan(trial.baseline_from, trial.baseline_to);
  const planned = dateSpan(trial.starts_on, trial.ends_on);
  const during = [planned[0], Math.max(planned[0], Math.min(planned[1], now))];
  const coverage = salesCoverage(sales);
  const opts = { sales, events, product: trial.product_added, coverage };
  const cells = {
    trial: { before: measure(machine, before, opts), during: measure(machine, during, opts) },
    comparison: comparison && { before: measure(comparison, before, opts), during: measure(comparison, during, opts) },
  };
  const metric = METRICS[trial.primary_metric];
  const pick = (c) => c && { before: c.before.value[trial.primary_metric], after: c.during.value[trial.primary_metric] };
  const tv = pick(cells.trial), cv = pick(cells.comparison);
  const change = tv.before == null || tv.after == null ? null : tv.after - tv.before;

  const missing = [];
  const baselineDays = Math.round((before[1] - before[0]) / DAY);
  if (now < planned[0]) missing.push(`The trial starts on ${trial.starts_on}; nothing is measured yet.`);
  else if (now < planned[1]) missing.push(`The trial runs until ${trial.ends_on}; these are results so far.`);
  if (!comparison) missing.push('No comparison machine, so the change isn’t adjusted for what happened elsewhere on campus.');
  if (baselineDays < BASELINE_DAYS) missing.push(`The baseline is ${baselineDays} days; four comparable weeks are better when volumes allow.`);
  for (const [who, m, c] of [['trial', machine, cells.trial], ['comparison', comparison, cells.comparison]]) {
    if (!c) continue;
    for (const [when, cell] of [['baseline', c.before], ['trial period', c.during]]) {
      const where = `${m.name} (${who} machine), ${when}`;
      if (metric.sales && cell.salesDays < cell.days - 0.01) missing.push(`${where}: sales data covers ${cell.salesDays.toFixed(1)} of ${cell.days.toFixed(0)} days.`);
      if (cell.mixed) missing.push(`${where}: sales in more than one currency, so revenue isn’t totalled.`);
      if (cell.uncounted) missing.push(`${where}: ${cell.uncounted} sale${cell.uncounted === 1 ? '' : 's'} without a transaction ID, currency or price basis left out of revenue.`);
      if (!metric.sales && cell.value[trial.primary_metric] == null) missing.push(`${where}: under ${MIN_SERVICE} ${trial.primary_metric === 'find_rate' ? 'reports' : 'classified searches'}, so no rate.`);
    }
  }
  // Revenue is claimed only when every cell is fully covered by sales data.
  const all = [cells.trial.before, cells.trial.during, ...(cells.comparison ? [cells.comparison.before, cells.comparison.during] : [])];
  const revenueClaim = metric.sales && !!comparison && all.every(c => c.salesDays >= c.days - 0.01 && !c.mixed);
  return {
    metric, before, during, planned, running: now < planned[1], baselineDays, cells,
    trial: tv, comparison: cv, change, adjusted: adjustedChange(tv, cv), revenueClaim, missing,
    caveats: [...CAVEATS, ...(metric.sales ? [] : ['Measured without sales: these are service outcomes, and no change in revenue is claimed.'])],
  };
}

// For judging the recommendations: every trial counts, failed and inconclusive ones included.
export function trialTally(trials) {
  const out = { total: trials.length, open: 0, ...Object.fromEntries(Object.keys(OUTCOMES).map(k => [k, 0])) };
  for (const x of trials) out[x.outcome || 'open'] += 1;
  return out;
}
