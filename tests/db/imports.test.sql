-- R5 (B12, B14, D01–D03): operator imports go through import_batch() only. It takes the org from the signed-in
-- operator, matches machines by org, provider and external id (or a name match a person confirmed), gives new
-- machines database ids and refuses ones without coordinates, keeps every slot, skips rows it already has, holds
-- rows that changed since, refuses an exact replay, and commits all of a file or none of it. A dry run reports
-- the same counts and changes nothing.
\set ON_ERROR_STOP on

create or replace function t.batch(provider text, mode text, tag text, machines jsonb, products jsonb, rows_ jsonb)
returns jsonb language sql as $$
  select jsonb_build_object('schemaVersion', 1, 'provider', provider, 'mode', mode,
    'digest', encode(sha256(convert_to(tag, 'UTF8')), 'hex'), 'machines', machines, 'products', products, 'rows', rows_)
$$;
grant execute on function t.batch(text, text, text, jsonb, jsonb, jsonb) to authenticated, anon;

select t.act_as('a@duke.test');
set role authenticated;
do $$
declare
  duke bigint := (select id from public.organizations where slug = 'duke');
  r jsonb; n_m bigint; mid bigint; me jsonb;
  plano jsonb := t.batch('csv', 'assortment', 'plano-1',
    '[{"ref":"EXT-1","externalId":"EXT-1","name":"Perkins Lobby","building":"Perkins","latitude":36.0024,"longitude":-78.9386},
      {"ref":"Wilkinson","machineId":1}]',
    '[{"name":"Celsius","category":"drinks","label":"Energy Drink"}]',
    '[{"ref":"EXT-1","product":"Celsius","slot":"A1","capacity":8,"price":2.5,"currency":"USD"},
      {"ref":"EXT-1","product":"Celsius","slot":"A2","capacity":8,"price":2.5,"currency":"USD"},
      {"ref":"Wilkinson","product":"Sprite","slot":"B4"}]');
begin
  n_m := (select count(*) from public.machines);
  -- A dry run reports what a commit would do and changes nothing.
  r := public.import_batch(plano, false);
  assert not (r->>'committed')::boolean, 'a dry run says so';
  assert (r->>'machinesNew')::int = 1 and (r->>'machinesMatched')::int = 1 and (r->>'productsNew')::int = 1
     and (r->>'rowsNew')::int = 3, 'dry-run counts: ' || r::text;
  assert (select count(*) from public.machines) = n_m, 'a dry run wrote no machine';
  assert not exists (select 1 from public.products where name = 'Celsius'), 'a dry run wrote no product';
  assert not exists (select 1 from public.imports where file_digest is not null), 'a dry run left no import record';

  -- The commit does the same, once.
  r := public.import_batch(plano, true);
  assert (r->>'committed')::boolean and (r->>'importId') is not null, 'committed';
  mid := (select id from public.machines where external_id = 'EXT-1');
  assert mid > 900, 'a new machine id comes from the database, past every existing id: ' || mid;
  assert (select org_id = duke and source_provider = 'csv' from public.machines where id = mid), 'org and provider stamped';
  assert (select count(*) from public.machine_inventory where machine_id = mid) = 2, 'two slots for one product both survive';
  assert (select bool_and(status = 'planned' and source = 'import') from public.machine_inventory where machine_id = mid),
    'a planogram is assortment, not availability';
  assert exists (select 1 from public.machine_inventory mi join public.products p on p.id = mi.product_id
                 where mi.machine_id = 1 and p.name = 'Sprite' and mi.slot = 'B4'), 'a confirmed name match takes its slot';
  assert exists (select 1 from public.machine_inventory mi join public.products p on p.id = mi.product_id
                 where mi.machine_id = 1 and p.name = 'Sprite' and mi.slot is null), 'the hand-entered row is kept';
  assert (select created_by = 'a@duke.test' and mode = 'assortment' and schema_version = 1 and rows_new = 3
          from public.imports where id = (r->>'importId')::bigint), 'import identity, actor and counts recorded';
  perform t.expect_error(format('select public.import_batch(%L::jsonb, false)', plano), '23505', 'an exact replay');

  -- The same external id later matches its machine instead of making another.
  r := public.import_batch(t.batch('csv', 'assortment', 'plano-2',
    '[{"ref":"EXT-1","externalId":"EXT-1","name":"Perkins Lobby, renamed","latitude":36.0024,"longitude":-78.9386}]', '[]', '[]'), true);
  assert (r->>'machinesMatched')::int = 1 and (r->>'machinesNew')::int = 0, 'external id matched';
  assert (select count(*) from public.machines where external_id = 'EXT-1') = 1, 'one machine per external id';

  -- No machine without coordinates, and a failure part-way leaves the catalog as it was.
  perform t.expect_error(format('select public.import_batch(%L::jsonb, true)', t.batch('csv', 'assortment', 'nocoords',
    '[{"ref":"EXT-8","externalId":"EXT-8","name":"Bostock","latitude":36.0,"longitude":-78.9},{"ref":"EXT-9","externalId":"EXT-9","name":"Somewhere"}]',
    '[]', '[]')), '22023', 'a new machine without coordinates');
  assert not exists (select 1 from public.machines where external_id in ('EXT-8', 'EXT-9')), 'nothing from the failed file';
  perform t.expect_error(format('select public.import_batch(%L::jsonb, true)', t.batch('csv', 'assortment', 'zero',
    '[{"ref":"EXT-7","externalId":"EXT-7","name":"Null Island","latitude":0,"longitude":0}]', '[]', '[]')), '22023', 'a pin at 0, 0');
  perform t.expect_error(format('select public.import_batch(%L::jsonb, false)', t.batch('csv', 'assortment', 'steal',
    '[{"ref":"x","machineId":900}]', '[]', '[]')), '42501', 'another org''s machine');

  -- Sales: identity per source row. An overlapping export adds only new rows and holds a changed one.
  me := format('[{"ref":"NX-5","machineId":%s}]', mid)::jsonb;
  r := public.import_batch(t.batch('nayax', 'sales', 'sales-1', me, '[]',
    '[{"ref":"NX-5","product":"Celsius","soldAt":"2026-12-01T15:00:00Z","units":1,"price":2.5,"currency":"USD","priceBasis":"unit","key":"T1","identity":"transaction","digest":"d1"},
      {"ref":"NX-5","product":"Celsius","soldAt":"2026-12-01T16:00:00Z","units":2,"price":5,"currency":"USD","priceBasis":"line","key":"T2","identity":"transaction","digest":"d2"}]'), true);
  assert (r->>'rowsNew')::int = 2, 'two sales';
  assert (select count(*) from public.sales where source = 'nayax' and source_row_id in ('T1', 'T2')) = 2, 'Nayax sales keep Nayax provenance';
  r := public.import_batch(t.batch('nayax', 'sales', 'sales-2', me, '[]',
    '[{"ref":"NX-5","product":"Celsius","soldAt":"2026-12-01T16:00:00Z","units":2,"price":5,"currency":"USD","priceBasis":"line","key":"T2","identity":"transaction","digest":"d2"},
      {"ref":"NX-5","product":"Celsius","soldAt":"2026-12-02T10:00:00Z","units":1,"key":"T3","identity":"transaction","digest":"d3"},
      {"ref":"NX-5","product":"Celsius","soldAt":"2026-12-01T15:00:00Z","units":3,"price":7.5,"currency":"USD","priceBasis":"line","key":"T1","identity":"transaction","digest":"d1-changed"}]'), true);
  assert (r->>'rowsNew')::int = 1 and (r->>'rowsOverlap')::int = 1 and (r->>'rowsHeld')::int = 1, 'only new sales count: ' || r::text;
  assert (select quantity from public.sales where source_row_id = 'T1') = 1, 'a changed row is held, not overwritten';
  assert (select rows_held = 1 and jsonb_array_length(held) = 1 from public.imports where id = (r->>'importId')::bigint), 'held rows recorded';
  perform t.expect_error(format('select public.import_batch(%L::jsonb, true)', t.batch('csv', 'sales', 'no-currency', me, '[]',
    '[{"ref":"NX-5","product":"Celsius","soldAt":"2026-12-03T10:00:00Z","units":1,"price":2.5,"key":"r1","identity":"row","digest":"x"}]')),
    '23514', 'revenue needs a currency and price basis');

  -- Stock snapshots are dated evidence; zero is valid. A bad row anywhere rolls back the whole file.
  r := public.import_batch(t.batch('csv', 'stock', 'stock-1', me, '[]',
    '[{"ref":"NX-5","product":"Celsius","kind":"count","remaining":0,"observedAt":"2026-12-10T12:00:00Z","key":"s1"}]'), true);
  assert exists (select 1 from public.observations where machine_id = mid and kind = 'count' and remaining_count = 0
                 and source = 'import' and observed_at = '2026-12-10T12:00:00Z'), 'a zero count, kept with its time';
  r := public.import_batch(t.batch('csv', 'stock', 'stock-1-again', me, '[]',
    '[{"ref":"NX-5","product":"Celsius","kind":"count","remaining":0,"observedAt":"2026-12-10T12:00:00Z","key":"s1"}]'), true);
  assert (r->>'rowsOverlap')::int = 1 and (r->>'rowsNew')::int = 0, 'the same reading in another file counts once';
  perform t.expect_error(format('select public.import_batch(%L::jsonb, true)', t.batch('csv', 'stock', 'stock-bad', me, '[]',
    '[{"ref":"NX-5","product":"Celsius","kind":"count","remaining":3,"observedAt":"2026-12-11T12:00:00Z","key":"s2"},
      {"ref":"NX-5","product":"Celsius","kind":"count","remaining":3,"observedAt":"2099-01-01T00:00:00Z","key":"s3"}]')), '23514', 'a reading from the future');
  assert not exists (select 1 from public.observations where dedupe_key = 'import:csv:s2'), 'the good row before it was rolled back too';
  perform t.expect_error(format('select public.import_batch(%L::jsonb, false)', t.batch('csv', 'stock', 'wrong-kind', me, '[]',
    '[{"ref":"NX-5","product":"Celsius","kind":"refill","delta":4,"observedAt":"2026-12-11T12:00:00Z","key":"s4"}]')), '22023', 'a refill in a stock file');

  -- Refills and removals keep whether the value is a change or a verified count after service.
  r := public.import_batch(t.batch('csv', 'refill', 'refill-1', me, '[]',
    '[{"ref":"NX-5","product":"Celsius","kind":"refill","delta":6,"observedAt":"2026-12-12T09:00:00Z","key":"f1"},
      {"ref":"NX-5","product":"Celsius","kind":"removal","delta":-2,"observedAt":"2026-12-12T09:00:00Z","key":"f2"},
      {"ref":"NX-5","product":"Celsius","kind":"count","remaining":8,"observedAt":"2026-12-12T09:05:00Z","key":"f3"}]'), true);
  assert (r->>'rowsNew')::int = 3, 'three service rows';
  assert exists (select 1 from public.observations where dedupe_key = 'import:csv:f1' and kind = 'refill' and delta = 6), 'a refill delta';
  assert exists (select 1 from public.observations where dedupe_key = 'import:csv:f2' and kind = 'removal' and delta = -2), 'a removal delta';
  assert exists (select 1 from public.observations where dedupe_key = 'import:csv:f3' and kind = 'count' and remaining_count = 8), 'a verified count';
  perform t.expect_error(format('select public.import_batch(%L::jsonb, false)', t.batch('csv', 'refill', 'refill-bad', me, '[]',
    '[{"ref":"NX-5","product":"Celsius","kind":"refill","delta":-1,"observedAt":"2026-12-12T09:00:00Z","key":"f4"}]')), '23514', 'a refill adds units');

  -- Rows that can't be placed are held, not guessed.
  r := public.import_batch(t.batch('csv', 'stock', 'unplaced', me, '[]',
    '[{"ref":"NX-404","product":"Celsius","kind":"count","remaining":2,"observedAt":"2026-12-13T12:00:00Z","key":"u1"},
      {"ref":"NX-5","product":"Never Heard Of It","kind":"count","remaining":2,"observedAt":"2026-12-13T12:00:00Z","key":"u2"}]'), true);
  assert (r->>'rowsHeld')::int = 2 and (r->>'rowsNew')::int = 0, 'an unknown machine or product is held: ' || r::text;

  -- Writes outside the function are refused; a hand-added machine gets a database id too.
  perform t.expect_error($q$insert into public.sales (machine_id, quantity, sold_at) values (1, 1, now())$q$, '42501', 'a direct sales insert');
  perform t.expect_error($q$delete from public.imports$q$, '42501', 'a direct import delete');
  insert into public.machines (name, building, latitude, longitude, org_id) values ('Hand-added', 'Perkins', 36.0021, -78.9385, duke);
  assert (select id from public.machines where name = 'Hand-added') > mid, 'hand-added machines get the next database id';
  perform t.expect_error(format($q$insert into public.machines (name, building, latitude, longitude, org_id) values ('Zero', 'x', 0, 0, %s)$q$, duke),
    '23514', 'a hand-added pin at 0, 0');
end $$;
reset role;

-- Another org: the same external id is its own machine, and it sees none of duke's imports or sales.
select t.act_as('b@acme.test');
set role authenticated;
do $$
declare r jsonb;
begin
  r := public.import_batch(t.batch('csv', 'assortment', 'plano-1',
    '[{"ref":"EXT-1","externalId":"EXT-1","name":"Perkins Lobby","latitude":35.9001,"longitude":-78.9001}]', '[]', '[]'), true);
  assert (r->>'machinesNew')::int = 1, 'the same external id in another org is a different machine';
  assert (select count(*) from public.imports where file_digest is not null) = 1, 'acme sees only its own imports';
  assert not exists (select 1 from public.sales where source = 'nayax'), 'acme sees no duke sales';
end $$;
reset role;

select t.act_as('anon');
set role anon;
do $$ begin
  perform t.expect_error(format('select public.import_batch(%L::jsonb, false)', t.batch('csv', 'stock', 'anon', '[]', '[]', '[]')), '42501', 'anon imports');
end $$;
reset role;

-- As the owner: one machine per org, provider and external id, whatever the path; explicit ids keep the sequence ahead.
do $$
declare duke bigint := (select id from public.organizations where slug = 'duke');
begin
  perform t.expect_error(format($q$insert into public.machines (name, building, latitude, longitude, org_id, source_provider, external_id)
    values ('dup', 'x', 36.0, -78.9, %s, 'csv', 'EXT-1')$q$, duke), '23505', 'a second machine with the same external id');
  insert into public.machines (id, name, building, latitude, longitude, org_id) values (5000, 'Explicit', 'x', 36.0, -78.9, duke);
  insert into public.machines (name, building, latitude, longitude, org_id) values ('After explicit', 'x', 36.0, -78.9, duke);
  assert (select id from public.machines where name = 'After explicit') > 5000, 'an explicit id moves the sequence past it';
end $$;
select 'imports.test.sql: ok' as result;
