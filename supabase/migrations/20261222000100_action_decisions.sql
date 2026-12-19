-- R03: an operator's decision on a suggestion (accepted, rejected or deferred) with their reason, saved with the
-- suggestion as it stood: the action, product, building, machine, window, model version, score and the counts
-- behind it. Rows are written only through record_action_decision(), which stamps the org and actor from the
-- signed-in operator and cleans the reason, and are kept as written by every role: a later decision on the same
-- suggestion is a new row, so the history of what was decided and why stays.
--
-- Apply after 20260618000000_org_isolation.sql (organizations, operators, is_org_member).
-- Rollback: drop function public.record_action_decision(text, text, text, text, bigint, text, text, text, int, numeric, jsonb, timestamptz, timestamptz);
--           drop table public.action_decisions; drop function public.action_decisions_guard();

create table if not exists public.action_decisions (
  id            bigint      generated always as identity primary key,
  org_id        bigint      not null references public.organizations(id),
  action_id     text        not null check (action_id ~ '^[a-z_]+:[a-z0-9-]*:[a-z0-9-]*$' and char_length(action_id) <= 200),
  action        text        not null check (action in ('fix_spelling', 'verify_inventory', 'refill_earlier', 'add', 'expand',
                                                       'investigate_site', 'rotate', 'adjust_slots', 'seasonal_change')),
  product       text        check (char_length(product) between 1 and 120),
  building      text        check (char_length(building) between 1 and 120),
  machine_id    bigint      references public.machines(id),
  decision      text        not null check (decision in ('accepted', 'rejected', 'deferred')),
  reason        text        not null check (char_length(reason) between 3 and 500),
  model_version text        not null check (char_length(model_version) between 1 and 40),
  score         smallint    check (score between 0 and 100),
  coverage      numeric(4,3) check (coverage between 0 and 1),
  evidence      jsonb       not null default '{}' check (jsonb_typeof(evidence) = 'object' and octet_length(evidence::text) <= 8192),
  window_from   timestamptz not null,
  window_until  timestamptz not null,
  decided_by    text        not null,
  decided_at    timestamptz not null default now(),
  check (window_until > window_from)
);
create index if not exists action_decisions_org_idx on public.action_decisions (org_id, action_id, decided_at desc);

alter table public.action_decisions enable row level security;
drop policy if exists "action_decisions_org_read" on public.action_decisions;
create policy "action_decisions_org_read" on public.action_decisions
  for select using (public.is_org_member(org_id));

revoke all on public.action_decisions from public, anon, authenticated;
grant select on public.action_decisions to authenticated;
grant all on public.action_decisions to service_role;

-- Every role, the owner included: no edit, delete or truncate.
create or replace function public.action_decisions_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'decisions are kept as written; record a new one instead' using errcode = '55000';
end;
$$;
drop trigger if exists action_decisions_guard on public.action_decisions;
create trigger action_decisions_guard before update or delete on public.action_decisions
  for each row execute function public.action_decisions_guard();
drop trigger if exists action_decisions_no_truncate on public.action_decisions;
create trigger action_decisions_no_truncate before truncate on public.action_decisions
  for each statement execute function public.action_decisions_guard();

-- Record a decision for the signed-in operator's org. The machine, when given, must be the org's own. The reason is
-- trimmed and control characters become spaces; the evidence is the suggestion's counts, never free text.
create or replace function public.record_action_decision(
  p_action_id text, p_action text, p_product text, p_building text, p_machine bigint, p_decision text, p_reason text,
  p_model text, p_score int, p_coverage numeric, p_evidence jsonb, p_from timestamptz, p_until timestamptz)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_email text := auth.jwt() ->> 'email'; v_org bigint; v_id bigint;
begin
  select org_id into v_org from public.operators where email = v_email and org_id is not null limit 1;
  if v_org is null then
    raise exception 'this account has no organization' using errcode = '42501';
  end if;
  if p_machine is not null and not exists (select 1 from public.machines where id = p_machine and org_id = v_org) then
    raise exception 'no such machine in your organization' using errcode = '42501';
  end if;
  insert into public.action_decisions (org_id, action_id, action, product, building, machine_id, decision, reason,
    model_version, score, coverage, evidence, window_from, window_until, decided_by)
  values (v_org, p_action_id, p_action, nullif(btrim(p_product), ''), nullif(btrim(p_building), ''), p_machine, p_decision,
    btrim(regexp_replace(coalesce(p_reason, ''), '[[:cntrl:][:space:]]+', ' ', 'g')),
    p_model, p_score, p_coverage, coalesce(p_evidence, '{}'::jsonb), p_from, p_until, v_email)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.record_action_decision(text, text, text, text, bigint, text, text, text, int, numeric, jsonb, timestamptz, timestamptz) from public, anon;
grant execute on function public.record_action_decision(text, text, text, text, bigint, text, text, text, int, numeric, jsonb, timestamptz, timestamptz) to authenticated, service_role;
