-- B07: where the person said they were when they searched, kept apart from the first result (building_id on
-- searches), the requested building (desired_building) and the campaign placement. Optional and chosen by the
-- person, never derived from location or a URL. Older rows stay null: their origin is unknown.
alter table public.analytics_events
  add column if not exists origin_building text;

-- A building name, never coordinates.
alter table public.analytics_events drop constraint if exists analytics_events_origin_building_check;
alter table public.analytics_events
  add constraint analytics_events_origin_building_check
  check (origin_building is null or (length(origin_building) <= 200 and origin_building !~ '\d{1,3}\.\d{3,}'));
