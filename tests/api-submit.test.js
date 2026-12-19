// /api/submit (C02, B05, U03): one acknowledged write with receipts, deduplicated retries, same-session
// supersede and undo, server-side context checks. Runs against an in-memory stand-in for the query builder;
// the same flows are checked against a real local Supabase stack (docs/munchr-progress.md).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { _resetRateLimiter } from '../lib/rateLimit.js';

// ---- in-memory query builder: only the calls the route makes ----
let db;
function table(name) {
  const rows = (db[name] ||= []);
  const filters = [];
  let op = 'select', payload, single = false, limit = Infinity;
  const pick = () => rows.filter(r => filters.every(f => f(r)));
  const run = () => {
    if (db._fail === name) return { data: null, error: { code: '57P01', message: 'terminating connection' } };
    if (op === 'insert') {
      const key = { observations: 'submission_id', product_requests: 'id' }[name];
      if (key && rows.some(r => r[key] === payload[key] || r.id === payload.id)) return { data: null, error: { code: '23505' } };
      rows.push({ received_at: new Date().toISOString(), moderation_state: 'accepted', superseded_by: null, ...payload });
      return { data: null, error: null };
    }
    if (op === 'upsert') {
      if (!rows.some(r => r.event_id === payload.event_id)) rows.push(payload);
      return { data: null, error: null };
    }
    if (op === 'update') { pick().forEach(r => Object.assign(r, payload)); return { data: null, error: null }; }
    const found = pick().slice(0, limit);
    return { data: single ? found[0] ?? null : found, error: null };
  };
  const b = {
    select: () => b,
    eq: (c, v) => (filters.push(r => r[c] === v), b),
    neq: (c, v) => (filters.push(r => r[c] !== v), b),
    is: (c, v) => (filters.push(r => (r[c] ?? null) === v), b),
    gte: (c, v) => (filters.push(r => r[c] >= v), b),
    ilike: (c, v) => (filters.push(r => String(r[c]).toLowerCase() === v.replace(/\\(.)/g, '$1').toLowerCase()), b),
    limit: (n) => ((limit = n), b),
    maybeSingle: () => ((single = true), b),
    insert: (row) => ((op = 'insert'), (payload = row), b),
    upsert: (row) => ((op = 'upsert'), (payload = row), b),
    update: (patch) => ((op = 'update'), (payload = patch), b),
    then: (ok, fail) => Promise.resolve().then(run).then(ok, fail),
  };
  return b;
}
// public_item_evidence: accepted, not superseded, product-level rows only (as in the migration).
const evidenceView = () => (db.observations || [])
  .filter(o => o.moderation_state === 'accepted' && !o.superseded_by && o.product_id != null)
  .map(({ machine_id, product_id, kind, source, observed_at, expires_at, remaining_count }) => ({ machine_id, product_id, kind, source, observed_at, expires_at, remaining_count }));
vi.mock('../lib/supabase', () => ({
  createServerClient: () => ({ from: (name) => (name === 'public_item_evidence' ? ((db._view = evidenceView()), table('_view')) : table(name)) }),
}));

const { POST } = await import('../app/api/submit/route.js');

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const post = async (body, ip = '10.0.0.1') => {
  const res = await POST(new Request('http://localhost/api/submit', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body),
  }));
  return { status: res.status, body: await res.json() };
};
const report = (n, outcome, extra = {}) => post({ type: 'report', submission_id: id(n), session_id: 'tab-a', machine_id: 4, outcome, product: 'Celsius', ...extra });
const live = () => db.observations.filter(o => o.moderation_state === 'accepted' && !o.superseded_by);

beforeEach(() => {
  _resetRateLimiter();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:1');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test');
  vi.stubEnv('MUNCHR_ORG_ID', '');
  db = {
    machines: [
      { id: 4, org_id: 1, building: 'Wilkinson', latitude: 36.0035, longitude: -78.9387 },
      { id: 30, org_id: 1, building: 'Perkins', latitude: 36.0021, longitude: -78.9383 },
      { id: 900, org_id: 2, building: 'Acme HQ', latitude: 40, longitude: -75 },
    ],
    products: [{ id: 7, name: 'Celsius' }, { id: 8, name: 'Diet Coke' }],
    observations: [],
    product_requests: [],
    analytics_events: [],
  };
});

describe('reports: the spec write test', () => {
  it('the same report sent twice after a timeout returns the same receipt and is stored once', async () => {
    const first = await report(1, 'sold_out');
    const retry = await report(1, 'sold_out');
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ receipt: id(1), status: 'recorded', state: 'accepted' });
    expect(retry.body).toMatchObject({ receipt: id(1), status: 'duplicate' });
    expect(db.observations).toHaveLength(1);
    expect(db.analytics_events.filter(e => e.event_type === 'availability_reported')).toHaveLength(1);
    expect(db.observations[0]).toMatchObject({ kind: 'sold_out', source: 'student', session_id: 'tab-a', product_id: 7 });
    expect(Date.parse(db.observations[0].expires_at) - Date.parse(db.observations[0].observed_at)).toBe(2 * 3600_000);
  });

  it('a retry still gets its receipt after the machine leaves the catalog', async () => {
    await report(1, 'found');
    db.machines = [];
    expect((await report(1, 'found')).body).toMatchObject({ receipt: id(1), status: 'duplicate' });
  });

  it('a corrected answer from the same session supersedes the old one; the receipt carries the refreshed evidence', async () => {
    await report(1, 'sold_out');
    const fixed = await report(2, 'found');
    expect(db.observations.find(o => o.id === id(1)).superseded_by).toBe(id(2));
    expect(live()).toHaveLength(1);
    expect(fixed.body.evidence.map(e => e.kind)).toEqual(['sighting']);
  });

  it("another session's report stands on its own", async () => {
    await report(1, 'sold_out');
    await post({ type: 'report', submission_id: id(2), session_id: 'tab-b', machine_id: 4, outcome: 'found', product: 'Celsius' });
    expect(live()).toHaveLength(2);
  });

  it('machine-level reports group by kind, not by product', async () => {
    await report(1, 'payment', { product: undefined, detail: 'card' });
    await report(2, 'cant_get_in', { product: undefined, detail: 'card_entry' });
    expect(live().map(o => [o.kind, o.detail])).toEqual([['payment', 'card'], ['access', 'card_entry']]);
  });
});

describe('undo', () => {
  it('withdraws the report without deleting it, once, and only for the same session', async () => {
    await report(1, 'found');
    expect((await post({ type: 'undo', submission_id: id(1), session_id: 'tab-b' })).status).toBe(404);
    const undone = await post({ type: 'undo', submission_id: id(1), session_id: 'tab-a' });
    expect(undone.body).toMatchObject({ receipt: id(1), status: 'withdrawn', evidence: [] });
    expect(db.observations).toHaveLength(1);
    expect((await post({ type: 'undo', submission_id: id(1), session_id: 'tab-a' })).body.status).toBe('withdrawn');
  });

  it('leaves an undone report as withdrawn, not replaced, when the same tab answers again', async () => {
    await report(1, 'found');
    await post({ type: 'undo', submission_id: id(1), session_id: 'tab-a' });
    await report(2, 'sold_out');
    expect(db.observations.find(o => o.id === id(1))).toMatchObject({ moderation_state: 'withdrawn', superseded_by: null });
  });

  it('refuses after the undo window', async () => {
    await report(1, 'found');
    db.observations[0].received_at = new Date(Date.now() - 31 * 60_000).toISOString();
    expect(await post({ type: 'undo', submission_id: id(1), session_id: 'tab-a' })).toMatchObject({ status: 409, body: { error: 'undo_expired' } });
  });
});

describe('scope and refusals', () => {
  it("never returns someone else's receipt", async () => {
    await report(1, 'found');
    const other = await post({ type: 'report', submission_id: id(1), session_id: 'tab-b', machine_id: 4, outcome: 'found', product: 'Celsius' });
    expect(other).toMatchObject({ status: 409, body: { error: 'conflict' } });
  });

  it("refuses unknown machines and products, and another org's machine once tenancy is on", async () => {
    expect((await report(1, 'found', { machine_id: 99 })).status).toBe(404);
    expect((await report(2, 'found', { product: 'Mystery Soda' })).status).toBe(404);
    vi.stubEnv('MUNCHR_ORG_ID', '1');
    expect((await report(3, 'found', { machine_id: 900 })).status).toBe(404);
    expect(db.observations).toHaveLength(0);
  });

  it('throttles one session, not everyone behind the same address', async () => {
    for (let n = 1; n <= 20; n++) expect((await report(n, 'found')).status).toBe(200);
    expect((await report(21, 'found')).status).toBe(429);
    const neighbour = await post({ type: 'report', submission_id: id(22), session_id: 'tab-b', machine_id: 4, outcome: 'found', product: 'Celsius' });
    expect(neighbour.status).toBe(200);
  });

  it('a database failure is a 500, never a receipt', async () => {
    db._fail = 'observations';
    const res = await report(1, 'found');
    expect(res.status).toBe(500);
    expect(res.body).not.toHaveProperty('receipt');
  });

  it('refuses malformed bodies before touching the database', async () => {
    db._fail = 'machines';
    expect((await post({ type: 'report', submission_id: 'nope', session_id: 'tab-a', machine_id: 4, outcome: 'found', product: 'Celsius' })).status).toBe(400);
    expect((await report(1, 'teleported')).status).toBe(400);
    expect((await report(2, 'payment', { product: undefined, detail: 'card number 4111' })).status).toBe(400);
  });
});

describe('requests (B05, U03)', () => {
  const request = (n, extra = {}) => post({ type: 'request', submission_id: id(n), session_id: 'tab-a', text: 'celsius', ...extra });

  it('records a request with a receipt, once, with the matched product and one analytics row', async () => {
    const first = await request(1, { machine_id: '4' });
    const again = await request(1, { machine_id: '4' });
    expect(first.body).toMatchObject({ receipt: id(1), status: 'recorded' });
    expect(again.body).toMatchObject({ receipt: id(1), status: 'duplicate' });
    expect(db.product_requests).toEqual([expect.objectContaining({ machine_id: 4, building: 'Wilkinson', campus: 'west', product_text: 'celsius', product_id: 'celsius' })]);
    expect(db.product_requests[0].operator_seen_at).toBeUndefined();
    expect(db.analytics_events).toEqual([expect.objectContaining({ event_type: 'product_requested', event_id: id(1), desired_building: 'Wilkinson', schema_version: 2 })]);
  });

  it('sanitizes free text before it is stored', async () => {
    await request(1, { text: '  Takis\u200b  call me 919-555-0134 or me@duke.edu https://x.co  ' });
    expect(db.product_requests[0].product_text).toBe('Takis call me or');
    expect(db.analytics_events[0].query).toBe('Takis call me or');
  });

  it('rejects conflicting context instead of guessing', async () => {
    expect(await request(1, { machine_id: 4, building: 'Perkins' })).toMatchObject({ status: 409, body: { error: 'conflicting_context' } });
    expect(await request(2, { machine_id: 4, campus: 'east' })).toMatchObject({ status: 409 });
    expect(db.product_requests).toHaveLength(0);
  });

  it('allows a building-only or campus-wide request; an unknown building is refused', async () => {
    expect((await request(1, { building: 'Perkins' })).status).toBe(200);
    expect((await request(2, {})).status).toBe(200);
    expect((await request(3, { campus: 'east' })).status).toBe(200);
    expect((await request(4, { building: 'Narnia' })).status).toBe(404);
    expect(db.product_requests.map(r => [r.building, r.campus])).toEqual([['Perkins', null], [null, null], [null, 'east']]);
  });
});

describe('Q02 crowd writes switch', () => {
  it('answers paused and stores nothing while MUNCHR_CROWD_WRITES=0', async () => {
    vi.stubEnv('MUNCHR_CROWD_WRITES', '0');
    const r = await report(901, 'found');
    expect(r).toEqual({ status: 503, body: { error: 'paused' } });
    expect(db.observations || []).toHaveLength(0);
    expect(db.analytics_events || []).toHaveLength(0);
    vi.stubEnv('MUNCHR_CROWD_WRITES', '');
    expect((await report(902, 'found')).status).toBe(200);
  });
});

