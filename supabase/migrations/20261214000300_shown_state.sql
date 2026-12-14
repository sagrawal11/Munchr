-- E04 reliability: the stock state a result showed (for its best matching product) when the person opened it or
-- took directions, so a later "Did you find it?" answer can be compared with what they were told.
alter table public.analytics_events
  add column if not exists shown_state text;

alter table public.analytics_events drop constraint if exists analytics_events_shown_state_check;
alter table public.analytics_events
  add constraint analytics_events_shown_state_check
  check (shown_state is null or shown_state in ('available', 'previously_seen', 'unknown', 'conflict', 'sold_out'));
