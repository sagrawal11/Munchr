// Browser-side tracking helpers (no 'use client' directive: the server route imports LOCATION_OUTCOMES).
// Anonymous per-tab session ID. Storage can be disabled or throw (private mode, blocked cookies,
// sandboxed frames); then the ID lives only for this page load instead of breaking tracking.
let memorySessionId = null;
function getSessionId() {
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

// Why a location request didn't produce a position. Sent in `query` (closed set, validated by
// /api/track) until E01 gives events typed properties.
export const LOCATION_OUTCOMES = ['denied', 'timeout', 'unavailable', 'unsupported', 'unknown'];
export function locationOutcome(error) {
  if (error === 'unsupported') return 'unsupported';
  return { 1: 'denied', 2: 'unavailable', 3: 'timeout' }[error?.code] || 'unknown';
}

function getDeviceType() {
  if (typeof window === 'undefined') return null;
  return window.innerWidth < 768 ? 'mobile' : 'desktop';
}

export async function trackEvent(eventType, props = {}) {
  try {
    const sessionId = getSessionId();
    if (!sessionId) return;
    await fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_type: eventType,
        session_id: sessionId,
        device_type: getDeviceType(),
        ...props,
      }),
    });
  } catch {
    // Never throw — tracking must never break the app
  }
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
  search: (query, normalizedQuery, resultCount, campus, building = null, intent = null) =>
    trackEvent('search_performed', { query, normalized_query: normalizedQuery, result_count: resultCount, campus, building_id: building, ...searchIntentFields(intent) }),

  noResults: (query, campus, intent = null) =>
    trackEvent('no_results_returned', { query, campus, result_count: 0, ...searchIntentFields(intent) }),

  // Fired when a user explicitly picks a product from search suggestions — a
  // cleaner product-intent signal than free-text search (which may be a typo).
  productClicked: (productName, campus = null) =>
    trackEvent('product_clicked', { query: productName, campus }),

  // Once per session — records where the visit came from (e.g. "flyer" via QR, else "direct").
  appOpened: (source) =>
    trackEvent('app_opened', { query: source }),

  machineClicked: (machineId, buildingId, campus) =>
    trackEvent('machine_clicked', { machine_id: machineId, building_id: buildingId, campus }),

  directionsClicked: (machineId, buildingId) =>
    trackEvent('directions_clicked', { machine_id: machineId, building_id: buildingId }),

  // Explicit "I wish this machine had X" request — the strongest demand signal, and the
  // primary capture mechanism for low-traffic sites (offices) via a QR code on the machine.
  productRequested: (query, buildingId = null, machineId = null, campus = null) =>
    trackEvent('product_requested', { query, normalized_query: (query || '').toLowerCase(), building_id: buildingId, machine_id: machineId, campus }),

  categoryFilter: (chipId, campus) =>
    trackEvent('category_filter_used', { query: chipId, campus }),

  campusFilter: (campus) =>
    trackEvent('building_filter_used', { campus }),

  locationEnabled: () =>
    trackEvent('location_permission_enabled'),

  // outcome: one of LOCATION_OUTCOMES (a timeout or missing API is not a denial).
  locationDenied: (outcome = 'unknown') =>
    trackEvent('location_permission_denied', { query: LOCATION_OUTCOMES.includes(outcome) ? outcome : 'unknown' }),
};
