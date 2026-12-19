-- O04: monthly publication snapshots. Saved only through save_report_snapshot(), which stamps the org and actor
-- server-side; never edited or deleted, by anyone; a draft is marked reviewed once, by a named member of its org.
\set ON_ERROR_STOP on

select t.act_as('a@duke.test');
set role authenticated;
do $$
declare v uuid;
begin
  v := public.save_report_snapshot('2026-11-01', '{"topSearches":[{"product":"Celsius","count":12}]}'::jsonb);
  assert (select status from public.report_snapshots where id = v) = 'draft', 'saved as a draft';
  assert (select created_by from public.report_snapshots where id = v) = 'a@duke.test', 'actor stamped';
  assert (select org_id from public.report_snapshots where id = v) = (select id from public.organizations where slug = 'duke'), 'org stamped';
  perform t.expect_error($q$select public.save_report_snapshot('2026-11-15', '{}'::jsonb)$q$, '23514', 'a month starts on the 1st');
  perform t.expect_error($q$insert into public.report_snapshots (org_id, month, data, created_by) values (1, '2026-10-01', '{}', 'x')$q$, '42501', 'direct insert');
  perform t.expect_error(format($q$update public.report_snapshots set data = '{}' where id = %L$q$, v), '42501', 'direct edit');
  perform t.expect_error(format($q$delete from public.report_snapshots where id = %L$q$, v), '42501', 'direct delete');
  perform public.review_report_snapshot(v);
  assert (select status = 'reviewed' and reviewed_by = 'a@duke.test' and reviewed_at is not null from public.report_snapshots where id = v), 'reviewed by name';
  perform t.expect_error(format($q$select public.review_report_snapshot(%L)$q$, v), '55000', 'reviewed twice');
  perform public.save_report_snapshot('2026-11-01', '{"topSearches":[]}'::jsonb); -- a later draft of the same month is a new row
  assert (select count(*) from public.report_snapshots where month = '2026-11-01') = 2, 'earlier snapshot kept';
end $$;
reset role;

-- Another org sees none of it and can't review it; anon can't read or save.
select t.act_as('b@acme.test');
set role authenticated;
do $$ begin
  assert (select count(*) from public.report_snapshots) = 0, 'other org sees no snapshots';
end $$;
reset role;
do $$
declare v uuid := (select id from public.report_snapshots where status = 'draft' limit 1);
begin
  perform set_config('t.snapshot', v::text, false);
end $$;
select t.act_as('b@acme.test');
set role authenticated;
do $$ begin
  perform t.expect_error(format($q$select public.review_report_snapshot(%L)$q$, current_setting('t.snapshot')), '42501', 'other org reviews');
end $$;
reset role;
select t.act_as('anon');
set role anon;
do $$ begin
  perform t.expect_error('select 1 from public.report_snapshots', '42501', 'anon reads snapshots');
  perform t.expect_error($q$select public.save_report_snapshot('2026-11-01', '{}'::jsonb)$q$, '42501', 'anon saves');
end $$;
reset role;

-- Not even the owner can rewrite or delete one, or re-date a draft while marking it reviewed.
do $$
declare v uuid := current_setting('t.snapshot')::uuid;
begin
  perform t.expect_error(format($q$update public.report_snapshots set data = '{"edited":true}' where id = %L$q$, v), '55000', 'owner edits data');
  perform t.expect_error(format($q$update public.report_snapshots set month = '2026-10-01', status = 'reviewed' where id = %L$q$, v), '55000', 'owner re-dates on review');
  perform t.expect_error(format($q$delete from public.report_snapshots where id = %L$q$, v), '55000', 'owner deletes');
  assert (select status from public.report_snapshots where id = v) = 'draft', 'the other org''s attempt changed nothing';
end $$;
select 'publication.test.sql: ok' as result;
