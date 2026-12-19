// O04: the monthly publication. A dated draft of one campus month's aggregates, from the same report layer as the
// dashboard and CSV, stored as an immutable snapshot (report_snapshots) and shared only after a person reviews it.
// It holds no sessions, sources or campaigns, and rare free text is folded before it's stored.
import { computeDemandReport, emergingDemand, explainEvidence } from './demandReport.js';
import { foldRareTerms } from './reportCsv.js';
import { campusTimeToUtc, CAMPUS_TZ } from './hours.js';
import { OUTCOMES } from './trials.js';

const DAY_MS = 86400000;

// 'YYYY-MM' → { from, to, days }: campus midnight on the 1st to campus midnight on the next 1st.
export function monthWindow(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(month || '');
  if (!m) return null;
  const next = Number(m[2]) === 12 ? `${Number(m[1]) + 1}-01` : `${m[1]}-${String(Number(m[2]) + 1).padStart(2, '0')}`;
  const from = campusTimeToUtc(`${month}-01T00:00`), to = campusTimeToUtc(`${next}-01T00:00`);
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), days: Math.round((to - from) / DAY_MS) };
}

// events: the month and the same length of time before it (the comparison's baseline).
export function monthlyPublication(events, machines, { month, generatedAt, complete, eventsRead, exams = [], catalogNote = null, catalog = machines, trials = [] }) {
  const window = monthWindow(month);
  const from = Date.parse(window.from), to = Date.parse(window.to);
  const inMonth = events.filter(e => { const t = Date.parse(e.timestamp); return t >= from && t < to; });
  const r = computeDemandReport(inMonth, machines, { catalog });
  // The exact month, not 30 × 24 hours, so a clock change doesn't move an hour between the two windows.
  const changes = { ...emergingDemand(events, machines, { days: (to - from) / DAY_MS, now: to, exams, incomplete: !complete, catalog }), days: window.days };

  const limitations = [
    ...(complete ? [] : ['Part of the month failed to load, so every count is low.']),
    ...(catalogNote ? [`Catalog: ${catalogNote}`] : []),
    'Searches and requests show interest, not purchases.',
    'A session is one browser tab, not a person. Times are Duke time.',
    ...(changes.evidence.adequate ? [] : [`Changes aren't compared: ${changes.evidence.reasons.map(explainEvidence).join('; ')}.`]),
    ...(r.localGap.unknown === 0 ? [] : r.localGap.searches === 0
      ? ['No product search had a starting building, so local gaps can\'t be counted.']
      : [`${r.localGap.unknown.toLocaleString()} product searches had no starting building, so local gaps count the other ${r.localGap.searches.toLocaleString()}.`]),
    ...(r.headline.volume.legacy > 0 ? [`${r.headline.volume.legacy.toLocaleString()} older searches have no search id and can't be linked to what followed.`] : []),
  ];

  return {
    version: 1,
    month,
    window,
    generatedAt,
    complete,
    eventsRead,
    // What reportCsv reads, so the stored snapshot exports exactly as the live report did.
    report: {
      headline: r.headline,
      topSearches: r.topSearches,
      unmetProducts: foldRareTerms(r.unmetProducts),
      topRequests: foldRareTerms(r.topRequests),
      topBuildings: r.topBuildings,
      byHour: r.byHour,
      config: r.config,
      localGap: r.localGap,
    },
    peakHours: [...r.byHour].filter(h => h.count > 0).sort((a, b) => b.count - a.count || a.hour - b.hour).slice(0, 3),
    changes,
    limitations,
    suggestions: r.recommendations.slice(0, 3).map(x => x.text),
    // Outcomes recorded this month: what was tried where and the decision, not the operator's reason or name.
    trials: {
      recorded: trials.filter(x => x.outcome && Date.parse(x.outcome_at) >= from && Date.parse(x.outcome_at) < to).map(x => ({
        product: x.product_added, machine: catalog.find(m => m.id === x.machine_id)?.name || `Machine ${x.machine_id}`,
        outcome: OUTCOMES[x.outcome], decidedOn: new Date(x.outcome_at).toLocaleDateString('en-CA', { timeZone: CAMPUS_TZ }),
      })),
      note: 'No trial decisions are recorded yet.',
    },
  };
}

export const publicationScope = (pub) => ({ days: pub.window.days, building: 'all', through: pub.window.to, complete: pub.complete, events: pub.eventsRead });
