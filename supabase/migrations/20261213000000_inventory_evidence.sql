-- I01–I03: separate "usually carries" (assortment, a catalog fact) from "seen at 8 pm" (an observation).
--
-- Forward-only, apply after 20260618000100_audit_log.sql. machine_inventory stays the assortment table, so
-- existing ids, relationships, the admin editor and imports keep working; it gains the assortment fields.
-- Observations are a new table: full evidence history, never edited by students, read publicly only
-- through the public_item_evidence view. Rollback: drop view public_item_evidence, drop table
-- observations, drop the added machine_inventory columns/constraints (no existing data is changed).

-- ============================== assortment ==============================
alter table public.machine_inventory
  add column if not exists status         text not null default 'previously_seen',
  add column if not exists slot           text,
  add column if not exists capacity       integer,
  add column if not exists currency       text,
  add column if not exists source         text not null default 'manual',
  add column if not exists confidence     text,
  add column if not exists effective_from timestamptz,
  add column if not exists effective_to   timestamptz;

-- NOT VALID: enforced for every new or updated row without failing the upgrade on legacy data.
alter table public.machine_inventory
  add constraint machine_inventory_status_check     check (status in ('planned', 'previously_seen', 'confirmed', 'retired')) not valid,
  add constraint machine_inventory_source_check     check (source in ('manual', 'survey', 'operator', 'import', 'field_audit')) not valid,
  add constraint machine_inventory_confidence_check check (confidence is null or confidence in ('low', 'medium', 'high')) not valid,
  add constraint machine_inventory_capacity_check   check (capacity is null or capacity >= 0) not valid,
  add constraint machine_inventory_price_check      check (price is null or price >= 0) not valid,
  add constraint machine_inventory_currency_check   check (currency is null or currency ~ '^[A-Z]{3}$') not valid,
  add constraint machine_inventory_effective_check  check (effective_to is null or effective_from is null or effective_to > effective_from) not valid;

comment on column public.machine_inventory.available is
  'Operator listing toggle. false = disabled by an operator: hidden from students, kept for review. Not stock evidence.';
comment on column public.machine_inventory.updated_at is
  'When the row was edited. Never evidence that anyone checked the shelf.';

-- ============================== observations ==============================
create table if not exists public.observations (
  id               uuid        primary key default gen_random_uuid(),
  org_id           bigint      references public.organizations(id),   -- derived from the machine, never trusted from the client
  machine_id       bigint      not null references public.machines(id) on delete cascade,
  product_id       bigint      references public.products(id),        -- null = machine-level (access, equipment, payment)
  slot             text,
  kind             text        not null check (kind in ('sighting', 'sold_out', 'not_carried', 'count', 'refill', 'price', 'access', 'equipment', 'payment')),
  source           text        not null check (source in ('student', 'operator', 'import', 'field_audit', 'backfill')),
  observed_at      timestamptz,                                       -- null = unknown, allowed only for historical backfill
  received_at      timestamptz not null default now(),
  remaining_count  integer     check (remaining_count >= 0),           -- null = presence only; 0 is a measured value
  moderation_state text        not null default 'accepted' check (moderation_state in ('pending', 'accepted', 'rejected')),
  expires_at       timestamptz,
  dedupe_key       text,
  superseded_by    uuid        references public.observations(id),
  constraint observations_time_known       check (observed_at is not null or source = 'backfill'),
  constraint observations_time_not_future  check (observed_at is null or observed_at <= received_at + interval '5 minutes'),
  constraint observations_time_plausible   check (observed_at is null or observed_at >= timestamptz '2020-01-01'),
  constraint observations_expiry_after     check (expires_at is null or observed_at is null or expires_at > observed_at),
  constraint observations_product_kinds    check (kind not in ('sighting', 'sold_out', 'not_carried', 'count', 'refill', 'price') or product_id is not null)
);

create index if not exists observations_scope_idx on public.observations (org_id, machine_id, product_id, observed_at desc);
-- A retried submission reuses its key (C02); rows without a key never collide. coalesce: pre-cutover org may be null.
create unique index if not exists observations_dedupe on public.observations (coalesce(org_id, 0), dedupe_key) where dedupe_key is not null;

-- Machine ownership: a machine-scoped row always belongs to its machine's org. Fires before RLS WITH CHECK,
-- so an operator can only write rows for machines their org owns, whatever org_id the client sends.
-- Also attached to machine_inventory and sales in 20261213000100_scope_hardening.sql.
create or replace function public.stamp_org_from_machine()
returns trigger language plpgsql set search_path = public as $$
declare m_org bigint;
begin
  if new.machine_id is null then return new; end if;
  select org_id into m_org from public.machines where id = new.machine_id;
  if new.org_id is not null and new.org_id is distinct from m_org then
    raise exception '% row org does not match the machine''s org', tg_table_name using errcode = '42501';
  end if;
  new.org_id := m_org;
  return new;
end;
$$;

-- Product scope: evidence outside the machine's assortment, or above known capacity, is kept but held for
-- review. (Triggers fire in name order: observations_org, then observations_scope.)
create or replace function public.observations_scope()
returns trigger language plpgsql set search_path = public as $$
declare
  cap    integer;
  listed boolean;
begin
  if new.product_id is not null then
    select true, capacity into listed, cap from public.machine_inventory
      where machine_id = new.machine_id and product_id = new.product_id and status <> 'retired';
    if listed is null or (new.remaining_count is not null and cap is not null and new.remaining_count > cap) then
      new.moderation_state := 'pending';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists observations_org on public.observations;
create trigger observations_org before insert or update of machine_id, org_id
  on public.observations for each row execute function public.stamp_org_from_machine();

drop trigger if exists observations_scope on public.observations;
create trigger observations_scope before insert or update of machine_id, product_id, remaining_count
  on public.observations for each row execute function public.observations_scope();

-- ============================== backfill (I02) ==============================
-- Manual entries become historical sightings with unknown time. Operator-disabled rows (available = false)
-- stay in machine_inventory for review and produce no sighting. Idempotent via dedupe_key.
insert into public.observations (machine_id, product_id, kind, source, observed_at, dedupe_key)
select mi.machine_id, mi.product_id, 'sighting', 'backfill', null, 'backfill:machine_inventory:' || mi.id
from public.machine_inventory mi
where mi.available
on conflict (coalesce(org_id, 0), dedupe_key) where dedupe_key is not null do nothing;

-- ============================== access ==============================
alter table public.observations enable row level security;

-- No anonymous policy: students will write through a validated server route (C02) that derives org and time.
drop policy if exists "observations_org_read" on public.observations;
create policy "observations_org_read" on public.observations
  for select using (public.is_org_member(org_id));

drop policy if exists "observations_org_insert" on public.observations;
create policy "observations_org_insert" on public.observations
  for insert with check (public.is_org_member(org_id) and source in ('operator', 'field_audit'));

-- Moderation (accept/reject/supersede). No delete policy: history is kept until the retention job runs.
drop policy if exists "observations_org_moderate" on public.observations;
create policy "observations_org_moderate" on public.observations
  for update using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

-- Public projection: only accepted, current, product-level evidence, and only verified counts.
-- Runs with the owner's rights (not security_invoker) so anon sees these columns and nothing else.
-- A simple view is auto-updatable, so every write privilege is revoked below (Supabase grants all by default).
create or replace view public.public_item_evidence with (security_barrier = true) as
select
  o.org_id,
  o.machine_id,
  o.product_id,
  o.kind,
  o.source,
  o.observed_at,
  o.expires_at,
  case when o.source in ('operator', 'import', 'field_audit') then o.remaining_count end as remaining_count
from public.observations o
where o.moderation_state = 'accepted'
  and o.superseded_by is null
  and o.product_id is not null
  and (o.expires_at is null or o.expires_at > now());

revoke all on public.public_item_evidence from public, anon, authenticated;
grant select on public.public_item_evidence to anon, authenticated;
