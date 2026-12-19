// Read the vending catalog from Supabase, shaped exactly like the static
// src/data/vendingMachines.js entries so the rest of the app needs no changes:
//   { id, name, location:[lat,lng], building, floor, notes, creditCardOnly, products:[names] }
//
// Returns { status: 'ok', machines } | { status: 'unconfigured' } | { status: 'error' } so callers can
// tell a valid empty catalog apart from a failed read or a deployment with no database configured.
// Only an error or missing configuration may fall back to the dated bundled catalog (lib/catalogClient.js).

import { createClient } from '@supabase/supabase-js';
import { defaultOrgId } from './org.js';
import { productId } from './matcher.js';

// Stock evidence is per item (B04). machine_inventory.updated_at is when someone edited the row, not
// when anyone looked at the shelf, so it never becomes freshness: editing Sprite can't refresh Diet Coke.
//   available = true  → a manual entry: previously seen here, observation time unknown
//   available = null  → nothing recorded: unknown (never assumed available)
//   available = false → operator-disabled: hidden from students, kept in the database for review
// evidence: public_item_evidence rows for this machine, with product names resolved. Shipped as-is so the
// browser resolves stock with its own clock right before display (lib/stockState.js → itemStock).
export function mapMachineRow(row, evidence = []) {
  const items = (row.machine_inventory || []).filter(inv => inv.available !== false && inv.products?.name);
  // A product in several slots is one product. A planogram slot (status 'planned') says what it's assigned, not
  // that anyone saw it, so only a hand-entered listing makes it "previously seen".
  const products = [...new Set(items.map(inv => inv.products.name))].sort();
  const stock = {};
  for (const inv of items) {
    const seen = inv.available === true && inv.status !== 'planned';
    const id = productId(inv.products.name);
    if (seen || !stock[id]) stock[id] = { state: seen ? 'previously_seen' : 'unknown', asOf: null };
  }
  return {
    id: row.id,
    name: row.name,
    location: [row.latitude, row.longitude],
    building: row.building,
    floor: row.floor || '',
    notes: row.notes || '',
    creditCardOnly: !!row.credit_card_only,
    // Verified in a field check (F01); null / [] = not verified, never assumed.
    access: row.access ?? null,
    paymentAccepted: row.payment_accepted || [],
    paymentNotAccepted: row.payment_not_accepted || [],
    verifiedAt: row.verified_at ?? null,
    equipmentType: row.equipment_type ?? null, // snack, drink, combo, cooler, micro_market, other; null = not checked
    hours: row.hours ?? null, // lib/hours.js shape; null = not verified
    products,
    stock,
    evidence: groupEvidence(evidence),
    lastUpdated: null, // only dated shelf evidence (observations) may ever set this
  };
}

function groupEvidence(rows) {
  const out = {};
  for (const e of rows) {
    if (!e.productName) continue;
    const { kind, source, observed_at, expires_at, remaining_count } = e;
    (out[productId(e.productName)] ||= []).push({ kind, source, observed_at, expires_at, remaining_count });
  }
  return out;
}

const BASE_COLS = 'id,name,building,floor,notes,latitude,longitude,credit_card_only';
const VERIFIED_COLS = 'access,payment_accepted,payment_not_accepted,verified_at,equipment_type';
// Newest first; each step back is one migration older (…0700 hours, …0300 field-check facts).
const COLUMN_SETS = [`${BASE_COLS},${VERIFIED_COLS},hours`, `${BASE_COLS},${VERIFIED_COLS}`, BASE_COLS];

export async function fetchMachinesFromDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return { status: 'unconfigured' };

  try {
    // Scope to this deployment's org once multi-tenancy is live (no filter pre-cutover), so the
    // consumer map and the operator dashboard/report only see this org's machines.
    const supabase = createClient(url, key, { auth: { persistSession: false } });
    const [catalog, popular] = await Promise.all([readCatalog(supabase, defaultOrgId()), readPopular(supabase, defaultOrgId())]);
    return catalog.status === 'ok' ? { ...catalog, popular } : catalog;
  } catch {
    return { status: 'error' };
  }
}

// "Popular right now" (migration 20261224000100): product ids only. A database without the function, or a failed
// read, means no list, never a lost catalog.
async function readPopular(supabase, orgId) {
  try {
    const { data, error } = await supabase.rpc('popular_products', { p_org: orgId });
    return !error && Array.isArray(data) ? data.map(r => r.product_id) : [];
  } catch {
    return [];
  }
}

// The same catalog through any client: the public one above, or a signed-in operator's for their own org (R03).
export async function readCatalog(supabase, orgId) {
  // Inventory status arrived with the evidence migration (…0000), before the field-check columns (…0300).
  const machinesQuery = (cols) => {
    const inv = cols === BASE_COLS ? 'available, updated_at' : 'available, status, updated_at';
    const q = supabase.from('machines').select(`${cols}, machine_inventory(${inv}, products(name))`).order('id');
    return orgId != null ? q.eq('org_id', orgId) : q;
  };
  // On a database that predates a migration, read the newest columns it has rather than lose the whole catalog.
  const query = (async () => {
    for (const cols of COLUMN_SETS) {
      const r = await machinesQuery(cols);
      if (r.error?.code !== '42703' || cols === BASE_COLS) return r;
    }
  })();
  // Current public evidence (accepted, unexpired). Backfilled sightings are skipped: the assortment already
  // says "previously seen". If the view is missing (migration not applied) or the read fails, the catalog
  // still loads and every item honestly reads "current stock unknown".
  // ponytail: one page of 1000 newest rows; page through it if a pilot ever has more live evidence than that.
  // Rollout switch (Q02): MUNCHR_EVIDENCE_LABELS=0 serves no evidence, so every item reads "current stock unknown".
  const labels = process.env.MUNCHR_EVIDENCE_LABELS !== '0';
  let evidenceQuery = !labels ? Promise.resolve({ data: [], error: null }) : supabase.from('public_item_evidence')
    .select('machine_id,product_id,kind,source,observed_at,expires_at,remaining_count')
    .neq('source', 'backfill').order('observed_at', { ascending: false }).limit(1000);
  if (labels && orgId != null) evidenceQuery = evidenceQuery.eq('org_id', orgId);
  // Recovery (Q03): MUNCHR_HELD_SOURCES=import,operator leaves a misbehaving feed out of public evidence. Its rows
  // stay in the database, and labels fall back to what the other sources said, worked out again on every read.
  const held = (process.env.MUNCHR_HELD_SOURCES || '').split(',').map(x => x.trim())
    .filter(x => ['student', 'operator', 'import', 'field_audit'].includes(x));
  if (labels && held.length) evidenceQuery = evidenceQuery.not('source', 'in', `(${held.join(',')})`);
  const [{ data, error }, ev, prods] = await Promise.all([query, evidenceQuery, supabase.from('products').select('id,name')]);
  if (error || !Array.isArray(data)) return { status: 'error' };
  const names = new Map((prods.error ? [] : prods.data || []).map(p => [p.id, p.name]));
  const byMachine = new Map();
  for (const e of ev.error ? [] : ev.data || []) {
    const list = byMachine.get(e.machine_id) || [];
    list.push({ ...e, productName: names.get(e.product_id) });
    byMachine.set(e.machine_id, list);
  }
  return { status: 'ok', machines: data.map(row => mapMachineRow(row, byMachine.get(row.id))) };
}
