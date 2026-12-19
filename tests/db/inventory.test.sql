-- I01–I03 on a legacy upgrade: backfill, preserved ids, constraints and the public projection.
\set ON_ERROR_STOP on
do $$
declare
  duke bigint := (select id from public.organizations where slug = 'duke');
  sprite bigint := (select id from public.products where name = 'Sprite');
  water  bigint := (select id from public.products where name = 'Water');
  takis  bigint := (select id from public.products where name = 'Takis');
begin
  -- Existing rows keep their ids and become assortment facts; the disabled row is preserved.
  assert (select count(*) from public.machine_inventory) = 4, 'all 4 legacy inventory rows kept';
  assert (select bool_and(status = 'previously_seen' and source = 'manual') from public.machine_inventory), 'legacy rows = previously seen, manual';
  assert (select available from public.machine_inventory where machine_id = 1 and product_id = water) = false, 'disabled row kept as disabled';

  -- I02: manual entries → historical sightings with unknown time; disabled rows produce none.
  assert (select count(*) from public.observations where source = 'backfill') = 3, 'one backfill sighting per available row';
  assert (select bool_and(observed_at is null and kind = 'sighting' and remaining_count is null) from public.observations), 'unknown time, presence only';
  assert not exists (select 1 from public.observations where product_id = water), 'no sighting for the disabled row';
  assert (select org_id from public.observations where machine_id = 1 and product_id = sprite) = duke, 'org derived from the machine';
  assert not exists (select 1 from public.observations where machine_id = 2), 'Arts Annex (no products) stays uninspected, not empty';

  -- I03 constraints. Student rows carry a receipt (submission id + session, C02), so each check fails only on
  -- the rule it names.
  perform t.expect_error(format($q$insert into public.observations (machine_id, product_id, kind, source, observed_at, remaining_count) values (1, %s, 'count', 'operator', now(), -1)$q$, sprite), '23514', 'negative count');
  perform t.expect_error(format($q$insert into public.observations (submission_id, session_id, machine_id, product_id, kind, source, observed_at) values (gen_random_uuid(), 'tab-t', 1, %s, 'sighting', 'student', now() + interval '1 day')$q$, sprite), '23514', 'future time');
  perform t.expect_error(format($q$insert into public.observations (submission_id, session_id, machine_id, product_id, kind, source, observed_at) values (gen_random_uuid(), 'tab-t', 1, %s, 'sighting', 'student', '2019-06-01')$q$, sprite), '23514', 'impossible past time');
  perform t.expect_error(format($q$insert into public.observations (submission_id, session_id, machine_id, product_id, kind, source) values (gen_random_uuid(), 'tab-t', 1, %s, 'sighting', 'student')$q$, sprite), '23514', 'unknown time from a live source');
  perform t.expect_error($q$insert into public.observations (submission_id, session_id, machine_id, kind, source, observed_at) values (gen_random_uuid(), 'tab-t', 1, 'sold_out', 'student', now())$q$, '23514', 'product kind without product');
  perform t.expect_error(format($q$insert into public.observations (submission_id, session_id, machine_id, product_id, kind, source, observed_at, org_id) values (gen_random_uuid(), 'tab-t', 1, %s, 'sighting', 'student', now(), (select id from public.organizations where slug = 'acme'))$q$, sprite), '42501', 'org spoofed to another org');
  perform t.expect_error(format($q$insert into public.observations (submission_id, session_id, machine_id, product_id, kind, source, observed_at, dedupe_key) values (gen_random_uuid(), 'tab-t', 1, %1$s, 'sighting', 'student', now(), 'k1'), (gen_random_uuid(), 'tab-t', 1, %1$s, 'sighting', 'student', now(), 'k1')$q$, sprite), '23505', 'duplicate dedupe key');
  perform t.expect_error($q$update public.machine_inventory set capacity = -2 where machine_id = 1$q$, '23514', 'negative capacity');

  -- Missing quantity is allowed; zero is a measured value.
  insert into public.observations (submission_id, session_id, machine_id, product_id, kind, source, observed_at) values (gen_random_uuid(), 'tab-t', 1, sprite, 'sighting', 'student', now() - interval '25 minutes');
  insert into public.observations (machine_id, product_id, kind, source, observed_at, remaining_count) values (1, sprite, 'count', 'operator', now() - interval '1 hour', 0);
  -- The card reader failing is machine-level: payment guidance only, no product.
  insert into public.observations (submission_id, session_id, machine_id, kind, source, observed_at) values (gen_random_uuid(), 'tab-t', 1, 'payment', 'student', now());

  -- Out-of-assortment and over-capacity evidence is kept but held for review.
  insert into public.observations (submission_id, session_id, machine_id, product_id, kind, source, observed_at) values (gen_random_uuid(), 'tab-t', 1, takis, 'sighting', 'student', now()) ;
  assert (select moderation_state from public.observations where machine_id = 1 and product_id = takis) = 'pending', 'product not carried here → pending';
  update public.machine_inventory set capacity = 8 where machine_id = 1 and product_id = sprite;
  insert into public.observations (machine_id, product_id, kind, source, observed_at, remaining_count, dedupe_key) values (1, sprite, 'count', 'operator', now(), 12, 'over-cap');
  assert (select moderation_state from public.observations where dedupe_key = 'over-cap') = 'pending', 'above capacity → pending';

  -- Public projection: accepted, current, product-level only; student counts never exposed.
  insert into public.observations (submission_id, session_id, machine_id, product_id, kind, source, observed_at, remaining_count, dedupe_key, expires_at)
    values (gen_random_uuid(), 'tab-t', 1, sprite, 'sold_out', 'student', now() - interval '3 hours', 0, 'expired', now() - interval '1 hour');
  assert not exists (select 1 from public.public_item_evidence where kind = 'payment'), 'machine-level evidence not in the item view';
  assert not exists (select 1 from public.public_item_evidence where product_id = takis and machine_id = 1), 'pending evidence hidden';
  assert not exists (select 1 from public.public_item_evidence where remaining_count = 12), 'pending count hidden';
  assert not exists (select 1 from public.public_item_evidence where kind = 'sold_out'), 'expired evidence hidden';
  assert (select count(*) from public.public_item_evidence where kind = 'count' and remaining_count = 0) = 1, 'operator zero count visible';
  assert (select count(*) from public.public_item_evidence where source = 'backfill') = 3, 'backfill sightings visible';

  -- B04 in the database: editing one item never changes another item's evidence.
  update public.machine_inventory set updated_at = now() where machine_id = 1 and product_id = sprite;
  assert (select count(*) from public.observations where product_id = (select id from public.products where name = 'Diet Coke')) = 1, 'Diet Coke evidence untouched by a Sprite edit';
end $$;

select 'inventory.test.sql: ok' as result;
