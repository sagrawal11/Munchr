-- S03: record what a search meant when it happened, so reports never re-guess from text after aliases or
-- the catalog change. All nullable: older events stay readable exactly as they were (their mapping is
-- uncertain and reports treat them that way). Values mirror INTENT_TYPES / INTENT_SOURCES in lib/matcher.js
-- and are validated again by /api/track. Rollback: drop the four columns.
alter table public.analytics_events
  add column if not exists intent_type     text,
  add column if not exists intent_source   text,
  add column if not exists intent_ids      text,   -- comma-separated stable ids (products, buildings or candidates)
  add column if not exists matcher_version text;

alter table public.analytics_events
  add constraint analytics_intent_type_check check (intent_type is null or intent_type in
    ('product', 'family', 'category', 'building', 'ambiguous', 'unknown', 'empty')),
  add constraint analytics_intent_source_check check (intent_source is null or intent_source in
    ('suggestion', 'correction', 'clarification', 'alias', 'exact', 'tokens', 'category', 'substring', 'machine_name')),
  add constraint analytics_intent_ids_check check (intent_ids is null or (length(intent_ids) <= 1000 and intent_ids ~ '^[a-z0-9-]+(,[a-z0-9-]+)*$')),
  add constraint analytics_matcher_version_check check (matcher_version is null or matcher_version ~ '^[a-z0-9-]{1,40}$');
