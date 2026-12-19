-- P01–P04 scope hardening. Apply after 20261213000000_inventory_evidence.sql.
-- Rollback: recreate the anon_insert policy from 20260609000109_initial_schema.sql and drop the two triggers.

-- 1) analytics_events: the student app writes through /api/track with the service role, which validates and
--    caps every field. The legacy anonymous INSERT policy let anyone holding the public anon key skip that
--    route and write unvalidated rows straight to the table.
drop policy if exists "anon_insert" on public.analytics_events;

-- 2) Machine ownership on every machine-scoped write. The org policies checked the row's own org_id, so an
--    operator could attach inventory or sales rows to another org's machine by labelling them with their org.
drop trigger if exists machine_inventory_org on public.machine_inventory;
create trigger machine_inventory_org before insert or update of machine_id, org_id
  on public.machine_inventory for each row execute function public.stamp_org_from_machine();

drop trigger if exists sales_org on public.sales;
create trigger sales_org before insert or update of machine_id, org_id
  on public.sales for each row execute function public.stamp_org_from_machine();
