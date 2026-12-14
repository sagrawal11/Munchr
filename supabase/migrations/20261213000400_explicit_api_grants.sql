-- Explicit, least-privilege Data API grants.
--
-- Supabase no longer auto-grants new public tables to anon/authenticated/service_role (cloud default, made
-- permanent 2026-10-30). Without this, a clean install on a new project can't read the catalog, and newer
-- tables such as observations may be unreachable on an older one. Older projects also carry broad auto-grants
-- (anon could INSERT/UPDATE/DELETE/TRUNCATE every table) that only RLS was holding back; those are removed.
-- Only the tables named here are touched. RLS still decides which rows each role sees.
-- Every new table from now on needs its own grants in its migration.
-- Rollback: grant all on these tables to anon, authenticated (the previous auto-granted state).

revoke all on public.analytics_events, public.machines, public.products, public.machine_inventory, public.operators,
  public.sales, public.imports, public.organizations, public.audit_log, public.observations, public.public_item_evidence
  from anon, authenticated;

-- Students (anon): the published catalog and the public evidence projection, read-only.
grant select on public.machines, public.products, public.machine_inventory, public.public_item_evidence to anon;

-- Operators (authenticated): what the console uses. Org membership is enforced by RLS.
grant select on public.machines, public.products, public.machine_inventory, public.public_item_evidence,
  public.analytics_events, public.organizations, public.audit_log, public.observations, public.sales, public.imports
  to authenticated;
grant insert, update, delete on public.machines, public.products, public.machine_inventory, public.sales, public.imports
  to authenticated;
grant insert, update on public.observations to authenticated;  -- no delete: evidence history is kept
grant usage on sequence public.products_id_seq, public.machine_inventory_id_seq, public.sales_id_seq, public.imports_id_seq
  to authenticated;

-- Server routes, the seed and jobs (service role bypasses RLS; keep it server-side).
grant all on public.analytics_events, public.machines, public.products, public.machine_inventory, public.operators,
  public.sales, public.imports, public.organizations, public.audit_log, public.observations, public.public_item_evidence
  to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Functions. Policies call is_org_member/is_operator for every role that reads a policed table.
grant execute on function public.is_operator(), public.is_org_member(bigint), public.current_org_ids()
  to anon, authenticated, service_role;
revoke execute on function public.log_audit(text, text, jsonb) from public, anon;
grant execute on function public.log_audit(text, text, jsonb) to authenticated, service_role;
