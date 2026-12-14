// Read the vending catalog from Supabase, shaped exactly like the static
// src/data/vendingMachines.js entries so the rest of the app needs no changes:
//   { id, name, location:[lat,lng], building, floor, notes, creditCardOnly, products:[names] }
//
// Returns { status: 'ok', machines } | { status: 'unconfigured' } | { status: 'error' } so callers can
// tell a valid empty catalog apart from a failed read or a deployment with no database configured.
// Only an error or missing configuration may fall back to the dated bundled catalog (lib/catalogClient.js).

import { createClient } from '@supabase/supabase-js';
import { defaultOrgId } from './org';

export function mapMachineRow(row) {
  const items = (row.machine_inventory || [])
    .filter(inv => inv.available !== false); // hide products an operator marked unavailable
  const products = items.map(inv => inv.products?.name).filter(Boolean).sort();
  // Freshness = most recent inventory update among available items. ISO strings compare
  // lexicographically, so a string max is a valid "latest". null when no timestamps.
  const timestamps = items.map(inv => inv.updated_at).filter(Boolean);
  const lastUpdated = timestamps.length ? timestamps.reduce((a, b) => (a > b ? a : b)) : null;
  return {
    id: row.id,
    name: row.name,
    location: [row.latitude, row.longitude],
    building: row.building,
    floor: row.floor || '',
    notes: row.notes || '',
    creditCardOnly: !!row.credit_card_only,
    products,
    lastUpdated,
  };
}

export async function fetchMachinesFromDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return { status: 'unconfigured' };

  try {
    const supabase = createClient(url, key, { auth: { persistSession: false } });
    let query = supabase
      .from('machines')
      .select('id,name,building,floor,notes,latitude,longitude,credit_card_only, machine_inventory(available, updated_at, products(name))')
      .order('id');
    // Scope to this deployment's org once multi-tenancy is live (no filter pre-cutover), so the
    // consumer map and the operator dashboard/report only see this org's machines.
    const orgId = defaultOrgId();
    if (orgId != null) query = query.eq('org_id', orgId);
    const { data, error } = await query;
    if (error || !Array.isArray(data)) return { status: 'error' };
    return { status: 'ok', machines: data.map(mapMachineRow) };
  } catch {
    return { status: 'error' };
  }
}
