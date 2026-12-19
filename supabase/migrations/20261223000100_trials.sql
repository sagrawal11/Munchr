-- X01: an accepted suggestion becomes a trial record, written before the change is made: the hypothesis, owner, scope,
-- product added and displaced, the machine and a comparison machine, baseline and trial dates, the primary measure,
-- guardrails, other planned changes and the review date. The plan is written once, through plan_trial(), and kept
-- as written. The outcome (expand, continue, revise, reverse or inconclusive) with its reason and operating cost is
-- added once, after the trial starts; failed and inconclusive trials stay, so recommendation quality is judged on
-- all of them (X02). A partner reviews the case study (X03) once there's an outcome, before their name or numbers go
-- into anything public.
--
-- Apply after 20261222000100_action_decisions.sql.
-- Rollback: drop function public.plan_trial(bigint, text, text, text, text, text, bigint, bigint, date, date, date, date, text, text, date, text),
--                         public.record_trial_outcome(bigint, text, text, text), public.review_trial_case(bigint), public.operator_org();
--           drop table public.trials; drop function public.trials_guard(), public.clean_note(text);

-- Free text from an operator: trimmed, runs of whitespace and control characters become one space.
create or replace function public.clean_note(p text) returns text language sql immutable as $$
  select nullif(btrim(regexp_replace(coalesce(p, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), '')
$$;

create table if not exists public.trials (
  id                    bigint      generated always as identity primary key,
  org_id                bigint      not null references public.organizations(id),
  decision_id           bigint      not null references public.action_decisions(id),
  hypothesis            text        not null check (char_length(hypothesis) between 10 and 500),
  owner                 text        not null check (char_length(owner) between 2 and 120),
  scope                 text        not null check (char_length(scope) between 3 and 300),
  product_added         text        not null check (char_length(product_added) between 1 and 120),
  product_displaced     text        check (char_length(product_displaced) between 1 and 120),
  machine_id            bigint      not null references public.machines(id),
  comparison_machine_id bigint      references public.machines(id),
  baseline_from         date        not null,
  baseline_to           date        not null,
  starts_on             date        not null,
  ends_on               date        not null,
  primary_metric        text        not null check (primary_metric in ('revenue_per_day', 'units_per_day', 'local_gap_rate', 'find_rate')),
  guardrails            text        not null check (char_length(guardrails) between 3 and 500),
  other_changes         text        check (char_length(other_changes) <= 500),
  review_on             date        not null,
  created_by            text        not null,
  created_at            timestamptz not null default now(),
  outcome               text        check (outcome in ('expand', 'continue', 'revise', 'reverse', 'inconclusive')),
  outcome_reason        text        check (char_length(outcome_reason) between 3 and 500),
  cost_note             text        check (char_length(cost_note) <= 300),
  outcome_by            text,
  outcome_at            timestamptz,
  partner_reviewed_by   text,
  partner_reviewed_at   timestamptz,
  check (comparison_machine_id is distinct from machine_id),
  check (baseline_from <= baseline_to and baseline_to < starts_on and starts_on <= ends_on and review_on >= starts_on),
  -- Planned before the change: a trial can't start before the campus day it was recorded.
  check (starts_on >= (created_at at time zone 'America/New_York')::date),
  check ((outcome is null) = (outcome_reason is null) and (outcome is null) = (outcome_by is null) and (outcome is null) = (outcome_at is null)),
  check ((partner_reviewed_by is null) = (partner_reviewed_at is null)),
  check (partner_reviewed_at is null or outcome is not null)
);
create index if not exists trials_org_idx on public.trials (org_id, starts_on desc);

alter table public.trials enable row level security;
drop policy if exists "trials_org_read" on public.trials;
create policy "trials_org_read" on public.trials for select using (public.is_org_member(org_id));

revoke all on public.trials from public, anon, authenticated;
grant select on public.trials to authenticated;
grant all on public.trials to service_role;

-- Every role, the owner included: the plan never changes; the outcome and the partner's review are each set once.
create or replace function public.trials_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'trials are kept, including failed and inconclusive ones' using errcode = '55000';
  end if;
  if (new.id, new.org_id, new.decision_id, new.hypothesis, new.owner, new.scope, new.product_added, new.product_displaced,
      new.machine_id, new.comparison_machine_id, new.baseline_from, new.baseline_to, new.starts_on, new.ends_on,
      new.primary_metric, new.guardrails, new.other_changes, new.review_on, new.created_by, new.created_at)
     is distinct from
     (old.id, old.org_id, old.decision_id, old.hypothesis, old.owner, old.scope, old.product_added, old.product_displaced,
      old.machine_id, old.comparison_machine_id, old.baseline_from, old.baseline_to, old.starts_on, old.ends_on,
      old.primary_metric, old.guardrails, old.other_changes, old.review_on, old.created_by, old.created_at) then
    raise exception 'a trial''s plan is kept as written' using errcode = '55000';
  end if;
  if old.outcome is not null and (new.outcome, new.outcome_reason, new.cost_note, new.outcome_by, new.outcome_at)
     is distinct from (old.outcome, old.outcome_reason, old.cost_note, old.outcome_by, old.outcome_at) then
    raise exception 'a trial''s outcome is recorded once' using errcode = '55000';
  end if;
  if old.partner_reviewed_by is not null and (new.partner_reviewed_by, new.partner_reviewed_at)
     is distinct from (old.partner_reviewed_by, old.partner_reviewed_at) then
    raise exception 'a case study is reviewed once' using errcode = '55000';
  end if;
  return new;
end;
$$;
drop trigger if exists trials_guard on public.trials;
create trigger trials_guard before update or delete on public.trials for each row execute function public.trials_guard();
drop trigger if exists trials_no_truncate on public.trials;
create trigger trials_no_truncate before truncate on public.trials for each statement execute function public.trials_guard();

-- The signed-in operator's org, or 42501.
create or replace function public.operator_org() returns bigint language plpgsql stable security definer set search_path = public as $$
declare v bigint;
begin
  select org_id into v from public.operators where email = auth.jwt() ->> 'email' and org_id is not null limit 1;
  if v is null then
    raise exception 'this account has no organization' using errcode = '42501';
  end if;
  return v;
end;
$$;
revoke execute on function public.operator_org() from public, anon;

create or replace function public.plan_trial(
  p_decision bigint, p_hypothesis text, p_owner text, p_scope text, p_product_added text, p_product_displaced text,
  p_machine bigint, p_comparison bigint, p_baseline_from date, p_baseline_to date, p_starts date, p_ends date,
  p_metric text, p_guardrails text, p_review date, p_other text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_org bigint := public.operator_org(); v_id bigint;
begin
  if not exists (select 1 from public.action_decisions where id = p_decision and org_id = v_org) then
    raise exception 'no such decision in your organization' using errcode = '42501';
  end if;
  if (select decision from public.action_decisions where id = p_decision) <> 'accepted' then
    raise exception 'only an accepted suggestion becomes a trial' using errcode = '22023';
  end if;
  if not exists (select 1 from public.machines where id = p_machine and org_id = v_org)
     or (p_comparison is not null and not exists (select 1 from public.machines where id = p_comparison and org_id = v_org)) then
    raise exception 'no such machine in your organization' using errcode = '42501';
  end if;
  insert into public.trials (org_id, decision_id, hypothesis, owner, scope, product_added, product_displaced, machine_id,
    comparison_machine_id, baseline_from, baseline_to, starts_on, ends_on, primary_metric, guardrails, other_changes,
    review_on, created_by)
  values (v_org, p_decision, public.clean_note(p_hypothesis), public.clean_note(p_owner), public.clean_note(p_scope),
    public.clean_note(p_product_added), public.clean_note(p_product_displaced), p_machine, p_comparison, p_baseline_from,
    p_baseline_to, p_starts, p_ends, p_metric, public.clean_note(p_guardrails), public.clean_note(p_other), p_review,
    auth.jwt() ->> 'email')
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.record_trial_outcome(p_trial bigint, p_outcome text, p_reason text, p_cost text)
returns void language plpgsql security definer set search_path = public as $$
declare v_org bigint := public.operator_org(); v_row public.trials;
begin
  select * into v_row from public.trials where id = p_trial and org_id = v_org;
  if v_row.id is null then
    raise exception 'no such trial in your organization' using errcode = '42501';
  end if;
  if v_row.outcome is not null then
    raise exception 'this trial already has an outcome' using errcode = '55000';
  end if;
  if (now() at time zone 'America/New_York')::date < v_row.starts_on then
    raise exception 'a trial''s outcome comes after it starts' using errcode = '22023';
  end if;
  update public.trials set outcome = p_outcome, outcome_reason = public.clean_note(p_reason), cost_note = public.clean_note(p_cost),
    outcome_by = auth.jwt() ->> 'email', outcome_at = now()
  where id = p_trial;
end;
$$;

create or replace function public.review_trial_case(p_trial bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_org bigint := public.operator_org(); v_row public.trials;
begin
  select * into v_row from public.trials where id = p_trial and org_id = v_org;
  if v_row.id is null then
    raise exception 'no such trial in your organization' using errcode = '42501';
  end if;
  if v_row.outcome is null then
    raise exception 'a case study is reviewed after the outcome is recorded' using errcode = '22023';
  end if;
  if v_row.partner_reviewed_by is not null then
    raise exception 'this case study is already reviewed' using errcode = '55000';
  end if;
  update public.trials set partner_reviewed_by = auth.jwt() ->> 'email', partner_reviewed_at = now() where id = p_trial;
end;
$$;

revoke execute on function public.plan_trial(bigint, text, text, text, text, text, bigint, bigint, date, date, date, date, text, text, date, text),
  public.record_trial_outcome(bigint, text, text, text), public.review_trial_case(bigint) from public, anon;
grant execute on function public.plan_trial(bigint, text, text, text, text, text, bigint, bigint, date, date, date, date, text, text, date, text),
  public.record_trial_outcome(bigint, text, text, text), public.review_trial_case(bigint) to authenticated, service_role;
