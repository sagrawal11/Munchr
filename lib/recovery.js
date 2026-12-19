// H01 search recovery: what a session did in the five minutes after a search with no results. Follow-ups that
// carry the miss's search_id are explicit; anything matched only by time in the same session is inferred. The miss
// itself stays a miss (the no-result rate doesn't change), and its outcome is kept beside it, not in place of it.
//
//   correction   next search is a near spelling of the missed term (or the matcher's own correction)   inferred
//   geographic   campus filter changed on the miss, then a machine viewed or directions               explicit
//   alternative  an offered alternative taken on the miss                                             explicit
//   substitution next search is for something else                                                   inferred
//   request      the product asked for (explicit with the miss's search_id, else inferred)
//   none         nothing seen; the person may still have found something elsewhere
import { normalizeText, editDistance } from './matcher.js';

export const RECOVERY_WINDOW_MS = 5 * 60 * 1000;
export const RECOVERY_KINDS = ['correction', 'geographic', 'alternative', 'substitution', 'request', 'none'];

const SEARCHES = new Set(['search_performed', 'no_results_returned']);
const ACTIONS = { directions_clicked: 'directions', machine_clicked: 'machine_view' };
const when = (e) => Date.parse(e.timestamp);

// The strongest action linked to a search: directions over a machine view.
function outcomeOf(linked) {
  const act = linked.find(e => e.event_type === 'directions_clicked') || linked.find(e => e.event_type === 'machine_clicked');
  return act ? { outcome: ACTIONS[act.event_type], destination: act.building_id || null } : { outcome: 'none', destination: null };
}

const nearSpelling = (a, b) => {
  if (a.length < 4) return false;
  return editDistance(a, b) <= (a.length <= 5 ? 1 : 2);
};

export function searchRecovery(events, { windowMs = RECOVERY_WINDOW_MS } = {}) {
  const bySession = new Map();
  for (const e of events) {
    if (!e.session_id || !Number.isFinite(when(e))) continue;
    if (!bySession.has(e.session_id)) bySession.set(e.session_id, []);
    bySession.get(e.session_id).push(e);
  }
  const items = [];
  for (const list of bySession.values()) {
    list.sort((a, b) => when(a) - when(b) || String(a.id ?? '').localeCompare(String(b.id ?? '')));
    const bySearch = new Map();
    for (const e of list) {
      if (!e.search_id) continue;
      if (!bySearch.has(e.search_id)) bySearch.set(e.search_id, []);
      bySearch.get(e.search_id).push(e);
    }
    const seen = new Set();
    for (const m of list) {
      if (m.event_type !== 'no_results_returned') continue;
      if (m.search_id) { if (seen.has(m.search_id)) continue; seen.add(m.search_id); }
      const t0 = when(m);
      const term = normalizeText(m.query);
      const base = {
        search_id: m.search_id || null, session_id: m.session_id, at: m.timestamp,
        failure: { query: m.query, campus: m.campus ?? null, origin_building: m.origin_building ?? null, local_gap: m.local_gap ?? null },
      };
      const push = (kind, link, extra = {}) => items.push({ ...base, kind, link, followUp: null, outcome: 'none', destination: null, ...extra });

      // Explicit: what happened on this search itself.
      const linked = (m.search_id ? bySearch.get(m.search_id) : []).filter(e => e !== m && !SEARCHES.has(e.event_type));
      if (linked.some(e => e.event_type === 'product_requested')) { push('request', 'explicit', { outcome: 'request' }); continue; }
      const alt = linked.findIndex(e => e.event_type === 'alternative_selected');
      if (alt >= 0) { push('alternative', 'explicit', outcomeOf(linked.slice(alt))); continue; }
      const widened = linked.findIndex(e => e.event_type === 'building_filter_used');
      if (widened >= 0) { push('geographic', 'explicit', outcomeOf(linked.slice(widened))); continue; }

      // Inferred: the same tab within the window, not tied to this search.
      const later = list.filter(e => when(e) > t0 && when(e) - t0 <= windowMs && e.search_id !== m.search_id);
      const next = later.find(e => SEARCHES.has(e.event_type) && normalizeText(e.query) !== term);
      const asked = later.find(e => e.event_type === 'product_requested' && !e.search_id);
      if (asked && (!next || when(asked) <= when(next))) { push('request', 'inferred', { outcome: 'request' }); continue; }
      if (next) {
        const kind = next.intent_source === 'correction' || nearSpelling(term, normalizeText(next.query)) ? 'correction' : 'substitution';
        push(kind, 'inferred', { followUp: next.query, ...outcomeOf(next.search_id ? bySearch.get(next.search_id) : []) });
        continue;
      }
      push('none', null);
    }
  }
  const byKind = Object.fromEntries(RECOVERY_KINDS.map(k => [k, items.filter(i => i.kind === k).length]));
  return {
    misses: items.length,
    sessions: new Set(items.map(i => i.session_id)).size,
    explicit: items.filter(i => i.link === 'explicit').length,
    inferred: items.filter(i => i.link === 'inferred').length,
    byKind,
    items,
  };
}
