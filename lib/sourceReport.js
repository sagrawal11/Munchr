// A02: what each landing source produced. A tab's source is its app_opened event (E01); everything that tab did
// afterwards counts for that source. Tabs with no recorded landing (before E01, or blocked tracking) stay
// unattributed rather than guessed. Copies and display dates come from public/qr/manifest.json, counted only
// inside the report window. A recorded visit can't measure scans that never loaded the page.

const DAY = 86400000;
const dayNum = (d) => (d ? Math.floor(Date.parse(`${d}T00:00:00Z`) / DAY) : null);
const rate = (n, d) => (d > 0 ? n / d : null);

// Each tab's landing source: the first app_opened it sent.
function landingSources(events) {
  const sourceOf = new Map();
  for (const e of events) {
    if (e.event_type === 'app_opened' && e.session_id && !sourceOf.has(e.session_id)) sourceOf.set(e.session_id, e.query || 'unknown');
  }
  return sourceOf;
}

// since / today: campus dates (YYYY-MM-DD) bounding the window, inclusive.
export function computeSourceReport(events, manifest = [], { since, today }) {
  const sourceOf = landingSources(events);

  const rows = {};
  const row = (s) => (rows[s] ||= {
    source: s, landing: new Set(), searching: new Set(), directions: new Set(), withFind: new Set(), requests: 0, responses: 0, finds: 0,
  });
  for (const m of manifest) row(m.src);
  const unattributed = { sessions: new Set(), finds: 0 };

  for (const e of events) {
    const isFind = e.event_type === 'availability_reported' && e.query === 'found';
    const src = sourceOf.get(e.session_id);
    if (!src) {
      if (e.session_id) unattributed.sessions.add(e.session_id);
      if (isFind) unattributed.finds += 1;
      continue;
    }
    const r = row(src);
    r.landing.add(e.session_id);
    if (e.event_type === 'search_performed' || e.event_type === 'no_results_returned') r.searching.add(e.session_id);
    if (e.event_type === 'directions_clicked') r.directions.add(e.session_id);
    if (e.event_type === 'product_requested') r.requests += 1;
    if (e.event_type === 'availability_reported') r.responses += 1;
    if (isFind) { r.finds += 1; r.withFind.add(e.session_id); }
  }

  // Poster-days: each copy counts once per day it was up inside the window. Unknown copies or dates → unknown.
  const [lo, hi] = [dayNum(since), dayNum(today)];
  const display = {};
  for (const m of manifest) {
    const d = (display[m.src] ||= { copies: 0, posterDays: 0, days: new Set(), known: true });
    if (m.copies == null || !m.posted) { d.known = false; continue; }
    d.copies += m.copies;
    const end = Math.min(m.removed ? dayNum(m.removed) : hi, hi);
    for (let day = Math.max(dayNum(m.posted), lo); day <= end; day++) { d.days.add(day); d.posterDays += m.copies; }
  }

  const sources = Object.values(rows).map(r => {
    const d = display[r.source];
    const known = d?.known ? d : null;
    return {
      source: r.source,
      landing: r.landing.size,
      searching: r.searching.size,
      directions: r.directions.size,
      requests: r.requests,
      responses: r.responses,
      finds: r.finds,
      sessionsWithFind: r.withFind.size,
      findRate: rate(r.withFind.size, r.landing.size),
      copies: known ? known.copies : null,
      daysDisplayed: known ? known.days.size : null,
      posterDays: known ? known.posterDays : null,
      findsPerPosterDay: known ? rate(r.finds, known.posterDays) : null,
    };
  }).sort((a, b) => b.landing - a.landing);

  return { sources, unattributed: { sessions: unattributed.sessions.size, finds: unattributed.finds } };
}

/**
 * A04: where one building's searches and requests came from, so a sticker on its machine (which draws its own
 * crowd) isn't read as the building's whole demand. `scopedEvents` is scopeToBuilding(...).events: a tab is
 * local only because it said where it was or asked for that building, never because of the link it opened.
 * Sources with fewer than `minTabs` tabs are folded into one "Smaller sources" row.
 */
export const MIN_GROUP_TABS = 5;
export function sourceMix(allEvents, scopedEvents, minTabs = MIN_GROUP_TABS) {
  const sourceOf = landingSources(allEvents);
  const mix = (types) => {
    const groups = {};
    let total = 0;
    for (const e of scopedEvents) {
      if (!types.includes(e.event_type)) continue;
      const g = (groups[sourceOf.get(e.session_id) || 'not recorded'] ||= { tabs: new Set(), count: 0 });
      g.tabs.add(e.session_id);
      g.count += 1;
      total += 1;
    }
    const rows = [];
    const small = { source: 'Smaller sources', tabs: 0, count: 0 };
    for (const [source, g] of Object.entries(groups)) {
      if (g.tabs.size >= minTabs) rows.push({ source, tabs: g.tabs.size, count: g.count, share: g.count / total });
      else { small.tabs += g.tabs.size; small.count += g.count; }
    }
    rows.sort((a, b) => b.count - a.count);
    if (small.count) rows.push({ ...small, share: small.count / total });
    return rows;
  };
  return { searches: mix(['search_performed', 'no_results_returned']), requests: mix(['product_requested']) };
}

