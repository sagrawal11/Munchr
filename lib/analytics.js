// Browser-side tracking helpers (no 'use client' directive: the server route imports LOCATION_OUTCOMES).
import { productId } from './matcher.js';
// Anonymous per-tab session ID. Storage can be disabled or throw (private mode, blocked cookies,
// sandboxed frames); then the ID lives only for this page load instead of breaking tracking.
let memorySessionId = null;
export function getSessionId() {
  if (typeof window === 'undefined') return null;
  try {
    let id = sessionStorage.getItem('munchr_session_id');
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem('munchr_session_id', id);
    }
    return id;
  } catch {
    return (memorySessionId ||= crypto.randomUUID());
  }
}

// Event contract version (docs/analytics-events.md). v1 rows have schema_version null.
export const SCHEMA_VERSION = 2;

// Internal testing: open any page with ?test=1 once and every event from this browser is tagged is_test, which
// reports exclude (E03), and its stock reports never reach public labels. It sticks until ?test=0. Guarded like the
// session id.
export function isTestSession() {
  if (typeof window === 'undefined') return false;
  // The address bar wins on its own, so blocked storage can't turn a QA visit into real traffic.
  const flag = new URLSearchParams(window.location?.search || '').get('test');
  const inUrl = flag !== null && flag !== '0';
  try {
    if (inUrl) localStorage.setItem('munchr_test', '1');
    if (flag === '0') localStorage.removeItem('munchr_test');
    return inUrl || (flag !== '0' && localStorage.getItem('munchr_test') === '1');
  } catch {
    return inUrl;
  }
}

// Coarse distance on the device; coordinates never leave it (E02, P01). Feet bands with 250, 500, 1,000 and
// 2,000 ft as boundaries (H03). Events before 2026-12-18 carry the older metre bands, still accepted so a page
// cached from before keeps reporting; the reports keep them as their own series.
export const DISTANCE_BANDS = ['under_250ft', '250_500ft', '500_1000ft', '1000_2000ft', '2000ft_plus'];
export const METRE_BANDS = ['under_100m', '100_250m', '250_500m', '500m_1km', 'over_1km'];
export function distanceBand(miles) {
  if (!Number.isFinite(miles)) return null;
  const ft = miles * 5280;
  return ft < 250 ? 'under_250ft' : ft < 500 ? '250_500ft' : ft < 1000 ? '500_1000ft' : ft < 2000 ? '1000_2000ft' : '2000ft_plus';
}

export const newId = () => crypto.randomUUID();

// Why a location request didn't produce a position. Sent in `query` (closed set, validated by /api/track).
export const LOCATION_OUTCOMES = ['denied', 'timeout', 'unavailable', 'unsupported', 'unknown'];
export function locationOutcome(error) {
  if (error === 'unsupported') return 'unsupported';
  return { 1: 'denied', 2: 'unavailable', 3: 'timeout' }[error?.code] || 'unknown';
}

function getDeviceType() {
  if (typeof window === 'undefined') return null;
  return window.innerWidth < 768 ? 'mobile' : 'desktop';
}

// POST JSON; never throws. A network error (status 0) or 5xx is retried once with the identical body, so the
// server can deduplicate by the id inside it (E03, C02). Resolves { ok, status, data }.
export async function postJson(url, body, { retryDelayMs = 1000 } = {}) {
  let last = { ok: false, status: 0, data: null };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true });
      let data = null;
      try { data = await res.json?.(); } catch { /* empty or non-JSON body */ }
      last = { ok: !!res.ok, status: res.status, data };
      if (res.ok || res.status < 500) return last;
    } catch {
      last = { ok: false, status: 0, data: null };
    }
    if (attempt === 0) await new Promise(r => setTimeout(r, retryDelayMs));
  }
  return last;
}

// An acknowledged student write (C02): reports, undos and requests. Resolves { ok, status, data }; data holds the
// receipt. Callers keep the submission_id for a retry so the server can return the same receipt.
export const submit = (body, opts) =>
  postJson('/api/submit', JSON.stringify({ session_id: getSessionId(), is_test: isTestSession(), ...body }), opts);

// Never throws: tracking must never break the app. Resolves { ok, status } so callers can check it.
// Rollout switch (Q02): NEXT_PUBLIC_ANALYTICS_V2=0 sends only the original event fields, plus the test flag so
// test traffic stays out of the reports. Reports already read those as legacy events.
export const V1_FIELDS = ['event_type', 'session_id', 'device_type', 'query', 'normalized_query', 'result_count', 'campus',
  'building_id', 'machine_id', 'product_id', 'is_test'];

export async function trackEvent(eventType, props = {}, opts) {
  let body;
  try {
    const sessionId = getSessionId();
    if (!sessionId) return { ok: false, status: 0 };
    let event = {
      event_type: eventType,
      session_id: sessionId,
      device_type: getDeviceType(),
      event_id: newId(),
      schema_version: SCHEMA_VERSION,
      is_test: isTestSession(),
      ...props,
    };
    if (process.env.NEXT_PUBLIC_ANALYTICS_V2 === '0') event = Object.fromEntries(V1_FIELDS.filter(k => k in event).map(k => [k, event[k]]));
    body = JSON.stringify(event);
  } catch {
    return { ok: false, status: 0 };
  }
  const { ok, status } = await postJson('/api/track', body, opts);
  return { ok, status };
}

// Shared once-per-tab guard for every entry flow (student app, /request QR) (E01 app_opened).
// source: a valid ?src slug; 'unknown' for an invalid one; else 'direct' (no referrer) or 'untagged'.
export function trackAppOpenedOnce() {
  try {
    if (sessionStorage.getItem('munchr_opened')) return;
    sessionStorage.setItem('munchr_opened', '1');
  } catch { /* storage blocked: still record this page load */ }
  const params = new URLSearchParams(window.location.search);
  const slug = (v) => (v && /^[a-z0-9_-]{1,40}$/.test(v) ? v : null);
  const src = params.get('src');
  const source = src ? (slug(src) || 'unknown') : (document.referrer ? 'untagged' : 'direct');
  const route = window.location.pathname.toLowerCase();
  return trackEvent('app_opened', {
    query: source,
    campaign: slug(params.get('c')),
    placement: slug(params.get('p')),
    landing_route: /^\/[a-z0-9/_-]{0,60}$/.test(route) ? route : null,
  });
}

// What the search meant when it happened (S03), so reports never have to re-guess from text after
// aliases or the catalog change. IDs are the matcher's stable slugs.
export function searchIntentFields(intent) {
  if (!intent) return {};
  const ids = intent.type === 'building' ? intent.buildingIds
    : intent.type === 'ambiguous' ? (intent.candidates || []).map(c => c.id)
    : intent.productIds;
  return {
    intent_type: intent.type,
    intent_source: intent.source || null,
    intent_ids: (ids || []).slice(0, 40).join(',') || null,
    product_id: intent.primaryProductId || null,
    matcher_version: intent.matcherVersion || null,
  };
}

// Convenience wrappers
export const track = {
  // building = the building of the top/nearest result, giving each search a zone
  // context for building-level demand analysis (null when there's no result).
  // link: { search_id, eligible_count } for searches; { search_id, result_rank, distance_band } for clicks.
  search: (query, normalizedQuery, resultCount, campus, building = null, intent = null, link = {}) =>
    trackEvent('search_performed', { query, normalized_query: normalizedQuery, result_count: resultCount, campus, building_id: building, ...searchIntentFields(intent), ...link }),

  noResults: (query, campus, intent = null, link = {}) =>
    trackEvent('no_results_returned', { query, campus, result_count: 0, eligible_count: 0, ...searchIntentFields(intent), ...link }),

  // Fired when a user explicitly picks a product from search suggestions — a
  // cleaner product-intent signal than free-text search (which may be a typo).
  productClicked: (productName, campus = null, link = {}) =>
    trackEvent('product_clicked', { query: productName, campus, ...link }),

  // Once per session — records where the visit came from (e.g. "flyer" via QR, else "direct").
  machineClicked: (machineId, buildingId, campus, link = {}) =>
    trackEvent('machine_clicked', { machine_id: machineId, building_id: buildingId, campus, ...link }),

  directionsClicked: (machineId, buildingId, link = {}) =>
    trackEvent('directions_clicked', { machine_id: machineId, building_id: buildingId, ...link }),

  // Explicit "I wish this machine had X" request — the strongest demand signal, and the
  // primary capture mechanism for low-traffic sites (offices) via a QR code on the machine.
  categoryFilter: (chipId, campus) =>
    trackEvent('category_filter_used', { query: chipId, campus }),

  // C01 follow-up (E01 "alternatives and follow-up"). The answers themselves are receipts (/api/submit).
  promptShown: (machineId, link = {}) =>
    trackEvent('outcome_prompt_shown', { machine_id: machineId, ...link }),

  promptDismissed: (machineId, link = {}) =>
    trackEvent('outcome_prompt_dismissed', { machine_id: machineId, ...link }),

  alternativeChosen: (machineId, buildingId, link = {}) =>
    trackEvent('alternative_selected', { machine_id: machineId, building_id: buildingId, ...link }),

  // H02: one event per product offered after a miss, at its display rank (1–3). Choosing one is alternativeChosen
  // with the same product fields.
  alternativeShown: (product, machine, rank, link = {}) =>
    trackEvent('alternative_shown', { query: product, product_id: productId(product), machine_id: String(machine.id), building_id: machine.building, result_rank: rank, ...link }),

  campusFilter: (campus, link = {}) =>
    trackEvent('building_filter_used', { campus, ...link }),

  locationEnabled: () =>
    trackEvent('location_permission_enabled'),

  // outcome: one of LOCATION_OUTCOMES (a timeout or missing API is not a denial).
  locationDenied: (outcome = 'unknown') =>
    trackEvent('location_permission_denied', { query: LOCATION_OUTCOMES.includes(outcome) ? outcome : 'unknown' }),
};
