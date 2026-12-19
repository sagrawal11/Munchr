import { createServerClient } from '../../../lib/supabase';
import { rateLimit, clientIp } from '../../../lib/rateLimit';
import { defaultOrgId } from '../../../lib/org';
import { LOCATION_OUTCOMES, DISTANCE_BANDS, METRE_BANDS } from '../../../lib/analytics';
const LOCAL_GAPS = ['none', 'distance', 'access', 'stockout', 'assortment'];
const SHOWN_STATES = ['available', 'previously_seen', 'unknown', 'conflict', 'sold_out'];
import { INTENT_TYPES, INTENT_SOURCES } from '../../../lib/matcher';

// Per-IP cap on the anonymous tracking endpoint. Comfortable for a very active student
// (a search fires 1–2 events) while blocking automated spam. Best-effort per-instance;
// see SECURITY.md for the distributed (Vercel KV / Upstash) upgrade.
const RATE = { limit: 100, windowMs: 60_000 };
// Per-instance backstop: even if an attacker rotates IPs/sessions to dodge the per-IP cap,
// total writes per instance are bounded. Well above legitimate aggregate campus traffic.
const GLOBAL = { limit: 3000, windowMs: 60_000 };

// The /api/track endpoint is the one anonymous-writable surface (students aren't
// authenticated). To limit data-poisoning and oversized-payload abuse we (a) allowlist
// event types and (b) cap every field. Rate limiting is enforced at the edge (see SECURITY.md).
const EVENT_TYPES = new Set([
  'app_opened',
  'search_performed',
  'no_results_returned',
  'product_clicked',
  'machine_clicked',
  'directions_clicked',
  'category_filter_used',
  'building_filter_used',
  'location_permission_enabled',
  'location_permission_denied',
  'outcome_prompt_shown',
  'outcome_prompt_dismissed',
  'alternative_selected',
  'alternative_shown', // H02: one per offered alternative, with its display rank
]);

const MAX = { query: 200, normalized_query: 200, product_id: 100, machine_id: 100, building_id: 200, campus: 20, device_type: 20, session_id: 100 };

// Coerce to a capped string or null — never store more than we asked for.
const str = (v, max) => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null);
// Closed sets and id patterns: anything else is stored as null, never as free text.
const oneOf = (v, list) => (list.includes(v) ? v : null);
const matches = (v, re, max) => (typeof v === 'string' && v.length <= max && re.test(v) ? v : null);
const ID = /^[a-z0-9-]+$/;
const ID_LIST = /^[a-z0-9-]+(,[a-z0-9-]+)*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9_-]{1,40}$/;
const ROUTE = /^\/[a-z0-9/_-]{0,60}$/;
const int = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : null);
// Columns added after the original schema, newest first. If the database predates a group it's dropped and the
// write retried, so a missing new column never costs the older v2 fields.
const LATER_FIELDS = [
  ['shown_state'], // 20261214000300
  ['local_gap'], // 20261214000200
  ['origin_building'], // 20261214000100
  ['intent_type', 'intent_source', 'intent_ids', 'matcher_version', 'event_id', 'schema_version',
    'search_id', 'result_rank', 'distance_band', 'eligible_count', 'desired_building', 'campaign', 'placement',
    'landing_route', 'is_test'],
];
const MISSING_COLUMN = new Set(['PGRST204', '42703', '42P10']);

export async function POST(request) {
  try {
    const perIp = rateLimit(`track:ip:${clientIp(request.headers)}`, RATE);
    const global = rateLimit('track:global', GLOBAL);
    if (!perIp.allowed || !global.allowed) {
      const retryAfter = Math.ceil(Math.max(perIp.retryAfterMs, global.retryAfterMs) / 1000);
      return Response.json(
        { error: 'Rate limit exceeded' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      );
    }

    const body = await request.json();
    const { event_type, session_id } = body;

    if (!EVENT_TYPES.has(event_type)) {
      return Response.json({ error: 'Invalid event_type' }, { status: 400 });
    }
    if (!str(session_id, MAX.session_id)) {
      return Response.json({ error: 'Missing session_id' }, { status: 400 });
    }

    // Location failures carry only a closed outcome, never free text.
    if (event_type === 'location_permission_denied' && !LOCATION_OUTCOMES.includes(body.query)) body.query = 'unknown';

    const rc = Number(body.result_count);
    const result_count = Number.isInteger(rc) && rc >= 0 && rc <= 100000 ? rc : null;

    const supabase = createServerClient();
    const row = {
      event_type,
      session_id: str(session_id, MAX.session_id),
      query: str(body.query, MAX.query),
      normalized_query: str(body.normalized_query, MAX.normalized_query),
      product_id: matches(body.product_id, ID, MAX.product_id),
      machine_id: str(body.machine_id, MAX.machine_id),
      building_id: str(body.building_id, MAX.building_id),
      campus: str(body.campus, MAX.campus),
      result_count,
      device_type: str(body.device_type, MAX.device_type),
      intent_type: oneOf(body.intent_type, INTENT_TYPES),
      intent_source: oneOf(body.intent_source, INTENT_SOURCES),
      intent_ids: matches(body.intent_ids, ID_LIST, 1000),
      matcher_version: matches(body.matcher_version, ID, 40),
      // Contract v2 (E01–E03).
      event_id: matches(body.event_id, UUID, 36),
      schema_version: int(body.schema_version, 1, 99),
      search_id: matches(body.search_id, UUID, 36),
      result_rank: int(body.result_rank, 1, 500),
      distance_band: oneOf(body.distance_band, [...DISTANCE_BANDS, ...METRE_BANDS]),
      eligible_count: int(body.eligible_count, 0, 100000),
      desired_building: str(body.desired_building, MAX.building_id),
      origin_building: str(body.origin_building, MAX.building_id), // where the person said they were (B07)
      local_gap: oneOf(body.local_gap, LOCAL_GAPS), // E04, classified on the device
      shown_state: oneOf(body.shown_state, SHOWN_STATES), // E04 reliability: what the result said before the trip
      campaign: matches(body.campaign, SLUG, 40),
      placement: matches(body.placement, SLUG, 40),
      landing_route: matches(body.landing_route, ROUTE, 61),
      is_test: body.is_test === true,
      timestamp: new Date().toISOString(),
    };
    // Multi-tenant: stamp the deployment's org once cutover is enabled (MUNCHR_ORG_ID set).
    // Omitted entirely when unset, so this is a no-op pre-migration.
    const orgId = defaultOrgId();
    if (orgId != null) row.org_id = orgId;
    // A retried event (same event_id) is stored once; the retry still gets a 200.
    let { error } = await supabase.from('analytics_events').upsert(row, { onConflict: 'event_id', ignoreDuplicates: true });
    // A database without 20261218000100 refuses feet bands: keep the event without its band rather than lose it.
    if (error?.code === '23514' && DISTANCE_BANDS.includes(row.distance_band)) {
      row.distance_band = null;
      ({ error } = await supabase.from('analytics_events').upsert(row, { onConflict: 'event_id', ignoreDuplicates: true }));
    }
    // Deployed before the newer migrations? Keep the event in the original shape rather than lose it.
    for (const group of LATER_FIELDS) {
      if (!MISSING_COLUMN.has(error?.code)) break;
      for (const k of group) delete row[k];
      ({ error } = await supabase.from('analytics_events').insert(row));
    }

    if (error) {
      console.error('Supabase insert error:', error);
      return Response.json({ error: 'Failed to record event' }, { status: 500 });
    }

    return Response.json({ ok: true });
  } catch (err) {
    console.error('Track route error:', err);
    return Response.json({ error: 'Internal server error' }, { status: 500 });
  }
}
