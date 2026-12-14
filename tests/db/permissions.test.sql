-- P01–P04 + B13: what anon, a signed-in non-member, operator A (duke) and operator B (acme) can read and write.
\set ON_ERROR_STOP on

-- Shared fixture for the write checks (as owner).
insert into public.observations (machine_id, product_id, kind, source, observed_at, dedupe_key)
values (900, (select id from public.products where name = 'Takis'), 'sighting', 'operator', now(), 'acme-fixture');

-- ---------------------------- anon ----------------------------
select t.act_as('anon');
set role anon;
do $$ begin
  assert (select count(*) from public.machines) = 3, 'anon reads the published catalog';
  assert (select count(*) from public.machine_inventory) > 0, 'anon reads assortment';
  assert (select count(*) from public.public_item_evidence) > 0, 'anon reads the public evidence projection';
  perform t.expect_error('select 1 from public.observations', '42501', 'anon reads raw observations');
  perform t.expect_error('select 1 from public.analytics_events', '42501', 'anon reads analytics');
  perform t.expect_error('select 1 from public.sales', '42501', 'anon reads sales');
  perform t.expect_error('select 1 from public.imports', '42501', 'anon reads imports');
  perform t.expect_error('select 1 from public.audit_log', '42501', 'anon reads the audit log');
  perform t.expect_error('select 1 from public.operators', '42501', 'anon reads operators');
  perform t.expect_error('select 1 from public.organizations', '42501', 'anon lists organizations');
  perform t.expect_error('truncate public.machines', '42501', 'anon truncates the catalog (TRUNCATE ignores RLS)');
  assert (select count(*) from public.current_org_ids()) = 0, 'anon has no org';
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp) values ('search_performed', 'x', now())$q$, '42501', 'anon direct analytics insert (must go through /api/track)');
  perform t.expect_error($q$insert into public.observations (machine_id, product_id, kind, source, observed_at) values (1, 1, 'sighting', 'student', now())$q$, '42501', 'anon direct observation insert');
  perform t.expect_error($q$insert into public.public_item_evidence (machine_id, product_id, kind, source) values (1, 1, 'sighting', 'operator')$q$, '42501', 'anon write through the public view');
  perform t.expect_error($q$insert into public.machine_inventory (machine_id, product_id) values (2, 1)$q$, '42501', 'anon inventory insert');
  perform t.expect_error($q$update public.machines set name = 'pwned' where id = 1$q$, '42501', 'anon catalog update');
  perform t.expect_error($q$select public.log_audit('anon.try', 'x')$q$, '42501', 'anon audit write');
end $$;
reset role;
do $$ begin
  assert (select name from public.machines where id = 1) = 'Wilkinson', 'anon update changed nothing';
  assert not exists (select 1 from public.audit_log where action = 'anon.try'), 'anon cannot write audit rows';
end $$;

-- ---------------------- signed in, not an operator ----------------------
select t.act_as('nobody@example.test');
set role authenticated;
do $$ begin
  assert (select count(*) from public.analytics_events) = 0, 'non-member cannot read analytics';
  assert (select count(*) from public.observations) = 0, 'non-member cannot read observations';
  assert (select count(*) from public.sales) = 0, 'non-member cannot read sales';
  perform t.expect_error($q$insert into public.machines (id, name, building, latitude, longitude) values (5, 'x', 'x', 0, 0)$q$, '42501', 'non-member machine insert');
  perform public.log_audit('nobody.try', 'x');
end $$;
reset role;
do $$ begin assert not exists (select 1 from public.audit_log where action = 'nobody.try'), 'non-member cannot write audit rows'; end $$;

-- ---------------------------- operator A (duke) ----------------------------
select t.act_as('a@duke.test');
set role authenticated;
do $$
declare duke bigint := (select * from public.current_org_ids());
begin
  assert duke is not null, 'operator A resolves an org';
  assert (select count(*) from public.analytics_events) = 1, 'A reads only duke analytics';
  assert (select count(*) from public.sales) = 1, 'A reads only duke sales';
  assert not exists (select 1 from public.observations where org_id is distinct from duke), 'A reads only duke observations';
  assert not exists (select 1 from public.observations where dedupe_key = 'acme-fixture'), 'A cannot see acme evidence';

  -- Writes for duke's machines work and are stamped with duke's org whatever the client sends.
  insert into public.observations (machine_id, product_id, kind, source, observed_at, remaining_count)
    values (1, (select id from public.products where name = 'Sprite'), 'count', 'operator', now(), 4);
  perform t.expect_error($q$insert into public.observations (machine_id, product_id, kind, source, observed_at) values (1, 1, 'sighting', 'student', now())$q$, '42501', 'operator posing as a student source');

  -- Cross-org writes are denied.
  perform t.expect_error($q$insert into public.observations (machine_id, product_id, kind, source, observed_at) values (900, (select id from public.products where name = 'Takis'), 'count', 'operator', now())$q$, '42501', 'A writes evidence for acme machine');
  perform t.expect_error($q$insert into public.machine_inventory (machine_id, product_id, org_id) values (900, (select id from public.products where name = 'Sprite'), (select * from public.current_org_ids()))$q$, '42501', 'A attaches inventory to acme machine under duke org');
  perform t.expect_error($q$insert into public.sales (machine_id, quantity, org_id) values (900, 1, (select * from public.current_org_ids()))$q$, '42501', 'A attaches sales to acme machine under duke org');
  perform t.expect_error($q$insert into public.machines (id, name, building, latitude, longitude, org_id) values (6, 'x', 'x', 0, 0, (select id from public.organizations where slug = 'acme'))$q$, '42501', 'A creates a machine in acme');
  update public.machines set name = 'pwned' where id = 900;
  update public.observations set moderation_state = 'rejected' where dedupe_key = 'acme-fixture';

  -- B13: org resolution plus a persisted audit row.
  perform public.log_audit('catalog.machine.update', '1', '{"field":"name"}');
end $$;
reset role;
do $$ begin
  assert (select name from public.machines where id = 900) = 'Acme Lobby', 'A cannot edit acme machine';
  assert (select moderation_state from public.observations where dedupe_key = 'acme-fixture') = 'accepted', 'A cannot moderate acme evidence';
  assert (select count(*) from public.audit_log where action = 'catalog.machine.update' and actor_email = 'a@duke.test'
            and org_id = (select id from public.organizations where slug = 'duke')) = 1, 'audit row persisted with actor and org';
  assert (select org_id from public.observations where remaining_count = 4) = (select id from public.organizations where slug = 'duke'), 'org stamped from the machine';
end $$;

-- ---------------------------- operator B (acme) ----------------------------
select t.act_as('b@acme.test');
set role authenticated;
do $$ begin
  assert (select count(*) from public.analytics_events) = 1, 'B reads only acme analytics';
  assert (select count(*) from public.audit_log) = 0, 'B cannot read duke audit rows';
  assert (select count(*) from public.observations) >= 1, 'B reads acme evidence';
  assert not exists (select 1 from public.observations where machine_id <> 900), 'all of it on the acme machine';
  update public.machine_inventory set available = false where machine_id = 1;
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.machine_inventory where machine_id = 1 and available) = 2, 'B cannot change duke inventory';
end $$;

select 'permissions.test.sql: ok' as result;
