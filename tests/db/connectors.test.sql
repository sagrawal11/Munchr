-- R5 (D05): scheduled connector runs. Only the server starts, finishes and imports for a connector; one run per
-- connector at a time; a stuck run is abandoned by the next start and can't finish late; org members read only
-- their own runs; operators still import through import_batch() with their org taken from the sign-in.
\set ON_ERROR_STOP on

-- The server (service_role), as a cron route would call it.
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
do $$
declare
  duke bigint := (select id from public.organizations where slug = 'duke');
  acme bigint := (select id from public.organizations where slug = 'acme');
  r1 bigint; r2 bigint; r3 bigint; res jsonb;
begin
  r1 := public.start_connector_run(duke, 'duke-sales');
  assert r1 is not null, 'a run starts';
  assert public.start_connector_run(duke, 'duke-sales') is null, 'a second run of the same connector is refused while one runs';
  assert public.start_connector_run(duke, 'duke-planogram') is not null, 'another connector runs alongside';
  assert public.start_connector_run(acme, 'duke-sales') is not null, 'the same name in another org is its own connector';
  perform t.expect_error(format('select public.start_connector_run(%s, %L)', duke, 'Bad Name!'), '23514', 'connector names are a closed shape');

  -- The import runs for the connector's org, with the connector named as the actor.
  res := public.import_batch_for(duke, 'connector:duke-sales', t.batch('nayax', 'sales', 'conn-sales-1', '[{"ref":"M1","machineId":1}]', '[]',
    '[{"ref":"M1","product":"Celsius","soldAt":"2026-12-05T15:00:00Z","units":1,"price":2.5,"currency":"USD","priceBasis":"unit","key":"C1","identity":"transaction","digest":"c1"}]'), true);
  assert (res->>'rowsNew')::int = 1, 'scheduled import writes: ' || res::text;
  assert (select org_id = duke and created_by = 'connector:duke-sales' from public.imports where id = (res->>'importId')::bigint), 'org and actor recorded';
  perform t.expect_error(format('select public.import_batch_for(null, %L, %L::jsonb, true)', 'x', t.batch('csv', 'sales', 'n1', '[]', '[]', '[]')), '42501', 'no org, no import');
  perform t.expect_error(format('select public.import_batch_for(987654, %L, %L::jsonb, true)', 'x', t.batch('csv', 'sales', 'n2', '[]', '[]', '[]')), '42501', 'an unknown org is refused');
  perform t.expect_error(format('select public.import_batch_for(%s, %L, %L::jsonb, true)', acme, 'x',
    t.batch('csv', 'assortment', 'n3', '[{"ref":"M1","machineId":1}]', '[]', '[{"ref":"M1","product":"Celsius"}]')), '42501', 'a connector can''t write to another org''s machine');

  -- Finishing records the outcome once.
  assert public.finish_connector_run(r1, 'imported', 2, (res->>'importId')::bigint, '2026-12-05T15:00:00Z',
    '[{"kind":"unmapped","detail":"1 machine"}]', null), 'a running run finishes';
  assert (select status = 'imported' and attempts = 2 and finished_at is not null and alerts->0->>'kind' = 'unmapped'
          from public.connector_runs where id = r1), 'outcome stored';
  assert not public.finish_connector_run(r1, 'failed', 3, null, null, '[]', 'late'), 'a finished run can''t be finished again';
  assert (select status from public.connector_runs where id = r1) = 'imported', 'the second finish changed nothing';
  perform t.expect_error(format('select public.finish_connector_run(%s, %L, 1, null, null, %L::jsonb, null)', r1, 'running', '[]'), '22023', 'a run finishes as imported, unchanged or failed');
  r2 := public.start_connector_run(duke, 'duke-sales');
  assert r2 is not null and r2 <> r1, 'the next run starts once the last one finished';
end $$;

-- A run stuck past its limit is abandoned by the next start, and its late finish changes nothing.
reset role;
update public.connector_runs set started_at = now() - interval '2 hours' where connector = 'duke-sales' and status = 'running';
select t.expect_error('update public.connector_runs set finished_at = now() where status = ''running''', '23514', 'running means not finished');
set role service_role;
do $$
declare
  duke bigint := (select id from public.organizations where slug = 'duke');
  stuck bigint := (select id from public.connector_runs where org_id = duke and connector = 'duke-sales' and status = 'running');
  r3 bigint;
begin
  assert public.start_connector_run(duke, 'duke-sales', interval '3 hours') is null, 'not yet stale';
  r3 := public.start_connector_run(duke, 'duke-sales', interval '30 minutes');
  assert r3 is not null, 'a stale run is taken over';
  assert (select status = 'abandoned' and error like 'did not finish within%' from public.connector_runs where id = stuck), 'the stuck run is abandoned';
  assert not public.finish_connector_run(stuck, 'imported', 1, null, null, '[]', null), 'an abandoned run can''t finish late';
  perform public.finish_connector_run(r3, 'unchanged', 1, null, null, '[]', null);
end $$;

-- Operators read their own org's runs and can't run, finish or import for a connector.
reset role;
select t.act_as('a@duke.test');
set role authenticated;
do $$
declare duke bigint := (select id from public.organizations where slug = 'duke');
begin
  assert (select count(*) from public.connector_runs) > 0 and not exists (select 1 from public.connector_runs where org_id <> duke), 'duke sees only duke runs';
  perform t.expect_error(format('select public.start_connector_run(%s, %L)', duke, 'x'), '42501', 'operators can''t start runs');
  perform t.expect_error('select public.finish_connector_run(1, ''failed'', 1, null, null, ''[]'', null)', '42501', 'operators can''t finish runs');
  perform t.expect_error(format('select public.import_batch_for(%s, %L, %L::jsonb, false)', duke, 'x', t.batch('csv', 'sales', 'op', '[]', '[]', '[]')), '42501', 'operators can''t pick an org to import into');
  perform t.expect_error(format('insert into public.connector_runs (org_id, connector) values (%s, %L)', duke, 'x'), '42501', 'operators can''t write runs');
  assert (public.import_batch(t.batch('csv', 'assortment', 'op-dry', '[{"ref":"M1","machineId":1}]', '[]', '[{"ref":"M1","product":"Celsius"}]'), false)
          ->> 'committed')::boolean = false, 'operators still import through import_batch';
end $$;

select t.act_as('b@acme.test');
do $$
begin
  assert (select count(*) from public.connector_runs) = 1, 'acme sees its one run';
end $$;

reset role;
select t.act_as('anon');
set role anon;
select t.expect_error('select count(*) from public.connector_runs', '42501', 'anon can''t read runs');
select t.expect_error('select public.start_connector_run(1, ''x'')', '42501', 'anon can''t start runs');
reset role;
select 'connectors.test.sql: ok' as result;
