-- C02 / B05 / C03: student receipts. Every student report carries its submission id and session; a submission
-- id is stored once; undo keeps the row and hides it; product requests stay inside their org, students can't
-- touch them directly, and operators can only mark them seen. An operator can reverse a moderation error
-- without losing the observation.
\set ON_ERROR_STOP on
do $$
declare dc bigint := (select id from public.products where name = 'Diet Coke');
begin
  perform t.expect_error(format($q$insert into public.observations (machine_id, product_id, kind, source, observed_at) values (1, %s, 'sighting', 'student', now())$q$, dc), '23514', 'student report without a receipt');
  insert into public.observations (id, submission_id, session_id, machine_id, product_id, kind, source, observed_at, expires_at)
    values ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'tab-a', 1, dc, 'sold_out', 'student', now(), now() + interval '2 hours');
  perform t.expect_error(format($q$insert into public.observations (submission_id, session_id, machine_id, product_id, kind, source, observed_at) values ('00000000-0000-4000-8000-000000000001', 'tab-a', 1, %s, 'sold_out', 'student', now())$q$, dc), '23505', 'same submission twice');
  perform t.expect_error($q$insert into public.observations (submission_id, session_id, machine_id, kind, source, observed_at, detail) values (gen_random_uuid(), 'tab-a', 1, 'payment', 'student', now(), 'my card 4111')$q$, '23514', 'free text in detail');
  assert exists (select 1 from public.public_item_evidence where source = 'student' and machine_id = 1 and product_id = dc), 'student report public';
  update public.observations set moderation_state = 'withdrawn' where id = '00000000-0000-4000-8000-000000000001';
  assert not exists (select 1 from public.public_item_evidence where source = 'student' and machine_id = 1 and product_id = dc), 'withdrawn report hidden';
  assert exists (select 1 from public.observations where id = '00000000-0000-4000-8000-000000000001'), 'withdrawn report kept';
  -- A test session's report (?test=1) arrives withdrawn; one for an item the machine doesn't list stays withdrawn
  -- instead of joining the review queue, while a live one for it is still held for review.
  insert into public.observations (id, submission_id, session_id, machine_id, product_id, kind, source, observed_at, moderation_state)
    values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002', 'tab-t', 1, (select id from public.products where name = 'Takis'), 'sighting', 'student', now(), 'withdrawn');
  assert (select moderation_state from public.observations where id = '00000000-0000-4000-8000-000000000002') = 'withdrawn', 'test report stays withdrawn';
  insert into public.observations (id, submission_id, session_id, machine_id, product_id, kind, source, observed_at)
    values ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000003', 'tab-u', 1, (select id from public.products where name = 'Takis'), 'sighting', 'student', now());
  assert (select moderation_state from public.observations where id = '00000000-0000-4000-8000-000000000003') = 'pending', 'unlisted live report held for review';

  insert into public.product_requests (id, machine_id, product_text, session_id) values ('00000000-0000-4000-8000-0000000000a1', 1, 'Takis', 'tab-a');
  insert into public.product_requests (id, machine_id, product_text, session_id) values ('00000000-0000-4000-8000-0000000000a2', 900, 'Monster', 'tab-b');
  assert (select org_id from public.product_requests where id = '00000000-0000-4000-8000-0000000000a1') = (select org_id from public.machines where id = 1), 'request org from its machine';
  perform t.expect_error($q$insert into public.product_requests (id, machine_id, org_id, product_text, session_id) values (gen_random_uuid(), 1, (select id from public.organizations where slug = 'acme'), 'x', 's')$q$, '42501', 'request org must match the machine');
  perform t.expect_error($q$insert into public.product_requests (id, product_text, session_id) values (gen_random_uuid(), '', 's')$q$, '23514', 'empty request');
end $$;

-- Students (anon) can't read or write requests directly: only /api/submit (service role) writes them.
select t.act_as('anon');
set role anon;
do $$ begin
  perform t.expect_error($q$select * from public.product_requests$q$, '42501', 'anon reads requests');
  perform t.expect_error($q$insert into public.product_requests (id, product_text, session_id) values (gen_random_uuid(), 'x', 's')$q$, '42501', 'anon writes a request');
  perform t.expect_error($q$update public.observations set moderation_state = 'accepted'$q$, '42501', 'anon moderates');
end $$;
reset role;

-- A duke operator sees duke requests only, can mark them seen, can't rewrite them, and can reverse a moderation
-- error without losing the observation.
select t.act_as('a@duke.test');
set role authenticated;
do $$ begin
  assert (select count(*) from public.product_requests) = 1, 'operator sees only their org''s requests';
  update public.product_requests set operator_seen_at = now();
  perform t.expect_error($q$update public.product_requests set product_text = 'edited'$q$, '42501', 'operator rewrites a request');
  update public.observations set moderation_state = 'rejected' where id = '00000000-0000-4000-8000-000000000001';
  update public.observations set moderation_state = 'accepted' where id = '00000000-0000-4000-8000-000000000001';
end $$;
reset role;
do $$ begin
  assert (select operator_seen_at is not null from public.product_requests where id = '00000000-0000-4000-8000-0000000000a1'), 'operator receipt recorded';
  assert (select operator_seen_at is null from public.product_requests where id = '00000000-0000-4000-8000-0000000000a2'), 'other org untouched';
  assert exists (select 1 from public.public_item_evidence where source = 'student' and machine_id = 1 and product_id = (select id from public.products where name = 'Diet Coke')), 'reversed moderation: report visible again';
end $$;
select 'submissions.test.sql: ok' as result;
