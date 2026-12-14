-- The Supabase default before 2026-10-30, as on projects created earlier (the hosted Munchr project): every
-- new public table, sequence and function was granted to all API roles, and RLS alone held writes back.
-- Applied only on the legacy-upgrade path, before the old migrations.
alter default privileges in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role, public;
