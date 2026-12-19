// O03: the aggregate CSV of a demand report. It holds the printed report's figures, taken from the same
// computeDemandReport object, one row per figure (section, item, measure, value). Aggregates only: no sessions,
// sources or campaigns. Unresolved terms typed fewer than MIN_TERM times fold into one row, so a one-off piece of
// free text never leaves, and no cell can start a spreadsheet formula.

const MIN_TERM = 3;
const OTHER = `other terms typed under ${MIN_TERM} times`;
const FORMULA = /^[=+\-@\t\r]/;
const cell = (v) => {
  let t = v == null ? '' : String(v);
  if (typeof v === 'string' && FORMULA.test(t)) t = `'${t}`;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const round = (x) => (x == null ? '' : Math.round(x * 10000) / 10000);

// Unresolved terms typed under MIN_TERM times become one 'other' entry. Folding twice changes nothing, so a stored,
// folded snapshot exports exactly as its live report did.
export function foldRareTerms(items) {
  const rare = (i) => i.intentType === 'unknown' && i.count < MIN_TERM;
  const other = items.filter(rare).reduce((sum, i) => sum + i.count, 0);
  const kept = items.filter(i => !rare(i));
  return other ? [...kept, { product: OTHER, count: other, intentType: 'other' }] : kept;
}

// scope: { days, building ('all' or a name), through (ISO time the data was read), complete, events (rows read) }
export function reportCsv(report, { days, building = 'all', through, complete, events }) {
  const rows = [['section', 'item', 'measure', 'value']];
  const add = (section, item, measure, value) => rows.push([section, item, measure, value]);
  const listed = (section, items, measure) => {
    for (const i of foldRareTerms(items)) {
      add(section, i.product, measure, i.count);
      if (i.intentType !== 'other') add(section, i.product, 'machines_stocking', i.machinesStocking);
    }
  };

  add('scope', '', 'period_days', days);
  add('scope', '', 'building', building === 'all' ? 'All locations' : building);
  add('scope', '', 'data_through', through);
  add('scope', '', 'time_zone', 'America/New_York');
  add('scope', '', 'events_read', events);
  add('scope', '', 'complete', complete ? 'yes' : 'no: part of the period failed to load, so every count is low');
  const h = report.headline;
  add('headline', '', 'searches', h.totalSearches);
  add('headline', '', 'sessions_browser_tabs', h.uniqueSessions);
  add('headline', '', 'no_result_searches', h.totalUnmetSearches);
  add('headline', '', 'no_result_rate', round(h.noResultRate));
  add('headline', '', 'requests', h.totalRequests);
  add('headline', '', 'estimated_demand_lost_usd', h.estimatedLostRevenue);
  for (const [kind, count] of Object.entries(h.volume)) add('volume', kind, 'searches', count);
  for (const i of report.topSearches) add('top_searches', i.product, 'searches', i.count);
  listed('unmet', report.unmetProducts, 'no_result_searches');
  listed('requests', report.topRequests, 'requests');
  const one = building !== 'all';
  for (const i of one ? report.destinations : report.topBuildings) add('buildings', i.building, one ? 'views_or_directions' : 'machine_views', i.count);
  for (const i of report.byHour) add('by_hour', i.hour, 'searches', i.count);
  add('assumptions', '', 'avg_vend_price', report.config.avgVendPrice);
  add('assumptions', '', 'conversion_rate', report.config.conversionRate);
  return `${rows.map(r => r.map(cell).join(',')).join('\n')}\n`;
}
