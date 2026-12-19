-- S03 on a legacy upgrade: old events stay readable with no intent; new fields accept only known values.
\set ON_ERROR_STOP on
do $$ begin
  assert (select count(*) from public.analytics_events where intent_type is null and matcher_version is null) = 2, 'legacy events kept, intent unknown';
  insert into public.analytics_events (event_type, session_id, timestamp, intent_type, intent_source, intent_ids, product_id, matcher_version)
    values ('search_performed', 's', now(), 'family', 'alias', 'coca-cola,diet-coke', 'coca-cola', 'm2-2026-12-13');
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, intent_type) values ('search_performed', 's', now(), 'guess')$q$, '23514', 'unknown intent type');
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, intent_ids) values ('search_performed', 's', now(), 'Diet Coke; drop table')$q$, '23514', 'free text in intent ids');
end $$;
-- E01–E03 contract v2: old rows read as v1 with no search link; a retried event_id is stored once; links and
-- campaign fields hold only closed values; coordinates can't hide in the distance band.
do $$ begin
  assert not exists (select 1 from public.analytics_events where schema_version is null and (search_id is not null or is_test)),
    'v1 rows keep no manufactured search link and are not test rows';
  insert into public.analytics_events (event_type, session_id, timestamp, event_id, schema_version, search_id, result_rank, distance_band)
    values ('directions_clicked', 's', now(), '6f1c2b1e-8a4d-4c3e-9b2a-1d2e3f4a5b6c', 2, gen_random_uuid(), 1, '100_250m');
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, event_id) values ('directions_clicked', 's', now(), '6f1c2b1e-8a4d-4c3e-9b2a-1d2e3f4a5b6c')$q$, '23505', 'same event_id twice');
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, distance_band) values ('machine_clicked', 's', now(), '36.0012,-78.9381')$q$, '23514', 'coordinates as a distance band');
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, landing_route) values ('app_opened', 's', now(), 'https://evil.example/')$q$, '23514', 'landing route must be a path');
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, campaign) values ('app_opened', 's', now(), 'Free text campaign')$q$, '23514', 'campaign must be a slug');
end $$;
-- B07: where someone said they were is its own field; older rows keep no origin; coordinates can't pass as one.
do $$ begin
  assert not exists (select 1 from public.analytics_events where origin_building is not null and schema_version is null),
    'older rows have no manufactured origin';
  insert into public.analytics_events (event_type, session_id, timestamp, schema_version, building_id, origin_building)
    values ('search_performed', 's', now(), 2, 'French Family Science Center', 'Wilkinson Building');
  assert (select origin_building from public.analytics_events where building_id = 'French Family Science Center' and schema_version = 2) = 'Wilkinson Building',
    'origin stored apart from the first result';
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, origin_building) values ('no_results_returned', 's', now(), '36.0012, -78.9381')$q$, '23514', 'coordinates as an origin');
end $$;
-- E04: the local gap holds only its closed set of reasons.
do $$ begin
  insert into public.analytics_events (event_type, session_id, timestamp, origin_building, local_gap, distance_band)
    values ('search_performed', 's', now(), 'Wilkinson', 'distance', '500m_1km');
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, local_gap) values ('search_performed', 's', now(), 'near Perkins')$q$, '23514', 'free text as a local gap');
end $$;
-- E04 reliability: the shown state holds only stock states.
do $$ begin
  insert into public.analytics_events (event_type, session_id, timestamp, machine_id, shown_state) values ('directions_clicked', 's', now(), '4', 'available');
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, shown_state) values ('directions_clicked', 's', now(), 'probably there')$q$, '23514', 'free text as a shown state');
end $$;
-- H03: distance bands in feet; rows stored in the older metre bands stay valid; anything else is refused.
do $$ begin
  insert into public.analytics_events (event_type, session_id, timestamp, distance_band) values
    ('search_performed', 's', now(), 'under_250ft'), ('directions_clicked', 's', now(), '1000_2000ft'), ('directions_clicked', 's', now(), '2000ft_plus');
  insert into public.analytics_events (event_type, session_id, timestamp, distance_band) values ('directions_clicked', 's', now(), 'over_1km');
  perform t.expect_error($q$insert into public.analytics_events (event_type, session_id, timestamp, distance_band) values ('directions_clicked', 's', now(), '312ft')$q$, '23514', 'an exact distance as a band');
end $$;
-- Popular right now: only catalog products 3+ different sessions searched in 14 days, never test traffic or older
-- searches, callable by the public app, which still can't read the events themselves.
-- Recent and on or after the public start (2027-01-06), whichever is later, so this holds before and after it.
\set recent 'greatest(now(), timestamptz ''2027-01-07 12:00:00Z'')'
insert into public.analytics_events (event_type, session_id, timestamp, intent_type, product_id, is_test) values
  ('search_performed', 'p1', :recent, 'product', 'kit-kat', false), ('search_performed', 'p2', :recent, 'product', 'kit-kat', false),
  ('search_performed', 'p3', :recent, 'product', 'kit-kat', false), ('search_performed', 'p3', :recent, 'product', 'kit-kat', false),
  ('search_performed', 'p1', :recent, 'product', 'snickers', false), ('search_performed', 'p2', :recent, 'product', 'snickers', false),
  ('search_performed', 'p1', now() - interval '20 days', 'product', 'twix', false), ('search_performed', 'p2', now() - interval '20 days', 'product', 'twix', false),
  ('search_performed', 'p3', now() - interval '20 days', 'product', 'twix', false),
  ('search_performed', 'p1', :recent, 'product', 'skittles', true), ('search_performed', 'p2', :recent, 'product', 'skittles', true),
  ('search_performed', 'p3', :recent, 'product', 'skittles', true),
  ('search_performed', 'p1', :recent, 'building', 'perkins', false), ('search_performed', 'p2', :recent, 'building', 'perkins', false),
  ('search_performed', 'p3', :recent, 'building', 'perkins', false);
insert into public.analytics_events (event_type, session_id, timestamp, intent_type, intent_source, product_id) values
  ('search_performed', 'p1', :recent, 'product', 'popular', 'm-and-ms'), ('search_performed', 'p2', :recent, 'product', 'popular', 'm-and-ms'),
  ('search_performed', 'p3', :recent, 'product', 'popular', 'm-and-ms');
insert into public.analytics_events (event_type, session_id, timestamp, intent_type, product_id) values
  ('search_performed', 'p1', timestamptz '2027-01-05 23:59 America/New_York', 'product', 'reeses'),
  ('search_performed', 'p2', timestamptz '2027-01-05 23:59 America/New_York', 'product', 'reeses'),
  ('search_performed', 'p3', timestamptz '2027-01-05 23:59 America/New_York', 'product', 'reeses');
set role anon;
do $$ begin
  assert (select sessions from public.popular_products() where product_id = 'kit-kat') = 3, 'three different sessions count once each';
  assert not exists (select 1 from public.popular_products() where product_id in ('snickers', 'twix', 'skittles', 'perkins', 'm-and-ms')),
    'under three sessions, older than 14 days, test traffic, non-product searches and taps on the list itself are left out';
  assert not exists (select 1 from public.popular_products() where product_id = 'reeses'), 'searches before the public start left out';
  assert not exists (select 1 from public.popular_products(-1)), 'scoped to one org';
  perform t.expect_error($q$select 1 from public.analytics_events$q$, '42501', 'the public app still cannot read events');
end $$;
reset role;
select 'events.test.sql: ok' as result;
