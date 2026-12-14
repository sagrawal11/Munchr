-- Minimal stand-in for the parts of Supabase the migrations rely on, so they run on a plain, disposable
-- Postgres: the anon/authenticated/service_role roles and auth.jwt()/auth.role(). Default privileges match
-- the current Supabase default: new public tables are NOT granted to the API roles and PUBLIC can't execute
-- new functions, so migrations must grant explicitly. legacy-auto-expose.sql adds the older behaviour for
-- the upgrade path. Tests set claims with set_config('request.jwt.claims', ...).
do $$ begin create role anon nologin noinherit;          exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin noinherit; exception when duplicate_object then null; end $$;
do $$ begin create role service_role nologin noinherit bypassrls; exception when duplicate_object then null; end $$;

create schema if not exists auth;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create or replace function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;

grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;
alter default privileges in schema public revoke execute on functions from public;

-- Test helpers (not part of Supabase).
create schema if not exists t;
grant usage on schema t to anon, authenticated, service_role;

-- Run stmt as the current role and require it to fail with exactly this SQLSTATE.
create or replace function t.expect_error(stmt text, expected text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlstate <> expected then
      raise exception '[%] expected SQLSTATE %, got % (%)', label, expected, sqlstate, sqlerrm;
    end if;
    return;
  end;
  raise exception '[%] expected SQLSTATE %, but the statement succeeded', label, expected;
end;
$$;

-- Act as someone: 'anon', or an authenticated user by email.
create or replace function t.act_as(who text) returns void language plpgsql as $$
begin
  if who = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', false);
  else
    perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'email', who)::text, false);
  end if;
end;
$$;
grant execute on all functions in schema t to anon, authenticated, service_role;
