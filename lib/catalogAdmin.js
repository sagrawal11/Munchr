// Write operations for the operator inventory editor. Each takes the caller's
// (session-authenticated) Supabase client so RLS sees an authenticated operator.
// Pure helpers are separated out so they can be unit-tested without a DB.

import { categorizeProduct, getProductLabel } from '../src/data/productCategories.js';

// Build the products-table row for a name, computing its category + label.
export function buildProductRow(name) {
  const clean = (name || '').trim();
  return { name: clean, category: categorizeProduct(clean), label: getProductLabel(clean) };
}

export async function updateMachine(supabase, id, fields) {
  return supabase.from('machines').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', id);
}

export async function addMachine(supabase, machine) {
  return supabase.from('machines').insert(machine).select().single();
}

export async function setProductAvailability(supabase, inventoryId, available) {
  return supabase
    .from('machine_inventory')
    .update({ available, updated_at: new Date().toISOString() })
    .eq('id', inventoryId);
}

export async function removeInventoryItem(supabase, inventoryId) {
  return supabase.from('machine_inventory').delete().eq('id', inventoryId);
}

// Add a product to a machine: find-or-create the product by name, then link it.
// Returns { error } on the first failure, or { data: inventoryRow }.
export async function addProductToMachine(supabase, machineId, productName, orgId = null) {
  const name = (productName || '').trim();
  if (!name) return { error: { message: 'Product name is required' } };

  const prod = await supabase
    .from('products')
    .upsert(buildProductRow(name), { onConflict: 'name' })
    .select('id,name,label')
    .single();
  if (prod.error) return { error: prod.error };

  // Stamp the operator's org on the inventory link once multi-tenancy is live (null = unchanged).
  const invRow = { machine_id: machineId, product_id: prod.data.id, available: true, updated_at: new Date().toISOString() };
  if (orgId != null) invRow.org_id = orgId;

  // A product can sit in several slots (B12); a hand-added product is the slot-less listing. Look it up rather
  // than naming an ON CONFLICT key, which changed with the slot migration, so this works on either side of it.
  const found = await supabase.from('machine_inventory').select('id')
    .match({ machine_id: machineId, product_id: prod.data.id }).is('slot', null).limit(1);
  if (found.error) return { error: found.error };
  const write = found.data?.length
    ? supabase.from('machine_inventory').update({ available: true, updated_at: invRow.updated_at }).eq('id', found.data[0].id)
    : supabase.from('machine_inventory').insert(invRow);
  return write.select('id, available, products(id,name,label)').single();
}

