-- Clean install: every migration applies to an empty database and the new objects exist and are empty.
\set ON_ERROR_STOP on
do $$ begin
  assert to_regclass('public.observations') is not null, 'observations exists';
  assert to_regclass('public.public_item_evidence') is not null, 'public_item_evidence exists';
  assert (select count(*) from public.observations) = 0, 'no fabricated evidence on a clean install';
  assert (select count(*) from information_schema.columns where table_name = 'analytics_events' and column_name in ('intent_type', 'intent_source', 'intent_ids', 'matcher_version')) = 4, 'search intent columns exist';
  assert not exists (select 1 from pg_policies where tablename = 'analytics_events' and policyname = 'anon_insert'), 'legacy anon insert removed';
end $$;
select 'clean-install.test.sql: ok' as result;
