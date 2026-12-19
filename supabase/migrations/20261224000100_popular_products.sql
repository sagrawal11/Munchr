-- "Popular right now" on the student start screen: catalog products that at least 3 different sessions searched
-- for in the last 14 days. Totals only: no query text, session, building or time leaves the database, test
-- traffic is left out, and the threshold is fixed here so a caller can't lower it to see one person's search.
-- p_org scopes to one org (null before the multi-tenancy cutover, like the public catalog). A search started by
-- tapping the list is tagged intent_source = 'popular' and never counted, so the list doesn't feed itself.
alter table public.analytics_events drop constraint if exists analytics_intent_source_check,
  add constraint analytics_intent_source_check check (intent_source is null or intent_source in
    ('suggestion', 'correction', 'clarification', 'popular', 'alias', 'exact', 'tokens', 'category', 'substring', 'machine_name'));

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
    and not coalesce(e.is_test, false)
    and (p_org is null or e.org_id = p_org)
  group by e.product_id
  having count(distinct e.session_id) >= 3
  order by 2 desc, 1
  limit 8
$$;

revoke execute on function public.popular_products(bigint) from public;
grant execute on function public.popular_products(bigint) to anon, authenticated, service_role;
