// POST /api/submit: the one acknowledged write for student reports, undos and product requests (C02, B05, U03).
// Org and time come from the server. The stored row is the receipt and the source of truth; analytics gets one
// row per accepted action, keyed by the submission id. A retry with the same submission id returns the same
// receipt and writes nothing new.
import { createServerClient } from '../../../lib/supabase';
import { rateLimit, clientIp } from '../../../lib/rateLimit';
import { defaultOrgId } from '../../../lib/org';
import { productId } from '../../../lib/matcher';
import { campusFromLocation } from '../../../lib/campus';
import { SCHEMA_VERSION } from '../../../lib/analytics';
import { validateSubmission, REPORT_OUTCOMES, SUBMISSION_WINDOWS } from '../../../lib/submissions';

// Throttled per tab session, not per address: a dorm or library shares one IP (C03). The per-IP and global caps
// only stop floods. Best-effort per instance, like /api/track (see SECURITY.md).
const LIMITS = {
  session: { limit: 20, windowMs: 10 * 60_000 },
  ip: { limit: 300, windowMs: 10 * 60_000 },
  global: { limit: 2000, windowMs: 60_000 },
};
const REPORT_COLS = 'id,session_id,machine_id,product_id,received_at,moderation_state';

const reply = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const must = ({ data, error }) => {
  if (error) throw Object.assign(new Error(error.message || 'database error'), { code: error.code });
  return data;
};
const limited = (results) => {
  const hit = results.filter(r => !r.allowed);
  if (!hit.length) return null;
  const after = Math.ceil(Math.max(...hit.map(r => r.retryAfterMs)) / 1000);
  return reply({ error: 'rate_limited' }, 429, { 'Retry-After': String(after) });
};

export async function POST(request) {
  // Rollout switch (Q02): MUNCHR_CROWD_WRITES=0 pauses reports, undos and requests. Nothing is stored.
  if (process.env.MUNCHR_CROWD_WRITES === '0') return reply({ error: 'paused' }, 503);
  const flood = limited([rateLimit(`submit:ip:${clientIp(request.headers)}`, LIMITS.ip), rateLimit('submit:global', LIMITS.global)]);
  if (flood) return flood;

  let body;
  try { body = await request.json(); } catch { return reply({ error: 'invalid_body' }, 400); }
  const v = validateSubmission(body);
  if (!v.ok) return reply({ error: v.error }, 400);
  const s = v.value;

  const busy = limited([rateLimit(`submit:session:${s.session_id}`, LIMITS.session)]);
  if (busy) return busy;

  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return reply({ error: 'unconfigured' }, 503);
  try {
    const db = createServerClient();
    if (s.type === 'undo') return await undo(db, s);
    if (s.type === 'report') return await report(db, s);
    return await requestProduct(db, s);
  } catch (e) {
    console.error('submit failed:', e.code || e.message);
    return reply({ error: 'server_error' }, 500);
  }
}

// The deployment's org scopes every lookup once tenancy is on; nothing about scope comes from the client.
async function findMachine(db, id) {
  let q = db.from('machines').select('id,building,latitude,longitude').eq('id', id);
  const org = defaultOrgId();
  if (org != null) q = q.eq('org_id', org);
  return must(await q.maybeSingle());
}

const loadReport = async (db, submissionId) =>
  must(await db.from('observations').select(REPORT_COLS).eq('submission_id', submissionId).maybeSingle());

// The receipt, plus the item's refreshed public evidence (the same projection /api/machines serves), so the
// page can re-resolve stock without a reload. Someone else's submission id never returns their receipt.
async function receipt(db, s, row, status) {
  if (row.session_id !== s.session_id) return reply({ error: 'conflict' }, 409);
  const evidence = row.product_id == null ? [] : must(await db.from('public_item_evidence')
    .select('kind,source,observed_at,expires_at,remaining_count')
    .eq('machine_id', row.machine_id).eq('product_id', row.product_id).neq('source', 'backfill'));
  return reply({
    receipt: row.id,
    status,
    state: row.moderation_state,
    received_at: row.received_at,
    undo_until: new Date(Date.parse(row.received_at) + SUBMISSION_WINDOWS.undoMs).toISOString(),
    evidence,
  });
}

// One analytics row per accepted action. The receipt is the source of truth, so a failure here is logged and
// the student still gets their receipt.
async function emit(db, row) {
  const org = defaultOrgId();
  const { error } = await db.from('analytics_events').upsert(
    { ...row, schema_version: SCHEMA_VERSION, timestamp: new Date().toISOString(), ...(org != null && { org_id: org }) },
    { onConflict: 'event_id', ignoreDuplicates: true });
  if (error) console.error('submit: analytics row not written:', error.code);
}

async function report(db, s) {
  const prior = await loadReport(db, s.submission_id);
  if (prior) return receipt(db, s, prior, 'duplicate');

  const machine = await findMachine(db, s.machine_id);
  if (!machine) return reply({ error: 'unknown_machine' }, 404);
  let product = null;
  if (s.product) {
    product = must(await db.from('products').select('id,name').eq('name', s.product).maybeSingle());
    if (!product) return reply({ error: 'unknown_product' }, 404);
  }

  const rule = REPORT_OUTCOMES[s.outcome];
  const now = Date.now();
  const inserted = await db.from('observations').insert({
    id: s.submission_id,
    submission_id: s.submission_id,
    session_id: s.session_id,
    search_id: s.search_id,
    machine_id: machine.id,
    product_id: product?.id ?? null,
    kind: rule.kind,
    source: 'student',
    detail: s.detail,
    // A test session (?test=1) gets its receipt and undo like anyone, but its report never reaches a public label.
    ...(s.is_test && { moderation_state: 'withdrawn' }),
    observed_at: new Date(now).toISOString(),
    expires_at: rule.expiresMs ? new Date(now + rule.expiresMs).toISOString() : null,
  });
  if (inserted.error?.code === '23505') {
    // A concurrent retry got there first, or the id belongs to some other row.
    const again = await loadReport(db, s.submission_id);
    return again ? receipt(db, s, again, 'duplicate') : reply({ error: 'conflict' }, 409);
  }
  must(inserted);

  // C03: one current answer per session, machine and item. The newest replaces this session's older answers
  // within the window, so a correction (or a repeat) never adds a second report.
  let older = db.from('observations').update({ superseded_by: s.submission_id })
    .eq('session_id', s.session_id).eq('machine_id', machine.id).neq('id', s.submission_id).is('superseded_by', null)
    .neq('moderation_state', 'withdrawn') // an undone answer stays undone; only answers that still count get replaced
    .gte('received_at', new Date(now - SUBMISSION_WINDOWS.supersedeMs).toISOString());
  older = product ? older.eq('product_id', product.id) : older.is('product_id', null).eq('kind', rule.kind);
  must(await older);

  await emit(db, {
    event_id: s.submission_id, event_type: 'availability_reported', session_id: s.session_id, query: s.outcome,
    product_id: product ? productId(product.name) : null, machine_id: String(machine.id), building_id: machine.building,
    search_id: s.search_id, is_test: s.is_test,
  });
  return receipt(db, s, await loadReport(db, s.submission_id), 'recorded');
}

async function undo(db, s) {
  const row = await loadReport(db, s.submission_id);
  if (!row || row.session_id !== s.session_id) return reply({ error: 'not_found' }, 404);
  if (row.moderation_state === 'accepted' || row.moderation_state === 'pending') {
    if (Date.now() - Date.parse(row.received_at) > SUBMISSION_WINDOWS.undoMs) return reply({ error: 'undo_expired' }, 409);
    // Kept, not deleted: moderation history stays whole and the row drops out of every count.
    must(await db.from('observations').update({ moderation_state: 'withdrawn' }).eq('id', row.id));
    row.moderation_state = 'withdrawn';
  }
  return receipt(db, s, row, row.moderation_state);
}

const escapeLike = (v) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

async function requestProduct(db, s) {
  const prior = must(await db.from('product_requests').select('id,session_id,received_at').eq('id', s.submission_id).maybeSingle());
  if (prior) {
    return prior.session_id === s.session_id
      ? reply({ receipt: prior.id, status: 'duplicate', received_at: prior.received_at })
      : reply({ error: 'conflict' }, 409);
  }

  // U03: the machine is resolved on the server; a building or campus that contradicts it is refused, not guessed.
  let { building, campus } = s;
  let machine = null;
  if (s.machine_id) {
    machine = await findMachine(db, s.machine_id);
    if (!machine) return reply({ error: 'unknown_machine' }, 404);
    const machineCampus = campusFromLocation([machine.latitude, machine.longitude]);
    if ((building && building !== machine.building) || (campus && machineCampus !== 'unknown' && campus !== machineCampus)) {
      return reply({ error: 'conflicting_context' }, 409);
    }
    building = machine.building;
    if (machineCampus !== 'unknown') campus = machineCampus;
  } else if (building) {
    let q = db.from('machines').select('id').eq('building', building).limit(1);
    if (defaultOrgId() != null) q = q.eq('org_id', defaultOrgId());
    if (!must(await q.maybeSingle())) return reply({ error: 'unknown_building' }, 404);
  }

  const known = must(await db.from('products').select('name').ilike('name', escapeLike(s.text)).limit(1).maybeSingle());
  const now = new Date().toISOString();
  const row = {
    id: s.submission_id, machine_id: machine?.id ?? null, building: building || null, campus: campus || null,
    product_text: s.text, product_id: known ? productId(known.name) : null, session_id: s.session_id,
    search_id: s.search_id, is_test: s.is_test, received_at: now,
  };
  if (!machine && defaultOrgId() != null) row.org_id = defaultOrgId();
  const inserted = await db.from('product_requests').insert(row);
  if (inserted.error?.code === '23505') return requestProduct(db, s); // a concurrent retry won: answer as a duplicate
  must(inserted);

  await emit(db, {
    event_id: s.submission_id, event_type: 'product_requested', session_id: s.session_id, query: s.text,
    normalized_query: s.text.toLowerCase(), product_id: row.product_id, machine_id: machine ? String(machine.id) : null,
    building_id: row.building, desired_building: row.building, campus: row.campus, search_id: s.search_id, is_test: s.is_test,
  });
  return reply({ receipt: s.submission_id, status: 'recorded', received_at: now });
}
