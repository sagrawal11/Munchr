// Multi-tenant helpers. Org isolation ships in supabase/migrations/20260618000000_org_isolation.sql
// and is GATED by env/args until the coordinated cutover (see security/MULTI_TENANCY_ROLLOUT.md).
// Until then these return null and callers behave exactly as before (single-tenant).

// Server-side: the org that this deployment's public consumer surface (the student app) belongs to.
// Set MUNCHR_ORG_ID in the deployment env at cutover. Null = multi-tenancy not enabled yet.
export function defaultOrgId() {
  const v = process.env.MUNCHR_ORG_ID;
  const n = v ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

// Browser-side: which org the signed-in operator acts for, via the current_org_ids() RPC.
//   { status: 'ok', orgId }  scope every query and write to orgId
//   { status: 'legacy' }     the RPC doesn't exist: the org-isolation migration isn't applied (pre-cutover)
//   { status: 'none' }       migration applied but this operator has no org → fail closed
//   { status: 'error' }      the lookup failed → fail closed (never fall back to unscoped legacy queries)
const MISSING_FUNCTION = new Set(['PGRST202', '42883']);
export async function resolveOperatorOrg(supabase) {
  try {
    const { data, error } = await supabase.rpc('current_org_ids');
    if (error) return { status: MISSING_FUNCTION.has(error.code) ? 'legacy' : 'error' };
    if (!Array.isArray(data) || data.length === 0) return { status: 'none' };
    return { status: 'ok', orgId: data[0] };
  } catch {
    return { status: 'error' };
  }
}

// What an operator page should tell the user when it must not load or write. null = go ahead.
export function orgBlockMessage(org) {
  if (org.status === 'none') return 'Your account is not assigned to an organization yet. Ask an admin to add you before making changes.';
  if (org.status === 'error') return 'Could not confirm your organization. Nothing was loaded or changed; try again.';
  return null;
}

// Audit entry via the log_audit() definer function, which stamps actor and org server-side.
// Never blocks the action it records, but reports whether the row was written ({ ok }).
export async function logAudit(supabase, action, target = null, metadata = {}) {
  try {
    const { error } = await supabase.rpc('log_audit', { p_action: action, p_target: target, p_metadata: metadata });
    if (error) console.error('audit log write failed', action, error.code);
    return { ok: !error };
  } catch {
    console.error('audit log write failed', action);
    return { ok: false };
  }
}
