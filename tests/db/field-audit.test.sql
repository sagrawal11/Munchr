-- F01: verified machine facts accept only known values; an operator records a field check for their own
-- machine, and the same write is denied on another org's machine.
\set ON_ERROR_STOP on
do $$ begin
  assert (select payment_accepted = '{}' and payment_not_accepted = '{}' and verified_at is null from public.machines where id = 1), 'legacy machines: nothing verified';
  perform t.expect_error($q$update public.machines set payment_accepted = '{bitcoin}' where id = 1$q$, '23514', 'unknown payment method');
  perform t.expect_error($q$update public.machines set payment_accepted = '{card}', payment_not_accepted = '{card}' where id = 1$q$, '23514', 'method both accepted and refused');
  perform t.expect_error($q$update public.machines set access = 'vip' where id = 1$q$, '23514', 'unknown access');
  perform t.expect_error($q$update public.machines set equipment_type = 'robot' where id = 1$q$, '23514', 'unknown equipment type');
  assert (select hours is null from public.machines where id = 1), 'legacy machines: hours unknown';
  perform t.expect_error($q$update public.machines set hours = '"9 to 5"' where id = 1$q$, '23514', 'hours must be an object');
end $$;

select t.act_as('a@duke.test');
set role authenticated;
do $$ begin
  update public.machines set equipment_type = 'combo', payment_accepted = '{card,dukecard}', payment_not_accepted = '{cash}',
    access = 'card_entry', asset_label = 'CT-0042', verified_at = now(),
    hours = '{"weekly": {"mon": [["07:00", "23:00"]]}, "exceptions": {}}' where id = 1;
  insert into public.observations (machine_id, product_id, kind, source, observed_at)
    values (1, (select id from public.products where name = 'Diet Coke'), 'sold_out', 'field_audit', now() - interval '2 minutes');
  update public.machines set equipment_type = 'drink' where id = 900;
end $$;
reset role;
do $$ begin
  assert (select equipment_type = 'combo' and 'dukecard' = any(payment_accepted) and verified_at is not null from public.machines where id = 1), 'A verified duke machine';
  assert (select hours->'weekly'->'mon' = '[["07:00", "23:00"]]' from public.machines where id = 1), 'A recorded the hours';
  assert (select equipment_type is null from public.machines where id = 900), 'A cannot verify acme machine';
  assert exists (select 1 from public.public_item_evidence where source = 'field_audit' and kind = 'sold_out'), 'field check visible publicly';
end $$;
select 'field-audit.test.sql: ok' as result;
