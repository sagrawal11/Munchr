// Shadow-compare (Q02): run the same data through the legacy and current readers and show what moves, before a
// reader is switched. Used by scripts/shadow-compare.mjs (docs/rollout.md).
import { computeDemandReport } from './demandReport.js';
import { itemStock } from './stockState.js';
import { V1_FIELDS } from './analytics.js';

// The report over events as stored, and over the same events cut to what NEXT_PUBLIC_ANALYTICS_V2=0 would send.
export function compareReports(events, machines) {
  const keep = [...V1_FIELDS, 'id', 'timestamp', 'org_id'];
  const legacy = events.map(e => Object.fromEntries(keep.filter(k => k in e).map(k => [k, e[k]])));
  const [a, b] = [computeDemandReport(events, machines), computeDemandReport(legacy, machines)];
  return [
    ['Searches', r => r.headline.totalSearches],
    ['Sessions', r => r.headline.uniqueSessions],
    ['No-result rate', r => r.headline.noResultRate],
    ['Engagement rate', r => r.headline.engagement.rate],
    ['Confirmed finds', r => r.finds.confirmed],
  ].map(([metric, get]) => ({ metric, current: get(a), legacy: get(b) }));
}

// How each assortment item's state changes between two catalogs (labels off → on), as "from → to" counts.
// ponytail: assortment items only; evidence for an unlisted product isn't compared.
export function compareLabels(before, after, now) {
  const byId = new Map(after.map(m => [m.id, m]));
  const out = {};
  for (const m of before) {
    for (const p of m.products || []) {
      const k = `${itemStock(m, p, now).state} → ${itemStock(byId.get(m.id), p, now).state}`;
      out[k] = (out[k] || 0) + 1;
    }
  }
  return out;
}
