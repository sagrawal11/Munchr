-- S03 on a legacy upgrade: old events stay readable with no intent; new fields accept only known values.
\set ON_ERROR_STOP on
do $$ begin
  assert (select count(*) from public.analytics_events where intent_type is null and matcher_version is null) = 2, 'legacy events kept, intent unknown';
  insert into public.analytics_events (event_type, session_id, timestamp, intent_type, intent_source, intent_ids, product_id, matcher_version)
    values ('search_performed', 's', now(), 'family', 'alias', 'coca-cola,diet-coke', 'coca-cola', 'm2-2026-12-13');
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, intent_type) values ('search_performed', 's', now(), 'guess')$q$, '23514', 'unknown intent type');
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, intent_ids) values ('search_performed', 's', now(), 'Diet Coke; drop table')$q$, '23514', 'free text in intent ids');
end $$;
select 'events.test.sql: ok' as result;
