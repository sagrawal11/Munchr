// Health signals (Q03): what to watch so a broken feed or lost data is noticed before an operator acts on it.
// Computed from stored events and observations on /operator/health; what to do about each is in docs/incidents.md.
// Server errors aren't stored, so request failure shows up here only as lost events; the rest is in the host's logs.
import { computeDemandReport } from './demandReport.js';
import { resolveStock } from './stockState.js';

// [watch above, act above]. Judgment calls for a pilot: tune them once there's a baseline.
export const HEALTH_LIMITS = {
  lostEvents: [0.02, 0.1],
  duplicates: [0.01, 0.05],
  feedAgeHours: [48, 168],
  ingestLagHours: [6, 24],
  heldShare: [0.05, 0.2],
  conflicts: [0.1, 0.25],
  unresolved: [0.15, 0.3],
  fieldContradictions: [0.1, 0.25],
};
export const FEEDS = ['operator', 'import', 'field_audit', 'student'];

const rate = (a, b) => (b ? a / b : null);
const level = (v, [watch, act]) => (v == null ? 'insufficient' : v > act ? 'act' : v > watch ? 'watch' : 'ok');
const RANK = ['insufficient', 'ok', 'watch', 'act'];
const worst = (...ls) => ls.reduce((a, b) => (RANK.indexOf(b) > RANK.indexOf(a) ? b : a), 'insufficient');
const ms = (v) => (v == null ? NaN : Date.parse(v));
const hours = (x) => Math.round((x / 3600e3) * 100) / 100;
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function computeHealth({ events, observations, machines, now }) {
  const L = HEALTH_LIMITS;

  // Lost events: linked actions whose search never arrived (a failed or blocked send). Actions in the data's first
  // hour are skipped, since their search may simply predate the period.
  const isSearch = (e) => e.event_type === 'search_performed' || e.event_type === 'no_results_returned';
  const searchIds = new Set(events.filter(isSearch).map(e => e.search_id).filter(Boolean));
  const from = Math.min(...events.map(e => ms(e.timestamp))) + 3600e3;
  const linked = events.filter(e => e.search_id && !isSearch(e) && ms(e.timestamp) >= from);
  const orphans = linked.filter(e => !searchIds.has(e.search_id)).length;
  const lostRate = rate(orphans, linked.length);

  // Duplicates: the same event from the same tab within two seconds under a different id (fired twice).
  const last = new Map();
  let duplicates = 0;
  for (const e of [...events].sort((a, b) => ms(a.timestamp) - ms(b.timestamp))) {
    const k = [e.session_id, e.event_type, e.search_id, e.machine_id, e.query, e.campus, e.result_count].join('|');
    const prev = last.get(k);
    if (prev && ms(e.timestamp) - ms(prev.timestamp) < 2000 && prev.event_id !== e.event_id) duplicates += 1;
    last.set(k, e);
  }
  const dupRate = rate(duplicates, events.length);

  // Feeds: rows received, hours since the newest, median hours from observed to received, share held for review
  // (outside the assortment or above capacity: the database holds those itself). Students report when they
  // happen to visit, so only their held share counts.
  const live = observations.filter(o => o.source !== 'backfill');
  const feeds = FEEDS.map(source => {
    const rows = live.filter(o => o.source === source);
    const held = rows.filter(o => o.moderation_state === 'pending').length;
    const newest = Math.max(...rows.map(o => ms(o.received_at)));
    const newestHours = rows.length ? hours(now - newest) : null;
    const lagHours = median(rows.map(o => ms(o.received_at) - ms(o.observed_at)).filter(Number.isFinite).map(hours));
    const heldShare = rate(held, rows.length);
    const status = !rows.length ? 'insufficient' : source === 'student' ? level(heldShare, L.heldShare)
      : worst(level(newestHours, L.feedAgeHours), level(lagHours, L.ingestLagHours), level(heldShare, L.heldShare));
    return { source, rows: rows.length, held, heldShare, newestHours, lagHours, status };
  });

  // Conflicts: items whose current public evidence disagrees.
  const groups = new Map();
  for (const o of live) {
    if (o.moderation_state !== 'accepted' || o.superseded_by || o.product_id == null) continue;
    if (o.expires_at && ms(o.expires_at) <= now) continue;
    const k = `${o.machine_id}|${o.product_id}`;
    groups.set(k, [...(groups.get(k) || []), o]);
  }
  const conflicts = [...groups.values()].filter(list => resolveStock(list, { now }).state === 'conflict').length;

  // Field checks (E04 reliability, the independent series): for each product a field check recorded, the label the
  // evidence gave just before it (rebuilt from rows that had arrived by then) against what the auditor saw. Only
  // "available" and "sold out" are claims. ponytail: rows superseded or re-moderated since are judged as they stand
  // now, evidence from before the period isn't loaded, and a feed held with MUNCHR_HELD_SOURCES still counts here.
  const fieldChecks = { checked: 0, claims: 0, agreements: 0, contradictions: 0, noClaim: 0 };
  for (const f of live) {
    if (f.source !== 'field_audit' || !['sighting', 'sold_out', 'not_carried'].includes(f.kind) || f.product_id == null) continue;
    fieldChecks.checked += 1;
    const before = live.filter(o => o.machine_id === f.machine_id && o.product_id === f.product_id && o.moderation_state === 'accepted'
      && !o.superseded_by && ms(o.received_at) < ms(f.received_at));
    const shown = resolveStock(before, { now: ms(f.observed_at) }).state;
    if (shown !== 'available' && shown !== 'sold_out') { fieldChecks.noClaim += 1; continue; }
    fieldChecks.claims += 1;
    fieldChecks[(shown === 'available') === (f.kind === 'sighting') ? 'agreements' : 'contradictions'] += 1;
  }
  fieldChecks.agreementRate = rate(fieldChecks.agreements, fieldChecks.claims);
  fieldChecks.status = level(rate(fieldChecks.contradictions, fieldChecks.claims), L.fieldContradictions);

  // Unresolved: searches the catalog couldn't place as a product, category or building.
  const v = computeDemandReport(events, machines).headline.volume;
  const searches = v.products + v.categories + v.buildings + v.unresolved;

  return {
    lostEvents: { linked: linked.length, orphans, rate: lostRate, status: level(lostRate, L.lostEvents) },
    duplicates: { events: events.length, duplicates, rate: dupRate, status: level(dupRate, L.duplicates) },
    feeds,
    conflicts: { items: groups.size, conflicts, rate: rate(conflicts, groups.size), status: level(rate(conflicts, groups.size), L.conflicts) },
    fieldChecks,
    unresolved: { searches, unresolved: v.unresolved, rate: rate(v.unresolved, searches), status: level(rate(v.unresolved, searches), L.unresolved) },
  };
}
