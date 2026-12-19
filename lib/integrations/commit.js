// Turn canonical records (csvRecords in ./csv.js, nayaxRecords in ./nayax.js) into one import batch and run it through
// public.import_batch() (supabase/migrations/20261220000100_import_ledger.sql), which matches, writes and audits in
// one transaction. Everything here is pure except importBatch: it decides what each row means and holds what it
// can't place, so the preview, the dry run and the commit all agree.

import { buildProductRow } from '../catalogAdmin.js';
import { parseWhen } from './csv.js';

const norm = (s) => (s || '').toString().toLowerCase().replace(/\s+/g, ' ').trim();
const refOf = (r) => r.externalId || r.name;
const SKEW_MS = 5 * 60_000; // same bound as observations' "not in the future" check
const EARLIEST = Date.parse('2020-01-01T00:00:00Z');
const MACHINE_KEYS = ['externalId', 'name', 'building', 'floor', 'latitude', 'longitude', 'creditCardOnly'];

export async function sha256Hex(text) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const hashOf = (parts) => sha256Hex(JSON.stringify(parts.map(p => p ?? null)));

function groupBy(xs, keyOf) {
  const m = new Map();
  for (const x of xs) {
    const k = keyOf(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

// One machine per ref (external id, else name), merging the rows' details (the last given value wins).
export function machinesFrom(records) {
  const by = new Map();
  for (const r of records) {
    const ref = refOf(r);
    if (!ref || !r.product) continue;
    const m = by.get(ref) || { ref };
    for (const k of MACHINE_KEYS) if (r[k] !== undefined && !(k === 'name' && m.name)) m[k] = r[k];
    by.set(ref, m);
  }
  return [...by.values()];
}

// Match each machine within the operator's org (B14): by provider and external id automatically; by name only as a
// candidate for a person to confirm (D02: don't guess across adjacent machines). decision is the machine id to use,
// 'new' or 'skip'; a machine with no match and no coordinates starts as 'skip'.
export function resolveMachines(machines, existing, { orgId, provider }) {
  const mine = existing.filter(e => e.org_id === orgId);
  return machines.map(m => {
    const ext = m.externalId ? mine.find(e => e.external_id === m.externalId && e.source_provider === provider) : null;
    const candidates = ext ? [] : mine.filter(e => norm(e.name) === norm(m.name)).map(({ id, name, building }) => ({ id, name, building }));
    const missingCoordinates = m.latitude == null || m.longitude == null || (m.latitude === 0 && m.longitude === 0);
    const decision = ext ? ext.id : candidates.length || missingCoordinates ? 'skip' : 'new';
    return { ...m, match: ext ? { id: ext.id, by: 'external' } : null, candidates, missingCoordinates, decision };
  });
}

// When a record's time is unusable, why; else null.
function timeProblem(iso, now, what) {
  if (!iso) return `${what} time unreadable`;
  const t = Date.parse(iso);
  if (t > now + SKEW_MS) return 'time is in the future';
  if (t < EARLIEST) return 'time is before 2020';
  return null;
}

/**
 * Build the batch import_batch() takes. records: canonical records. machines: resolveMachines output with each
 * decision settled. slotsFor(machineId, product) → the slots the assortment already lists for that product.
 * Options: provider, mode, digest (sha-256 of the source), currency (default for prices), priceBasis ('unit' |
 * 'line'), refillBasis ('delta' | 'verified'), timeZone (for times without one), now.
 * Returns { schemaVersion, provider, mode, digest, machines, products, rows, held, incomplete }.
 */
export async function buildBatch(records, { provider, mode, digest, machines = [], slotsFor = () => [], currency, priceBasis, refillBasis, timeZone, now = Date.now() }) {
  if (mode === 'refill' && !['delta', 'verified'].includes(refillBasis)) {
    throw new Error('Say whether the units are a change in units or a count after service');
  }
  const decided = new Map(machines.map(m => [m.ref, m]));
  const held = [];
  const hold = (r, reason) => held.push({ row: r.row, machine: r.ref, product: r.product, reason });
  const holdAll = (g, reason) => g.forEach(r => hold(r, reason));

  const ok = [];
  for (const r of records) {
    const ref = refOf(r);
    if (!ref) { held.push({ row: r.row, reason: 'no machine name or ID' }); continue; }
    if (!r.product) { held.push({ row: r.row, reason: 'no product' }); continue; }
    const m = decided.get(ref);
    if (!m || m.decision === 'skip') { hold({ ...r, ref }, 'machine left out'); continue; }
    ok.push({ ...r, ref, machineId: typeof m.decision === 'number' ? m.decision : null });
  }

  const rows = [];
  let incomplete = 0;

  if (mode === 'assortment') {
    const shaped = [];
    for (const r of ok) {
      const effectiveFrom = r.effectiveFrom ? parseWhen(r.effectiveFrom, timeZone) : undefined;
      if (effectiveFrom === null) { hold(r, 'effective date unreadable'); continue; }
      shaped.push({ row: r.row, ref: r.ref, product: r.product, slot: r.slot, capacity: r.capacity, price: r.price,
        currency: r.price != null ? r.currency || currency : r.currency, effectiveFrom });
    }
    for (const g of groupBy(shaped, r => JSON.stringify([r.ref, r.product, r.slot ?? null])).values()) {
      const same = g.every(r => JSON.stringify({ ...r, row: 0 }) === JSON.stringify({ ...g[0], row: 0 }));
      if (same) rows.push(g[0]); else holdAll(g, 'the same slot appears with different details');
    }
  } else if (mode === 'sales') {
    const shaped = [];
    for (const r of ok) {
      const soldAt = parseWhen(r.soldAt, timeZone);
      const why = timeProblem(soldAt, now, 'sale');
      if (why) { hold(r, why); continue; }
      if (!r.units) { hold(r, 'no units'); continue; }
      const cur = r.currency || currency;
      if (r.price != null && (!cur || !priceBasis)) { hold(r, 'a price needs a currency and whether it is per unit or the line total'); continue; }
      const priced = r.price != null ? { price: r.price, currency: cur, priceBasis } : {};
      const content = [r.ref, r.product, soldAt, r.units, r.price, priced.currency, priced.priceBasis];
      shaped.push({
        row: r.row, ref: r.ref, product: r.product, soldAt, units: r.units, ...priced,
        key: r.transactionId ? `t:${r.transactionId}` : `r:${await hashOf(content.slice(0, 5))}`,
        identity: r.transactionId ? 'transaction' : 'row',
        digest: await hashOf(content),
      });
    }
    for (const g of groupBy(shaped, r => r.key).values()) {
      if (g.length === 1) rows.push(g[0]);
      else if (g[0].identity === 'row') holdAll(g, 'identical rows without a transaction ID: one sale listed twice, or two sales?');
      else if (g.every(r => r.digest === g[0].digest)) rows.push(g[0]); // the same transaction listed twice
      else holdAll(g, 'one transaction ID with different details');
    }
  } else {
    // stock, or refill: dated evidence for a product at a machine
    const counting = mode === 'stock' || refillBasis === 'verified';
    const timed = [];
    for (const r of ok) {
      const observedAt = parseWhen(r.observedAt, timeZone);
      const why = timeProblem(observedAt, now, mode === 'stock' ? 'count' : 'service');
      if (why) { hold(r, why); continue; }
      const n = mode === 'stock' ? r.remaining : r.value;
      if (counting && (n == null || n < 0)) { hold(r, 'units left missing or below zero'); continue; }
      if (!counting && n == null) { hold(r, 'no units'); continue; }
      timed.push({ ...r, observedAt, n });
    }
    for (const g of groupBy(timed, r => JSON.stringify([r.ref, r.product, r.observedAt])).values()) {
      const plain = g.filter(r => !r.slot);
      if (plain.length > 1 || (plain.length && plain.length < g.length)) { holdAll(g, 'the same product and time appear more than once'); continue; }
      const bySlot = groupBy(g, r => r.slot);
      if ([...bySlot.values()].some(s => s.some(r => r.n !== s[0].n))) { holdAll(g, 'a slot appears twice with different units'); continue; }
      const slots = [...bySlot.keys()].filter(Boolean);
      const total = [...bySlot.values()].reduce((sum, s) => sum + s[0].n, 0);
      const { row, ref, product, observedAt } = g[0];
      let out;
      if (!counting) {
        if (total === 0) { holdAll(g, 'no change in units'); continue; }
        out = { kind: total > 0 ? 'refill' : 'removal', delta: total };
      } else {
        const known = g[0].machineId != null ? slotsFor(g[0].machineId, product) : [];
        const complete = plain.length === 1 || (known.length > 0 && known.every(s => slots.includes(s)));
        if (complete) out = { kind: 'count', remaining: total };
        else if (total > 0) { out = { kind: 'sighting' }; incomplete++; }
        else { holdAll(g, 'a slot is empty but not every slot was counted, so the total is unknown'); continue; }
      }
      rows.push({ row, ref, product, ...out, observedAt, key: await hashOf([ref, product, observedAt, out.kind, out.remaining, out.delta]) });
    }
  }

  const used = new Set(rows.map(r => r.ref));
  const batchMachines = [];
  for (const ref of used) {
    const m = decided.get(ref);
    if (typeof m.decision === 'number') batchMachines.push({ ref, machineId: m.decision, ...(m.externalId ? { externalId: m.externalId } : {}) });
    else batchMachines.push(Object.fromEntries([['ref', ref], ...MACHINE_KEYS.filter(k => m[k] !== undefined).map(k => [k, m[k]])]));
  }
  const products = [...new Set(rows.map(r => r.product))].sort().map(buildProductRow);
  return { schemaVersion: 1, provider, mode, digest, machines: batchMachines, products, rows, held, incomplete };
}

// Run the batch: a dry run (nothing written, same counts) unless commit is true.
export async function importBatch(supabase, batch, { commit = false } = {}) {
  // Rollout switch (Q02): a browser flag, so it pauses imports, not a guard.
  if (process.env.NEXT_PUBLIC_IMPORTS === '0') return { error: { message: 'Imports are paused' } };
  return supabase.rpc('import_batch', { p_batch: batch, p_commit: commit });
}
