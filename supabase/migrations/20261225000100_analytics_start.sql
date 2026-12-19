-- Analytics count from the public start, midnight on January 6, 2027 in Duke time (ANALYTICS_START in
-- lib/demandReport.js). Visits before it were the owner testing: the rows stay, nothing reads them.
create or replace function public.popular_products(p_org bigint default null)
returns table (product_id text, sessions bigint)
language sql stable security definer set search_path = public as $$
  select e.product_id, count(distinct e.session_id) as sessions
  from public.analytics_events e
  where e.event_type = 'search_performed'
    and e.intent_type = 'product'
    and e.product_id is not null
    and e.intent_source is distinct from 'popular'
    and e.timestamp > now() - interval '14 days'
    and e.timestamp >= timestamptz '2027-01-06 00:00:00 America/New_York'
    and not coalesce(e.is_test, false)
    and (p_org is null or e.org_id = p_org)
  group by e.product_id
  having count(distinct e.session_id) >= 3
  order by 2 desc, 1
  limit 8
$$;

-- A report from a test session (?test=1) arrives withdrawn so it never reaches a public label; holding it for
-- review would put it in the operator's queue, so only a live report can be moved to pending.
create or replace function public.observations_scope()
returns trigger language plpgsql set search_path = public as $$
declare
  listed boolean;
  cap    integer;
begin
  if new.product_id is not null and new.moderation_state is distinct from 'withdrawn' then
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
