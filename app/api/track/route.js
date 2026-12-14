import { createServerClient } from '../../../lib/supabase';
import { rateLimit, clientIp } from '../../../lib/rateLimit';
import { defaultOrgId } from '../../../lib/org';
import { LOCATION_OUTCOMES } from '../../../lib/analytics';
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
  'product_requested',
  'category_filter_used',
  'building_filter_used',
  'location_permission_enabled',
  'location_permission_denied',
]);

const MAX = { query: 200, normalized_query: 200, product_id: 100, machine_id: 100, building_id: 200, campus: 20, device_type: 20, session_id: 100 };

// Coerce to a capped string or null — never store more than we asked for.
const str = (v, max) => (typeof v === 'string' && v.length > 0 ? v.slice(0, max) : null);
// Closed sets and id patterns: anything else is stored as null, never as free text.
const oneOf = (v, list) => (list.includes(v) ? v : null);
const matches = (v, re, max) => (typeof v === 'string' && v.length <= max && re.test(v) ? v : null);
const ID = /^[a-z0-9-]+$/;
const ID_LIST = /^[a-z0-9-]+(,[a-z0-9-]+)*$/;
const S03_FIELDS = ['intent_type', 'intent_source', 'intent_ids', 'matcher_version'];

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
      timestamp: new Date().toISOString(),
    };
    // Multi-tenant: stamp the deployment's org once cutover is enabled (MUNCHR_ORG_ID set).
    // Omitted entirely when unset, so this is a no-op pre-migration.
    const orgId = defaultOrgId();
    if (orgId != null) row.org_id = orgId;
    let { error } = await supabase.from('analytics_events').insert(row);
    // Deployed before 20261213000200_search_intent.sql? Keep the event rather than lose it.
    if (error?.code === 'PGRST204') {
      for (const k of S03_FIELDS) delete row[k];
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
