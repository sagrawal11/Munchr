-- R5 (B12, B14, D01–D03): safe operator imports.
--
-- Every import goes through import_batch(), one transaction, with the org taken from the signed-in operator.
-- Machines match by org, provider and external id, or by a name match a person confirmed; new ones get ids from
-- a sequence (existing ids kept) and never a pin without coordinates. Each file mode writes only its own kind of
-- data: a planogram changes assortment (every slot kept), a stock snapshot or service record becomes dated
-- evidence, sales become a ledger keyed by source row. Rows already imported are skipped, rows that changed since
-- are held for review, an exact replay of a file is refused, and a dry run reports the same counts without
-- writing anything. Sales and import records are written only here.
--
-- Needs Postgres 15+ (unique ... nulls not distinct). Apply after 20261213000000_inventory_evidence.sql.
-- Rollback: drop function public.import_batch(jsonb, boolean); drop trigger machines_id_sync on public.machines;
--   drop function public.machines_id_sync(); alter table public.machines alter column id drop default;
--   drop sequence public.machines_id_seq; drop the added columns, indexes and constraints; restore the
--   (machine_id, product_id) unique constraint once duplicate slots are merged; re-grant sales/imports writes.

-- ============================== machine ids (B14) ==============================
create sequence if not exists public.machines_id_seq owned by public.machines.id;
select setval('public.machines_id_seq', coalesce((select max(id) from public.machines), 0) + 1, false);
alter table public.machines alter column id set default nextval('public.machines_id_seq');

-- An explicit id (the legacy catalog script, fixtures) moves the sequence past it, so the next default can't collide.
create or replace function public.machines_id_sync()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.id >= (select last_value from public.machines_id_seq) then
    perform setval('public.machines_id_seq', new.id, true);
  end if;
  return new;
end;
$$;
revoke execute on function public.machines_id_sync() from public, anon, authenticated;
drop trigger if exists machines_id_sync on public.machines;
create trigger machines_id_sync before insert on public.machines for each row execute function public.machines_id_sync();
grant usage on sequence public.machines_id_seq to authenticated, service_role;

-- One machine per org, provider and external id, so concurrent imports of the same id converge.
alter table public.machines add column if not exists source_provider text check (source_provider in ('csv', 'nayax'));
create unique index if not exists machines_provider_external_key
  on public.machines ((coalesce(org_id, 0)), source_provider, external_id)
  where external_id is not null and source_provider is not null;

-- No pin at 0, 0 or off the globe from any path. Existing rows aren't rechecked.
alter table public.machines drop constraint if exists machines_coordinates_check;
alter table public.machines add constraint machines_coordinates_check
  check (latitude between -90 and 90 and longitude between -180 and 180 and not (latitude = 0 and longitude = 0)) not valid;

-- ============================== slots (B12) ==============================
-- One row per machine, product and slot; a row without a slot is the hand-entered listing.
alter table public.machine_inventory drop constraint if exists machine_inventory_machine_id_product_id_key;
create unique index if not exists machine_inventory_slot_key
  on public.machine_inventory (machine_id, product_id, slot) nulls not distinct;

-- A count is checked against the product's total capacity across its slots, when every slot's capacity is known.
create or replace function public.observations_scope()
returns trigger language plpgsql set search_path = public as $$
declare
  listed boolean;
  cap    integer;
begin
  if new.product_id is not null then
    select count(*) > 0, case when count(*) = count(capacity) then sum(capacity)::integer end
      into listed, cap
      from public.machine_inventory
      where machine_id = new.machine_id and product_id = new.product_id and status <> 'retired';
    if not listed or (new.remaining_count is not null and cap is not null and new.remaining_count > cap) then
      new.moderation_state := 'pending';
    end if;
  end if;
  return new;
end;
$$;

-- ============================== service records ==============================
-- A refill or removal keeps its change in units; a verified count after service is an ordinary count.
alter table public.observations add column if not exists delta integer;
alter table public.observations drop constraint if exists observations_kind_check;
alter table public.observations add constraint observations_kind_check check (kind in
  ('sighting', 'sold_out', 'not_carried', 'count', 'refill', 'removal', 'price', 'access', 'equipment', 'payment'));
alter table public.observations drop constraint if exists observations_product_kinds;
alter table public.observations add constraint observations_product_kinds check
  (kind not in ('sighting', 'sold_out', 'not_carried', 'count', 'refill', 'removal', 'price') or product_id is not null);
alter table public.observations drop constraint if exists observations_delta_check;
alter table public.observations add constraint observations_delta_check check
  (delta is null or (kind = 'refill' and delta > 0) or (kind = 'removal' and delta < 0));

-- ============================== import identity (D03) ==============================
alter table public.imports
  add column if not exists mode           text check (mode in ('assortment', 'stock', 'sales', 'refill')),
  add column if not exists file_digest    text check (file_digest ~ '^[0-9a-f]{64}$'),
  add column if not exists schema_version integer,
  add column if not exists created_by     text,
  add column if not exists rows_new       integer not null default 0,
  add column if not exists rows_updated   integer not null default 0,
  add column if not exists rows_overlap   integer not null default 0,
  add column if not exists rows_held      integer not null default 0,
  add column if not exists held           jsonb check (held is null or (jsonb_typeof(held) = 'array' and octet_length(held::text) <= 262144));
create unique index if not exists imports_replay_key on public.imports (org_id, source, mode, file_digest) where file_digest is not null;

-- ============================== sales ledger (B12, D03) ==============================
alter table public.sales
  add column if not exists import_id     bigint references public.imports(id),
  add column if not exists source_row_id text check (length(source_row_id) between 1 and 200),
  add column if not exists identity      text check (identity in ('transaction', 'row')),
  add column if not exists row_digest    text check (length(row_digest) <= 200),
  add column if not exists currency      text check (currency ~ '^[A-Z]{3}$'),
  add column if not exists price_basis   text check (price_basis in ('unit', 'line'));
alter table public.sales drop constraint if exists sales_import_rows_check;
alter table public.sales add constraint sales_import_rows_check check (source_row_id is null or (
  sold_at is not null and quantity is not null and quantity <> 0 and identity is not null and row_digest is not null
  and (price is null or (currency is not null and price_basis is not null))));
create unique index if not exists sales_source_row_key on public.sales ((coalesce(org_id, 0)), source, source_row_id)
  where source_row_id is not null;
comment on column public.sales.identity is
  'transaction: the provider''s own id. row: a digest of the row, for providers with no stable key; revenue from these needs a reviewed reconciliation rule.';
comment on column public.sales.quantity is 'Units in the transaction; negative for a reversal.';

-- The ledger and its import records are written only by import_batch().
revoke insert, update, delete on public.sales, public.imports from authenticated;

-- ============================== the import ==============================
-- p_batch: { schemaVersion: 1, provider, mode, digest (sha-256 hex of the source),
--   machines: [{ ref, machineId? | externalId?, name, building?, floor?, latitude?, longitude?, creditCardOnly? }],
--   products: [{ name, category?, label? }], rows: [...per mode], held: [{ row?, reason }] }
-- Returns counts, held rows and whether it was committed. p_commit = false is a dry run.
create or replace function public.import_batch(p_batch jsonb, p_commit boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_email    text := auth.jwt() ->> 'email';
  v_org      bigint;
  v_provider text := p_batch ->> 'provider';
  v_mode     text := p_batch ->> 'mode';
  v_digest   text := p_batch ->> 'digest';
  v_import   bigint;
  v_refs     jsonb := '{}';
  v_held     jsonb := coalesce(p_batch -> 'held', '[]');
  v_res      jsonb;
  v_when     timestamptz;
  m jsonb; r jsonb;
  v_id bigint; v_pid bigint; v_owner bigint; v_old text; v_ins boolean;
  n_mnew int := 0; n_mmatch int := 0; n_pnew int := 0; n_new int := 0; n_upd int := 0; n_overlap int := 0;
begin
  select org_id into v_org from public.operators where email = v_email and org_id is not null limit 1;
  if v_org is null then
    raise exception 'this account has no organization' using errcode = '42501';
  end if;
  if (p_batch ->> 'schemaVersion') is distinct from '1' or v_provider is null or v_provider not in ('csv', 'nayax')
     or v_mode is null or v_mode not in ('assortment', 'stock', 'sales', 'refill') or coalesce(v_digest, '') !~ '^[0-9a-f]{64}$' then
    raise exception 'unsupported import batch' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_batch -> 'rows', '[]')) > 20000 then
    raise exception 'too many rows in one import (20,000 at most)' using errcode = '54000';
  end if;
  select created_at into v_when from public.imports
    where org_id = v_org and source = v_provider and mode = v_mode and file_digest = v_digest;
  if found then
    raise exception 'this exact file was already imported' using errcode = '23505', detail = v_when::text;
  end if;

  begin
    insert into public.imports (org_id, source, mode, file_digest, schema_version, created_by)
    values (v_org, v_provider, v_mode, v_digest, 1, v_email) returning id into v_import;

    -- Machines: a confirmed existing machine, else the org's machine with this provider and external id, else new.
    for m in select * from jsonb_array_elements(coalesce(p_batch -> 'machines', '[]')) loop
      v_id := null;
      if m ? 'machineId' then
        v_id := (m ->> 'machineId')::bigint;
        select org_id into v_owner from public.machines where id = v_id;
        if v_owner is distinct from v_org then
          raise exception 'machine % is not in your organization', v_id using errcode = '42501';
        end if;
        if m ->> 'externalId' is not null then
          update public.machines set external_id = m ->> 'externalId', source_provider = v_provider
            where id = v_id and external_id is null;
        end if;
        n_mmatch := n_mmatch + 1;
      else
        if m ->> 'externalId' is not null then
          select id into v_id from public.machines
            where coalesce(org_id, 0) = v_org and source_provider = v_provider and external_id = m ->> 'externalId';
        end if;
        if v_id is not null then
          n_mmatch := n_mmatch + 1;
        else
          if (m ->> 'latitude') is null or (m ->> 'longitude') is null
             or ((m ->> 'latitude')::float8 = 0 and (m ->> 'longitude')::float8 = 0) then
            raise exception 'machine "%" has no coordinates: add them, or match it to an existing machine', m ->> 'name'
              using errcode = '22023';
          end if;
          insert into public.machines (name, building, floor, latitude, longitude, credit_card_only, status,
                                       external_id, source_provider, org_id)
          values (left(coalesce(m ->> 'name', m ->> 'ref'), 120), left(coalesce(m ->> 'building', 'Unknown'), 120),
                  left(m ->> 'floor', 40), (m ->> 'latitude')::float8, (m ->> 'longitude')::float8,
                  coalesce((m ->> 'creditCardOnly')::boolean, false), 'active',
                  m ->> 'externalId', case when m ->> 'externalId' is not null then v_provider end, v_org)
          on conflict ((coalesce(org_id, 0)), source_provider, external_id)
            where external_id is not null and source_provider is not null do nothing
          returning id into v_id;
          if v_id is null then -- another import created it a moment ago
            select id into v_id from public.machines
              where coalesce(org_id, 0) = v_org and source_provider = v_provider and external_id = m ->> 'externalId';
            n_mmatch := n_mmatch + 1;
          else
            n_mnew := n_mnew + 1;
          end if;
        end if;
      end if;
      v_refs := v_refs || jsonb_build_object(m ->> 'ref', v_id);
    end loop;

    for r in select * from jsonb_array_elements(coalesce(p_batch -> 'products', '[]')) loop
      if length(trim(r ->> 'name')) not between 1 and 120 then
        raise exception 'a product name must be 1 to 120 characters' using errcode = '22023';
      end if;
      insert into public.products (name, category, label) values (trim(r ->> 'name'), r ->> 'category', r ->> 'label')
        on conflict (name) do nothing;
      if found then n_pnew := n_pnew + 1; end if;
    end loop;

    for r in select * from jsonb_array_elements(coalesce(p_batch -> 'rows', '[]')) loop
      v_id := (v_refs ->> (r ->> 'ref'))::bigint;
      select id into v_pid from public.products where name = r ->> 'product';
      if v_id is null or v_pid is null then
        v_held := v_held || jsonb_build_array(jsonb_build_object('row', r -> 'row', 'machine', r ->> 'ref', 'product', r ->> 'product',
          'reason', case when v_id is null then 'machine not matched' else 'product not known' end));
        continue;
      end if;

      if v_mode = 'assortment' then
        insert into public.machine_inventory as mi (machine_id, product_id, slot, capacity, price, currency, effective_from,
                                                    available, status, source, updated_at)
        values (v_id, v_pid, nullif(r ->> 'slot', ''), (r ->> 'capacity')::integer, (r ->> 'price')::numeric, r ->> 'currency',
                (r ->> 'effectiveFrom')::timestamptz, true, 'planned', 'import', now())
        on conflict (machine_id, product_id, slot) do update set
          capacity       = coalesce(excluded.capacity, mi.capacity),
          price          = coalesce(excluded.price, mi.price),
          currency       = coalesce(excluded.currency, mi.currency),
          effective_from = coalesce(excluded.effective_from, mi.effective_from),
          status         = case when mi.status = 'retired' then 'planned' else mi.status end,
          updated_at     = now()
        returning (xmax = 0) into v_ins;
        if v_ins then n_new := n_new + 1; else n_upd := n_upd + 1; end if;

      elsif v_mode = 'sales' then
        select row_digest into v_old from public.sales
          where coalesce(org_id, 0) = v_org and source = v_provider and source_row_id = r ->> 'key';
        if found then
          if v_old = r ->> 'digest' then
            n_overlap := n_overlap + 1;
          else
            v_held := v_held || jsonb_build_array(jsonb_build_object('row', r -> 'row', 'machine', r ->> 'ref', 'product', r ->> 'product',
              'reason', 'changed since it was first imported'));
          end if;
          continue;
        end if;
        insert into public.sales (machine_id, product_id, quantity, price, currency, price_basis, sold_at, source,
                                  import_id, source_row_id, identity, row_digest, org_id)
        values (v_id, v_pid, (r ->> 'units')::integer, (r ->> 'price')::numeric, r ->> 'currency', r ->> 'priceBasis',
                (r ->> 'soldAt')::timestamptz, v_provider, v_import, r ->> 'key', r ->> 'identity', r ->> 'digest', v_org)
        on conflict ((coalesce(org_id, 0)), source, source_row_id) where source_row_id is not null do nothing;
        if found then n_new := n_new + 1; else n_overlap := n_overlap + 1; end if;

      else -- stock or refill: dated evidence, never inferred from a missing row
        if not ((v_mode = 'stock' and r ->> 'kind' in ('count', 'sighting'))
                or (v_mode = 'refill' and r ->> 'kind' in ('count', 'refill', 'removal'))) then
          raise exception 'a % row can''t be "%"', v_mode, r ->> 'kind' using errcode = '22023';
        end if;
        insert into public.observations (machine_id, product_id, kind, source, observed_at, remaining_count, delta, dedupe_key)
        values (v_id, v_pid, r ->> 'kind', 'import', (r ->> 'observedAt')::timestamptz, (r ->> 'remaining')::integer,
                (r ->> 'delta')::integer, 'import:' || v_provider || ':' || (r ->> 'key'))
        on conflict ((coalesce(org_id, 0)), dedupe_key) where dedupe_key is not null do nothing;
        if found then n_new := n_new + 1; else n_overlap := n_overlap + 1; end if;
      end if;
    end loop;

    update public.imports set
      machines_new = n_mnew, machines_matched = n_mmatch, products_new = n_pnew,
      inventory_rows = case when v_mode = 'assortment' then n_new + n_upd else 0 end,
      sales_rows = case when v_mode = 'sales' then n_new else 0 end,
      rows_new = n_new, rows_updated = n_upd, rows_overlap = n_overlap,
      rows_held = jsonb_array_length(v_held), errors = jsonb_array_length(v_held),
      held = jsonb_path_query_array(v_held, '$[0 to 499]')
    where id = v_import;

    v_res := jsonb_build_object('importId', v_import, 'machinesNew', n_mnew, 'machinesMatched', n_mmatch,
      'productsNew', n_pnew, 'rowsNew', n_new, 'rowsUpdated', n_upd, 'rowsOverlap', n_overlap,
      'rowsHeld', jsonb_array_length(v_held), 'held', jsonb_path_query_array(v_held, '$[0 to 499]'));
    if not p_commit then
      raise exception 'dry run' using errcode = 'MU001'; -- undo everything in this block, keep the counts
    end if;
  exception when sqlstate 'MU001' then
    return v_res || jsonb_build_object('committed', false, 'importId', null);
  end;
  return v_res || jsonb_build_object('committed', true);
end;
$$;
revoke execute on function public.import_batch(jsonb, boolean) from public, anon;
grant execute on function public.import_batch(jsonb, boolean) to authenticated, service_role;
