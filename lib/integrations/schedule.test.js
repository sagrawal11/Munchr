import { describe, it, expect } from 'vitest';
import { parseConnectors, isDue, pullFeed, runConnector, PullError } from './schedule.js';
import { csvRecords } from './csv.js';
import { resolveStock } from '../stockState.js';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-12T12:00:00Z');

const stock = {
  id: 'fv-stock', orgId: 2, provider: 'csv', mode: 'stock', verified: true, cadenceMinutes: 360, lateAfterMinutes: 720,
  url: 'https://feed.example/stock.csv', secretEnv: 'MUNCHR_SECRET_FV',
  mapping: { machineExternalId: 'Machine ID', latitude: 'Lat', longitude: 'Lng', productName: 'Product', slot: 'Slot', remaining: 'On Hand', observedAt: 'Counted At' },
  options: { timeZone: 'UTC' },
};
// FV-9 has real coordinates, so only the scheduler's own rule keeps it from becoming a new machine.
const FILE = 'Machine ID,Lat,Lng,Product,Slot,On Hand,Counted At\n' +
  'FV-1,36.0011,-78.9411,Celsius,A1,0,2026-12-12 09:00\nFV-1,36.0011,-78.9411,Celsius,A2,3,2026-12-12 09:00\n' +
  'FV-9,36.0031,-78.9391,Sprite,C1,4,2026-12-12 10:00\n';
const existing = [{
  id: 67, name: 'Lobby', building: 'Fictional Hall', org_id: 2, external_id: 'FV-1', source_provider: 'csv',
  machine_inventory: [{ slot: 'A1', status: 'planned', products: { name: 'Celsius' } }, { slot: 'A2', status: 'planned', products: { name: 'Celsius' } }],
}];

// The database's result echoes the batch's held rows first, then its own (as import_batch does).
const echo = (batch) => ({ data: { importId: 41, rowsNew: 1, rowsHeld: batch.held.length, held: batch.held } });

function fakes({ pulls = [{ records: csvRecords(FILE, stock.mapping), digest: 'a'.repeat(64) }], imports = [echo], startId = 7 } = {}) {
  const calls = { pull: 0, imports: [], finished: null, sleeps: [] };
  return {
    calls,
    deps: {
      now: NOW,
      start: async () => startId,
      finish: async (id, outcome) => { calls.finished = { id, ...outcome }; return true; },
      pull: async () => { const p = pulls[Math.min(calls.pull++, pulls.length - 1)]; if (p instanceof Error) throw p; return p; },
      loadMachines: async () => existing,
      importBatch: async (batch) => { calls.imports.push(batch); const r = imports[Math.min(calls.imports.length - 1, imports.length - 1)]; return typeof r === 'function' ? r(batch) : r; },
      sleep: async (ms) => { calls.sleeps.push(ms); },
    },
  };
}

describe('parseConnectors', () => {
  it('no config means no connectors', () => {
    expect(parseConnectors(undefined)).toEqual({ connectors: [], problems: [] });
    expect(parseConnectors('not json').problems).toEqual(['MUNCHR_CONNECTORS is not valid JSON']);
  });

  it('keeps a well-formed connector and names what is wrong with the rest', () => {
    const { connectors, problems } = parseConnectors(JSON.stringify([
      stock,
      { ...stock, id: 'leaky', secretEnv: 'SUPABASE_SERVICE_ROLE_KEY' },
      { ...stock, id: 'plain-http', url: 'http://feed.example/stock.csv' },
      { ...stock, id: 'too-often', cadenceMinutes: 5 },
      { ...stock, id: 'nx-stock', provider: 'nayax' },
      { ...stock, id: 'no-map', mapping: { productName: 'Product' } },
      { ...stock },
      { ...stock, id: 'Bad Id' },
    ]));
    expect(connectors.map(c => c.id)).toEqual(['fv-stock']);
    expect(problems).toEqual([
      'leaky: secretEnv must name a MUNCHR_SECRET_ variable',
      'plain-http: url must be https',
      'too-often: cadenceMinutes must be a whole number of at least 15',
      'nx-stock: Nayax offers assortment or sales',
      'no-map: mapping needs a machine name or ID column and remaining, observedAt',
      'fv-stock: id used twice in org 2',
      'Bad Id: id must be lowercase letters, digits and dashes',
    ]);
  });

  it('allows plain http only to this machine, for local fixtures', () => {
    expect(parseConnectors(JSON.stringify([{ ...stock, url: 'http://127.0.0.1:4010/stock.csv' }])).problems).toEqual([]);
  });
});

describe('isDue', () => {
  it('never runs an unverified connector', () => {
    expect(isDue({ ...stock, verified: false }, null, NOW)).toBe(false);
  });
  it('runs at the permitted cadence and no sooner', () => {
    expect(isDue(stock, null, NOW)).toBe(true);
    expect(isDue(stock, new Date(NOW - 5 * HOUR).toISOString(), NOW)).toBe(false);
    expect(isDue(stock, new Date(NOW - 6 * HOUR).toISOString(), NOW)).toBe(true);
  });
});

describe('pullFeed', () => {
  const env = { MUNCHR_SECRET_FV: 'tok' };
  const respond = (status, body = '') => async (url, opts) => { respond.last = { url, opts }; return new Response(body, { status }); };

  it('fetches the file with its secret, never following a redirect, and digests the bytes', async () => {
    const fetchImpl = respond(200, FILE);
    const got = await pullFeed(stock, { env, fetchImpl });
    expect(respond.last.opts.headers.Authorization).toBe('Bearer tok');
    expect(respond.last.opts.redirect).toBe('error');
    expect(got.records).toHaveLength(3);
    expect(got.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a missing or empty file is not retried; a server error or network failure is', async () => {
    await expect(pullFeed(stock, { env, fetchImpl: respond(404) })).rejects.toMatchObject({ kind: 'missing_file', transient: false });
    await expect(pullFeed(stock, { env, fetchImpl: respond(200, '  ') })).rejects.toMatchObject({ kind: 'missing_file', transient: false });
    await expect(pullFeed(stock, { env, fetchImpl: respond(503) })).rejects.toMatchObject({ transient: true });
    await expect(pullFeed(stock, { env, fetchImpl: async () => { throw new TypeError('fetch failed'); } })).rejects.toMatchObject({ transient: true });
    await expect(pullFeed(stock, { env, fetchImpl: respond(401) })).rejects.toMatchObject({ kind: 'failed', transient: false });
  });

  it('refuses to run without its secret', async () => {
    await expect(pullFeed(stock, { env: {}, fetchImpl: respond(200, FILE) })).rejects.toMatchObject({ transient: false });
  });

  it('treats a Nayax pull with errors as failed and retryable, never as a partial file', async () => {
    const nx = { ...stock, id: 'nx', provider: 'nayax', mode: 'sales', mapping: undefined, url: undefined };
    const fetchImpl = async (url) => new Response(url.includes('/v1/machines?') ? '[]' : '', { status: url.includes('/v1/machines?') ? 503 : 200 });
    await expect(pullFeed(nx, { env, fetchImpl })).rejects.toMatchObject({ transient: true });
  });
});

describe('runConnector', () => {
  it('does nothing while another run of the connector is going (overlap)', async () => {
    const { deps, calls } = fakes({ startId: null });
    expect(await runConnector(stock, deps)).toMatchObject({ status: 'overlap' });
    expect(calls.pull).toBe(0);
    expect(calls.finished).toBeNull();
  });

  it('refuses an unverified connector without starting a run', async () => {
    const { deps, calls } = fakes();
    expect(await runConnector({ ...stock, verified: false }, deps)).toMatchObject({ status: 'not_verified' });
    expect(calls.pull).toBe(0);
  });

  it('imports what it can match by external id, never creates machines, and alerts on the rest', async () => {
    const { deps, calls } = fakes();
    const out = await runConnector(stock, deps);
    const batch = calls.imports[0];
    expect(batch.machines).toEqual([expect.objectContaining({ ref: 'FV-1', machineId: 67 })]);
    expect(batch.rows).toHaveLength(1); // one complete count of both Celsius slots
    expect(batch.held).toEqual([expect.objectContaining({ machine: 'FV-9', reason: 'machine left out' })]);
    expect(out).toMatchObject({ status: 'imported', importId: 41, attempts: 1, newestAt: '2026-12-12T10:00:00.000Z' });
    expect(out.alerts).toEqual([{ kind: 'unmapped', detail: '1 row from machines not matched by ID: FV-9' }]);
    expect(calls.finished).toMatchObject({ id: 7, status: 'imported', importId: 41 });
  });

  it('retries a transient failure with growing waits, and stops after the limit', async () => {
    const flaky = new PullError('transient', 'source 503', true);
    let f = fakes({ pulls: [flaky, flaky, { records: csvRecords(FILE, stock.mapping), digest: 'b'.repeat(64) }] });
    expect(await runConnector(stock, { ...f.deps, maxAttempts: 3, baseDelayMs: 100 })).toMatchObject({ status: 'imported', attempts: 3 });
    expect(f.calls.sleeps).toEqual([100, 200]);

    f = fakes({ pulls: [flaky] });
    const out = await runConnector(stock, { ...f.deps, maxAttempts: 3, baseDelayMs: 100 });
    expect(out).toMatchObject({ status: 'failed', attempts: 3, error: 'source 503' });
    expect(out.alerts).toEqual([{ kind: 'failed', detail: 'source 503' }]);
    expect(f.calls.imports).toHaveLength(0);
    expect(f.calls.finished.status).toBe('failed');
  });

  it('does not retry a missing file, and says so', async () => {
    const f = fakes({ pulls: [new PullError('missing_file', 'no file at the source (404)', false)] });
    const out = await runConnector(stock, { ...f.deps, baseDelayMs: 100 });
    expect(out).toMatchObject({ status: 'failed', attempts: 1 });
    expect(out.alerts).toEqual([{ kind: 'missing_file', detail: 'no file at the source (404)' }]);
    expect(f.calls.sleeps).toEqual([]);
  });

  it('an unchanged file is not a failure, but stale data still raises a late-update alert', async () => {
    const old = 'Machine ID,Lat,Lng,Product,Slot,On Hand,Counted At\nFV-1,36.0011,-78.9411,Celsius,A1,2,2026-12-10 09:00\nFV-1,36.0011,-78.9411,Celsius,A2,1,2026-12-10 09:00\n';
    const f = fakes({ pulls: [{ records: csvRecords(old, stock.mapping), digest: 'c'.repeat(64) }], imports: [{ error: { code: '23505', message: 'replay' } }] });
    const out = await runConnector(stock, f.deps);
    expect(out.status).toBe('unchanged');
    expect(out.alerts).toEqual([{ kind: 'late_update', detail: 'newest record is from Dec 10, 2026, 4:00 AM (Duke time); expected within 12 h' }]);
  });

  it('alerts on rows that changed since they were first imported, and retries a dropped connection', async () => {
    const f = fakes({ imports: [
      { error: { message: 'TypeError: fetch failed' } },
      { data: { importId: 42, rowsNew: 0, rowsHeld: 1, held: [{ row: 2, reason: 'changed since it was first imported' }] } },
    ] });
    const out = await runConnector(stock, { ...f.deps, baseDelayMs: 1 });
    expect(out).toMatchObject({ status: 'imported', attempts: 2, importId: 42 });
    expect(out.alerts).toContainEqual({ kind: 'changed_rows', detail: '1 row changed since it was first imported; held, not applied' });
  });

  it('a validation error from the database fails the run without retrying', async () => {
    const f = fakes({ imports: [{ error: { code: '22023', message: 'a new machine needs real coordinates' } }] });
    const out = await runConnector(stock, { ...f.deps, baseDelayMs: 1 });
    expect(out).toMatchObject({ status: 'failed', attempts: 1, error: 'a new machine needs real coordinates' });
    expect(f.calls.imports).toHaveLength(1);
  });
});

describe('a failing feed never extends a claim', () => {
  it('the last good count keeps its source time and expires on schedule while runs fail', () => {
    // The 09:00 count arrived at 09:20. Every later run failed, so nothing newer was written.
    const evidence = [{ kind: 'count', source: 'import', remaining_count: 3, observed_at: '2026-12-12T09:00:00Z' }];
    expect(resolveStock(evidence, { now: '2026-12-12T12:00:00Z' })).toMatchObject({ state: 'available', asOf: '2026-12-12T09:00:00.000Z' });
    // 24 h interval + 2 h grace from 09:00, not from any run: gone by 11:00 the next day.
    expect(resolveStock(evidence, { now: '2026-12-13T11:01:00Z' }).state).toBe('previously_seen');
  });
});
