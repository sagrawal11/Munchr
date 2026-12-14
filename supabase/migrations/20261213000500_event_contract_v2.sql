-- E01–E03: event contract v2 (docs/analytics-events.md). All nullable or defaulted: v1 rows stay readable
-- exactly as they were, with no manufactured search links. Values are validated again by /api/track.
-- Rollback: drop the added columns and constraints.
alter table public.analytics_events
  add column if not exists event_id         uuid,            -- client-generated; a retry reuses it (dedupe)
  add column if not exists schema_version   smallint,        -- null = v1
  add column if not exists search_id        uuid,            -- links clicks, directions and reports to one search
  add column if not exists result_rank      smallint,        -- 1-based position of the chosen result
  add column if not exists distance_band    text,            -- coarse, computed on the device; never coordinates
  add column if not exists eligible_count   integer,         -- shown results not reported sold out or disputed
  add column if not exists desired_building text,            -- where the student wants it (requests)
  add column if not exists campaign         text,
  add column if not exists placement        text,
  add column if not exists landing_route    text,
  add column if not exists is_test          boolean not null default false;  -- internal testing, excluded from reports

alter table public.analytics_events
  add constraint analytics_event_id_unique unique (event_id),
  add constraint analytics_schema_version_check check (schema_version is null or schema_version between 1 and 99),
  add constraint analytics_rank_check check (result_rank is null or result_rank between 1 and 500),
  add constraint analytics_distance_band_check check (distance_band is null or distance_band in ('under_100m', '100_250m', '250_500m', '500m_1km', 'over_1km')),
  add constraint analytics_eligible_check check (eligible_count is null or eligible_count >= 0),
  add constraint analytics_campaign_check check (
    coalesce(campaign, 'x') ~ '^[a-z0-9_-]{1,40}$' and coalesce(placement, 'x') ~ '^[a-z0-9_-]{1,40}$' and
    coalesce(landing_route, '/') ~ '^/[a-z0-9/_-]{0,60}$'),
  add constraint analytics_desired_building_check check (desired_building is null or length(desired_building) <= 200);

create index if not exists analytics_search_idx on public.analytics_events (search_id) where search_id is not null;
