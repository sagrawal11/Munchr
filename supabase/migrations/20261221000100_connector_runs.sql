-- D05: scheduled connector runs. Apply after 20261220000100_import_ledger.sql.
--
-- A scheduled run has no signed-in operator, so the import itself moves into import_batch_for(org, actor, ...),
-- which only the server (service_role) may call. import_batch() keeps its signature for operators: it resolves
-- the org from the sign-in, exactly as before, and calls it. The body is carried over unchanged apart from where
-- the org and actor come from.
--
-- connector_runs records every run. At most one run per connector can be 'running' (a partial unique index), so
-- two overlapping cron calls can't import the same feed at once; a run stuck past its time limit is marked
-- abandoned by the next start. Org members can read their runs and alerts; only the server writes them.

create or replace function public.import_batch_for(p_org bigint, p_actor text, p_batch jsonb, p_commit boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_org      bigint := p_org;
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
  if v_org is null or not exists (select 1 from public.organizations where id = v_org) then
    raise exception 'unknown organization' using errcode = '42501';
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
    values (v_org, v_provider, v_mode, v_digest, 1, p_actor) returning id into v_import;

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

revoke execute on function public.import_batch_for(bigint, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.import_batch_for(bigint, text, jsonb, boolean) to service_role;

create or replace function public.import_batch(p_batch jsonb, p_commit boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_email text := auth.jwt() ->> 'email';
  v_org   bigint;
begin
  select org_id into v_org from public.operators where email = v_email and org_id is not null limit 1;
  if v_org is null then
    raise exception 'this account has no organization' using errcode = '42501';
  end if;
  return public.import_batch_for(v_org, v_email, p_batch, p_commit);
end $$;
revoke execute on function public.import_batch(jsonb, boolean) from public, anon;
grant execute on function public.import_batch(jsonb, boolean) to authenticated, service_role;

create table if not exists public.connector_runs (
  id          bigint generated always as identity primary key,
  org_id      bigint not null references public.organizations (id),
  connector   text not null check (connector ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  status      text not null default 'running' check (status in ('running', 'imported', 'unchanged', 'failed', 'abandoned')),
  attempts    integer not null default 0 check (attempts between 0 and 20),
  import_id   bigint references public.imports (id),
  newest_at   timestamptz,
  alerts      jsonb not null default '[]' check (jsonb_typeof(alerts) = 'array'),
  error       text check (char_length(error) <= 500),
  check ((status = 'running') = (finished_at is null))
);
comment on column public.connector_runs.newest_at is 'Newest source time in the pull (sold, observed or effective), as the source stated it. Null when the feed has no times.';
comment on column public.connector_runs.alerts is 'Closed set of kinds: missing_file, late_update, changed_rows, unmapped, held_rows, failed. Each {kind, detail}; never sales amounts.';
create unique index if not exists connector_runs_one_running on public.connector_runs (org_id, connector) where status = 'running';
create index if not exists connector_runs_latest on public.connector_runs (org_id, connector, started_at desc);

alter table public.connector_runs enable row level security;
drop policy if exists connector_runs_read on public.connector_runs;
create policy connector_runs_read on public.connector_runs for select to authenticated using (public.is_org_member(org_id));
revoke all on public.connector_runs from anon, authenticated;
grant select on public.connector_runs to authenticated, service_role;

-- Start a run, or return null when one is already running (overlap). A run older than p_stale_after is abandoned.
create or replace function public.start_connector_run(p_org bigint, p_connector text, p_stale_after interval default '30 minutes')
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  update public.connector_runs
     set status = 'abandoned', finished_at = now(), error = 'did not finish within ' || p_stale_after::text
   where org_id = p_org and connector = p_connector and status = 'running' and started_at < now() - p_stale_after;
  begin
    insert into public.connector_runs (org_id, connector) values (p_org, p_connector) returning id into v_id;
  exception when unique_violation then
    return null;
  end;
  return v_id;
end $$;

-- Finish a running run. False when it is no longer running (abandoned meanwhile), so a late finish changes nothing.
create or replace function public.finish_connector_run(p_run bigint, p_status text, p_attempts integer, p_import bigint,
  p_newest timestamptz, p_alerts jsonb, p_error text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('imported', 'unchanged', 'failed') then
    raise exception 'a run finishes as imported, unchanged or failed' using errcode = '22023';
  end if;
  update public.connector_runs
     set status = p_status, finished_at = now(), attempts = p_attempts, import_id = p_import, newest_at = p_newest,
         alerts = coalesce(p_alerts, '[]'), error = left(p_error, 500)
   where id = p_run and status = 'running';
  return found;
end $$;

revoke execute on function public.start_connector_run(bigint, text, interval) from public, anon, authenticated;
revoke execute on function public.finish_connector_run(bigint, text, integer, bigint, timestamptz, jsonb, text) from public, anon, authenticated;
grant execute on function public.start_connector_run(bigint, text, interval) to service_role;
grant execute on function public.finish_connector_run(bigint, text, integer, bigint, timestamptz, jsonb, text) to service_role;
