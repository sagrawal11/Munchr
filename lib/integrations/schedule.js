// D05: scheduled connector runs. Only verified connectors run, at their permitted cadence, one at a time; a pull
// is retried a bounded number of times; anything a person should look at becomes an alert on the run. A run that
// fails writes nothing, so the last good snapshot stays with its own source time and expires on its own schedule.
//
// Config is MUNCHR_CONNECTORS on the server: a JSON array of
//   { id, orgId, provider: 'csv' | 'nayax', mode, verified, cadenceMinutes, lateAfterMinutes?, secretEnv?,
//     url? (csv), mapping? (csv: field → column), options?: { timeZone, currency, priceBasis, refillBasis },
//     nayaxEnv? }
// A secret is named, never inlined, and only MUNCHR_SECRET_* variables can be named, so a config can't send the
// service key (or any other server secret) to a feed URL.
import { csvRecords, parseWhen, IMPORT_MODES } from './csv.js';
import { loadCatalogFromNayax, nayaxRecords } from './nayax.js';
import { machinesFrom, resolveMachines, buildBatch, sha256Hex } from './commit.js';
import { CAMPUS_TZ } from '../hours.js';

const MIN_CADENCE = 15;
const NAYAX_MODES = ['assortment', 'sales'];
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export class PullError extends Error {
  constructor(kind, message, transient) { super(message); this.kind = kind; this.transient = transient; }
}

function problemWith(c, seen) {
  if (typeof c?.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(c.id)) return 'id must be lowercase letters, digits and dashes';
  if (!Number.isInteger(c.orgId) || c.orgId < 1) return 'orgId must be the organization id';
  if (seen.has(`${c.orgId}|${c.id}`)) return `id used twice in org ${c.orgId}`;
  if (!['csv', 'nayax'].includes(c.provider)) return 'provider must be csv or nayax';
  if (!IMPORT_MODES[c.mode]) return `mode must be one of ${Object.keys(IMPORT_MODES).join(', ')}`;
  if (c.provider === 'nayax' && !NAYAX_MODES.includes(c.mode)) return 'Nayax offers assortment or sales';
  if (!Number.isInteger(c.cadenceMinutes) || c.cadenceMinutes < MIN_CADENCE) return `cadenceMinutes must be a whole number of at least ${MIN_CADENCE}`;
  if (c.lateAfterMinutes != null && !(Number.isInteger(c.lateAfterMinutes) && c.lateAfterMinutes > 0)) return 'lateAfterMinutes must be a whole number of minutes';
  if (c.secretEnv != null && !/^MUNCHR_SECRET_[A-Z0-9_]+$/.test(c.secretEnv)) return 'secretEnv must name a MUNCHR_SECRET_ variable';
  if (c.provider === 'nayax' && !c.secretEnv) return 'Nayax needs secretEnv for its token';
  if (c.mode === 'refill' && !['delta', 'verified'].includes(c.options?.refillBasis)) return 'refill needs options.refillBasis (delta or verified)';
  if (c.provider === 'csv') {
    if (typeof c.url !== 'string' || !(c.url.startsWith('https://') || LOCAL.test(c.url))) return 'url must be https';
    const m = c.mapping || {};
    const missing = IMPORT_MODES[c.mode].fields.filter(f => f.required && f.key !== 'productName' && !m[f.key]).map(f => f.key);
    const needs = [!(m.machineName || m.machineExternalId) && 'a machine name or ID column', !m.productName && 'productName',
      missing.length && missing.join(', ')].filter(Boolean);
    if (needs.length) return `mapping needs ${needs.join(' and ')}`;
  }
  return null;
}

/** Parse MUNCHR_CONNECTORS. Returns the well-formed connectors and one problem line for each other entry. */
export function parseConnectors(json) {
  if (!json || !json.trim()) return { connectors: [], problems: [] };
  let list;
  try { list = JSON.parse(json); } catch { return { connectors: [], problems: ['MUNCHR_CONNECTORS is not valid JSON'] }; }
  if (!Array.isArray(list)) return { connectors: [], problems: ['MUNCHR_CONNECTORS must be a JSON array'] };
  const connectors = [], problems = [], seen = new Set();
  for (const c of list) {
    const problem = problemWith(c, seen);
    if (problem) { problems.push(`${c?.id ?? '?'}: ${problem}`); continue; }
    seen.add(`${c.orgId}|${c.id}`);
    connectors.push({ ...c, verified: c.verified === true });
  }
  return { connectors, problems };
}

/** Due when verified and at least its cadence has passed since its last run started (any outcome). */
export function isDue(c, lastStartedAt, now = Date.now()) {
  if (!c.verified) return false;
  return lastStartedAt == null || now - Date.parse(lastStartedAt) >= c.cadenceMinutes * 60_000;
}

/** Fetch a connector's feed as canonical records plus the digest that identifies this exact pull. */
export async function pullFeed(c, { env = process.env, fetchImpl = fetch } = {}) {
  const secret = c.secretEnv ? env[c.secretEnv] : undefined;
  if (c.secretEnv && !secret) throw new PullError('failed', `${c.secretEnv} is not set`, false);
  let records, digestOf;
  if (c.provider === 'nayax') {
    let catalog;
    try {
      catalog = await loadCatalogFromNayax({ token: secret, env: c.nayaxEnv, includeSales: c.mode === 'sales', fetchImpl });
    } catch (e) {
      throw new PullError('transient', `Nayax: ${e.message}`, true);
    }
    // Any failed request makes the pull incomplete: retry it whole rather than import part of it.
    if (catalog.errors?.length) throw new PullError('transient', `Nayax: ${catalog.errors[0].reason}`, true);
    records = nayaxRecords(catalog, c.mode);
    digestOf = JSON.stringify(records);
  } else {
    let res;
    try {
      res = await fetchImpl(c.url, { headers: secret ? { Authorization: `Bearer ${secret}` } : {}, redirect: 'error', signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      throw new PullError('transient', `couldn't reach the source (${e.message})`, true);
    }
    if (res.status === 404 || res.status === 410) throw new PullError('missing_file', `no file at the source (${res.status})`, false);
    if (res.status === 429 || res.status >= 500) throw new PullError('transient', `source ${res.status}`, true);
    if (!res.ok) throw new PullError('failed', `the source refused the request (${res.status})`, false);
    const text = await res.text();
    if (!text.trim()) throw new PullError('missing_file', 'the file was empty', false);
    records = csvRecords(text, c.mapping);
    digestOf = text;
  }
  if (!records.length) throw new PullError('missing_file', 'the feed had no rows', false);
  return { records, digest: await sha256Hex(digestOf) };
}

// A database error worth retrying: the connection dropped (no code) or the server was briefly unavailable.
const transientDb = (e) => !e.code || /^(08|53|57)/.test(e.code);

function newestTime(records, timeZone) {
  const times = records.flatMap(r => [r.soldAt, r.observedAt].filter(Boolean).map(v => parseWhen(v, timeZone)))
    .filter(Boolean).map(Date.parse);
  return times.length ? Math.max(...times) : null;
}

function heldAlerts(held) {
  const alerts = [];
  const unmapped = held.filter(h => h.reason === 'machine left out');
  const changed = held.filter(h => h.reason === 'changed since it was first imported');
  const other = held.filter(h => !unmapped.includes(h) && !changed.includes(h));
  if (unmapped.length) {
    const refs = [...new Set(unmapped.map(h => h.machine))];
    alerts.push({ kind: 'unmapped', detail: `${plural(unmapped.length, 'row')} from machines not matched by ID: ${refs.slice(0, 5).join(', ')}${refs.length > 5 ? ', …' : ''}` });
  }
  if (changed.length) alerts.push({ kind: 'changed_rows', detail: `${plural(changed.length, 'row')} changed since it was first imported; held, not applied` });
  if (other.length) {
    const reasons = [...new Set(other.map(h => h.reason))];
    alerts.push({ kind: 'held_rows', detail: `${plural(other.length, 'row')} held: ${reasons.slice(0, 3).join('; ')}` });
  }
  return alerts;
}

/**
 * Run one connector once. deps: start(c) → run id or null when one is already running; finish(id, outcome);
 * pull(c) → { records, digest }; loadMachines(c) → the org's machines with their listed slots;
 * importBatch(batch) → { data, error }; sleep(ms); now; maxAttempts; baseDelayMs.
 * Returns { status: 'not_verified' | 'overlap' | 'imported' | 'unchanged' | 'failed', attempts, alerts, importId,
 * newestAt, error }.
 */
export async function runConnector(c, { start, finish, pull, loadMachines, importBatch, now = Date.now(),
  sleep = (ms) => new Promise(r => setTimeout(r, ms)), maxAttempts = 3, baseDelayMs = 2000 }) {
  if (!c.verified) return { status: 'not_verified' };
  const runId = await start(c);
  if (runId == null) return { status: 'overlap' };

  let attempts = 0;
  const retrying = async (step) => {
    for (let tries = 1; ; tries++) {
      attempts = Math.max(attempts, tries);
      try { return await step(); } catch (e) {
        if (!e.transient || tries >= maxAttempts) throw e;
        await sleep(baseDelayMs * 2 ** (tries - 1));
      }
    }
  };

  const out = { status: 'failed', alerts: [], importId: null, newestAt: null, error: null };
  try {
    const { records, digest } = await retrying(() => pull(c));
    const timeZone = c.options?.timeZone || CAMPUS_TZ;
    const newest = newestTime(records, timeZone);
    if (newest != null) out.newestAt = new Date(newest).toISOString();
    if (newest != null && c.lateAfterMinutes && now - newest > c.lateAfterMinutes * 60_000) {
      const h = c.lateAfterMinutes / 60;
      const when = new Date(newest).toLocaleString('en-US', { timeZone: CAMPUS_TZ, dateStyle: 'medium', timeStyle: 'short' });
      out.alerts.push({ kind: 'late_update', detail: `newest record is from ${when} (Duke time); expected within ${Number.isInteger(h) ? h : h.toFixed(1)} h` });
    }

    // Nobody is there to confirm a name match or place a new machine: a scheduled run only uses ID matches.
    const existing = await loadMachines(c);
    const machines = resolveMachines(machinesFrom(records), existing, { orgId: c.orgId, provider: c.provider })
      .map(m => ({ ...m, decision: m.match ? m.decision : 'skip' }));
    const slots = new Map();
    for (const m of existing) for (const i of m.machine_inventory || []) {
      if (!i.slot || i.status === 'retired' || !i.products) continue;
      const k = `${m.id}|${i.products.name}`;
      slots.set(k, [...(slots.get(k) || []), i.slot]);
    }
    const batch = await buildBatch(records, {
      provider: c.provider, mode: c.mode, digest, machines, timeZone, now,
      slotsFor: (id, product) => slots.get(`${id}|${product}`) || [],
      currency: c.options?.currency, refillBasis: c.options?.refillBasis,
      priceBasis: c.provider === 'nayax' ? 'line' : c.options?.priceBasis,
    });

    const res = await retrying(async () => {
      const r = await importBatch(batch);
      if (r.error && transientDb(r.error)) throw Object.assign(new Error(r.error.message), { transient: true });
      return r;
    });
    if (res.error?.code === '23505') {
      out.status = 'unchanged'; // the same pull as a previous run: nothing new, and its held rows were reported then
    } else if (res.error) {
      throw new Error(res.error.message);
    } else {
      out.status = 'imported';
      out.importId = res.data.importId;
      out.alerts.push(...heldAlerts(res.data.held || []));
    }
  } catch (e) {
    out.status = 'failed';
    out.error = String(e.message || e).slice(0, 500);
    out.alerts.push({ kind: e.kind === 'missing_file' ? 'missing_file' : 'failed', detail: out.error });
  }
  out.attempts = attempts;
  await finish(runId, out);
  return out;
}
