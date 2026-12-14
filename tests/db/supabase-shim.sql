-- Minimal stand-in for the parts of Supabase the migrations rely on, so they run on a plain, disposable
-- Postgres: the anon/authenticated/service_role roles, auth.jwt()/auth.role(), and Supabase's default grants
-- (every role may touch every table; RLS decides). Tests set claims with set_config('request.jwt.claims', ...).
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
alter default privileges in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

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
