-- The hosted project's rows survive every later migration and land in the Duke org (seed: pre-org-seed.sql).
do $$ declare d bigint := (select id from public.organizations where slug = 'duke'); begin
  assert (select count(*) from public.machines where id in (501, 502) and org_id = d) = 2, 'machines kept, in duke';
  assert (select count(*) from public.analytics_events where session_id like 'hosted-%' and org_id = d) = 50, 'events kept, in duke';
  assert (select count(*) from public.machine_inventory where machine_id = 501 and org_id = d) = 2, 'inventory kept';
  assert (select count(*) from public.sales where machine_id = 501 and org_id = d) = 1, 'sales kept';
  assert (select count(*) from public.operators where email = 'real@duke.test' and org_id = d) = 1, 'operator kept, in duke';
end $$;

select 'pre-org.test.sql: ok' as result;
