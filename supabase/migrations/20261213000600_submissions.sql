-- C02 / B05 / U03: acknowledged student submissions. Everything goes through POST /api/submit (service role),
-- which derives org and time on the server. The stored row is the receipt and the source of truth; analytics
-- gets one row per accepted action, keyed by the same id, so a retry can't count twice.
--   availability reports -> observations (source 'student'), with the device's submission id and tab session
--   product requests     -> product_requests
-- Rollback: drop table public.product_requests; drop the added observations columns, indexes and checks, and
-- restore the moderation_state check without 'withdrawn' (move withdrawn rows to 'rejected' first).

-- ============================== reports ==============================
alter table public.observations
  add column if not exists submission_id uuid,  -- random per submission on the device; a retry reuses it
  add column if not exists session_id    text,  -- random per-tab id (C03 grouping and undo), never a person
  add column if not exists search_id     uuid,  -- the search that led here, when known (E01)
  add column if not exists detail        text;  -- closed value for machine-level reports: payment method, access, fault

alter table public.observations
  add constraint observations_session_len check (session_id is null or length(session_id) <= 100),
  add constraint observations_detail_slug check (detail is null or detail ~ '^[a-z0-9_]{1,40}$'),
  add constraint observations_student_receipt check (source <> 'student' or (submission_id is not null and session_id is not null)) not valid;

create unique index if not exists observations_submission on public.observations (submission_id) where submission_id is not null;
create index if not exists observations_session_idx on public.observations (session_id, machine_id, product_id, received_at desc)
  where session_id is not null;

-- 'withdrawn' = undone by the same session. Kept (not deleted) so moderation history stays whole, and excluded
-- from the public view and every count like any non-accepted row.
alter table public.observations drop constraint if exists observations_moderation_state_check;
alter table public.observations add constraint observations_moderation_state_check
  check (moderation_state in ('pending', 'accepted', 'rejected', 'withdrawn'));

-- ============================== requests ==============================
create table if not exists public.product_requests (
  id               uuid        primary key,                          -- the device's submission id = the receipt
  org_id           bigint      references public.organizations(id),  -- from the machine; else the deployment's org
  machine_id       bigint      references public.machines(id) on delete set null,
  building         text        check (building is null or length(building) <= 200),
  campus           text        check (campus is null or campus in ('west', 'east')),
  product_text     text        not null check (length(product_text) between 1 and 80),  -- sanitized on the server
  product_id       text        check (product_id is null or product_id ~ '^[a-z0-9-]{1,100}$'),
  session_id       text        not null check (length(session_id) <= 100),
  search_id        uuid,
  is_test          boolean     not null default false,
  received_at      timestamptz not null default now(),
  operator_seen_at timestamptz                                       -- operator receipt, tracked separately
);

create index if not exists product_requests_scope_idx on public.product_requests (org_id, received_at desc);

drop trigger if exists product_requests_org on public.product_requests;
create trigger product_requests_org before insert or update of machine_id, org_id
  on public.product_requests for each row execute function public.stamp_org_from_machine();

alter table public.product_requests enable row level security;

-- No anonymous policy: students write only through /api/submit. Operators read their org's requests and can
-- mark them seen; nothing else about a request is editable.
drop policy if exists "product_requests_org_read" on public.product_requests;
create policy "product_requests_org_read" on public.product_requests
  for select using (public.is_org_member(org_id));

drop policy if exists "product_requests_org_ack" on public.product_requests;
create policy "product_requests_org_ack" on public.product_requests
  for update using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));

revoke all on public.product_requests from public, anon, authenticated;
grant select, update (operator_seen_at) on public.product_requests to authenticated;
grant all on public.product_requests to service_role;
