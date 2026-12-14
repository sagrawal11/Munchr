-- E04 local gap: why a product search from a chosen building had no usable match nearby, classified on the device
-- when the search happened (lib/search.js localGapFields). null = not a product search, or no building chosen.
alter table public.analytics_events
  add column if not exists local_gap text;

alter table public.analytics_events drop constraint if exists analytics_events_local_gap_check;
alter table public.analytics_events
  add constraint analytics_events_local_gap_check
  check (local_gap is null or local_gap in ('none', 'distance', 'access', 'stockout', 'assortment'));
