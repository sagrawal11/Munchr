-- O04: monthly publication snapshots. Each row is an immutable aggregate of one campus month, saved as a draft and
-- shared only after a named member of its org marks it reviewed. A month's exports are made from its snapshot, so
-- they reproduce exactly however the events change later. Rows are written only through the two SECURITY DEFINER
-- functions below, which stamp the org and actor from the signed-in operator, and a trigger keeps every row as
-- written, for every role (a draft may only become reviewed). A newer draft of the same month is a new row.
--
-- Apply after 20260618000000_org_isolation.sql (organizations, operators, is_org_member).
-- Rollback: drop function public.review_report_snapshot(uuid), public.save_report_snapshot(date, jsonb);
--           drop table public.report_snapshots; drop function public.report_snapshots_guard();

create table if not exists public.report_snapshots (
  id          uuid        primary key default gen_random_uuid(),
  org_id      bigint      not null references public.organizations(id),
  month       date        not null check (month = date_trunc('month', month)::date),
  data        jsonb       not null check (octet_length(data::text) <= 262144), -- aggregates only
  created_by  text        not null,
  created_at  timestamptz not null default now(),
  status      text        not null default 'draft' check (status in ('draft', 'reviewed')),
  reviewed_by text,
  reviewed_at timestamptz,
  check ((status = 'reviewed') = (reviewed_by is not null and reviewed_at is not null))
);
create index if not exists report_snapshots_org_month_idx on public.report_snapshots (org_id, month desc, created_at desc);

alter table public.report_snapshots enable row level security;
drop policy if exists "report_snapshots_org_read" on public.report_snapshots;
create policy "report_snapshots_org_read" on public.report_snapshots
  for select using (public.is_org_member(org_id));

revoke all on public.report_snapshots from public, anon, authenticated;
grant select on public.report_snapshots to authenticated;
grant all on public.report_snapshots to service_role;

-- Every role, the owner included: no delete or truncate, and the only change is a draft becoming reviewed.
create or replace function public.report_snapshots_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'report snapshots are kept' using errcode = '55000';
  end if;
  if old.status <> 'draft' or new.status <> 'reviewed'
     or (new.id, new.org_id, new.month, new.data, new.created_by, new.created_at)
        is distinct from (old.id, old.org_id, old.month, old.data, old.created_by, old.created_at) then
    raise exception 'report snapshots are immutable; a draft can only be marked reviewed' using errcode = '55000';
  end if;
  return new;
end;
$$;
drop trigger if exists report_snapshots_guard on public.report_snapshots;
create trigger report_snapshots_guard before update or delete on public.report_snapshots
  for each row execute function public.report_snapshots_guard();
drop trigger if exists report_snapshots_no_truncate on public.report_snapshots;
create trigger report_snapshots_no_truncate before truncate on public.report_snapshots
  for each statement execute function public.report_snapshots_guard();

-- Save a draft for the signed-in operator's org.
create or replace function public.save_report_snapshot(p_month date, p_data jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_email text := auth.jwt() ->> 'email'; v_org bigint; v_id uuid;
begin
  select org_id into v_org from public.operators where email = v_email and org_id is not null limit 1;
  if v_org is null then
    raise exception 'this account has no organization' using errcode = '42501';
  end if;
  insert into public.report_snapshots (org_id, month, data, created_by)
  values (v_org, p_month, p_data, v_email) returning id into v_id;
  return v_id;
end;
$$;

-- Mark a draft in the operator's own org as reviewed, once, under their name.
create or replace function public.review_report_snapshot(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text := auth.jwt() ->> 'email'; v_row public.report_snapshots;
begin
  select * into v_row from public.report_snapshots where id = p_id;
  if v_row.id is null or not exists (select 1 from public.operators where email = v_email and org_id = v_row.org_id) then
    raise exception 'no such snapshot in your organization' using errcode = '42501';
  end if;
  if v_row.status <> 'draft' then
    raise exception 'this snapshot is already reviewed' using errcode = '55000';
  end if;
  update public.report_snapshots set status = 'reviewed', reviewed_by = v_email, reviewed_at = now() where id = p_id;
end;
$$;

revoke execute on function public.save_report_snapshot(date, jsonb), public.review_report_snapshot(uuid) from public, anon;
grant execute on function public.save_report_snapshot(date, jsonb), public.review_report_snapshot(uuid) to authenticated, service_role;
