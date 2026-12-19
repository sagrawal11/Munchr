-- R03: decisions on suggestions. Recorded only through record_action_decision(), which stamps the org and actor from
-- the sign-in and cleans the reason; kept as written by every role; read only by the org's own members.
\set ON_ERROR_STOP on

select t.act_as('a@duke.test');
set role authenticated;
do $$
declare duke bigint := (select id from public.organizations where slug = 'duke'); v bigint;
begin
  v := public.record_action_decision('expand:celsius:wilkinson', 'expand', 'Celsius', 'Wilkinson Building', 1, 'accepted',
    E'  Students keep asking;\n\tworth a trial.  ', 'rank-v1-2026-12', 71, 0.55, '{"localGap":6,"requests":2}'::jsonb,
    '2026-11-18T05:00:00Z', '2026-12-18T05:00:00Z');
  assert (select org_id = duke and decided_by = 'a@duke.test' and decision = 'accepted' from public.action_decisions where id = v), 'org and actor stamped';
  assert (select reason from public.action_decisions where id = v) = 'Students keep asking; worth a trial.', 'reason trimmed, control characters gone';
  assert (select score = 71 and coverage = 0.55 and evidence->>'localGap' = '6' from public.action_decisions where id = v), 'the suggestion as it stood';
  perform public.record_action_decision('expand:celsius:wilkinson', 'expand', 'Celsius', 'Wilkinson Building', 1, 'deferred',
    'Waiting on the slot count.', 'rank-v1-2026-12', 71, 0.55, '{}'::jsonb, '2026-11-18T05:00:00Z', '2026-12-18T05:00:00Z');
  assert (select count(*) from public.action_decisions where action_id = 'expand:celsius:wilkinson') = 2, 'a later decision is a new row';

  perform t.expect_error($q$select public.record_action_decision('add:x:y', 'add', 'X', 'Y', 900, 'accepted', 'why not', 'm', null, null, '{}', now() - interval '1 day', now())$q$,
    '42501', 'another org''s machine');
  perform t.expect_error($q$select public.record_action_decision('add:x:y', 'demolish', 'X', 'Y', null, 'accepted', 'why not', 'm', null, null, '{}', now() - interval '1 day', now())$q$,
    '23514', 'actions are a closed set');
  perform t.expect_error($q$select public.record_action_decision('add:x:y', 'add', 'X', 'Y', null, 'maybe', 'why not', 'm', null, null, '{}', now() - interval '1 day', now())$q$,
    '23514', 'decisions are a closed set');
  perform t.expect_error($q$select public.record_action_decision('add:x:y', 'add', 'X', 'Y', null, 'rejected', E' \n ', 'm', null, null, '{}', now() - interval '1 day', now())$q$,
    '23514', 'a reason is required');
  perform t.expect_error($q$select public.record_action_decision('Add X!', 'add', 'X', 'Y', null, 'rejected', 'no room', 'm', null, null, '{}', now() - interval '1 day', now())$q$,
    '23514', 'suggestion ids are a closed shape');
  perform t.expect_error($q$select public.record_action_decision('add:x:y', 'add', 'X', 'Y', null, 'rejected', 'no room', 'm', 120, null, '{}', now() - interval '1 day', now())$q$,
    '23514', 'a score is 0 to 100');
  perform t.expect_error($q$select public.record_action_decision('add:x:y', 'add', 'X', 'Y', null, 'rejected', 'no room', 'm', null, null, '[1]', now() - interval '1 day', now())$q$,
    '23514', 'evidence is an object');
  perform t.expect_error(format('insert into public.action_decisions (org_id, action_id, action, decision, reason, model_version, window_from, window_until, decided_by) values (%s, %L, %L, %L, %L, %L, now() - interval %L, now(), %L)',
    duke, 'add:x:y', 'add', 'accepted', 'direct', 'm', '1 day', 'me'), '42501', 'no direct insert');
  perform t.expect_error(format('update public.action_decisions set decision = %L where id = %s', 'rejected', v), '42501', 'no direct edit');
  perform t.expect_error(format('delete from public.action_decisions where id = %s', v), '42501', 'no direct delete');
end $$;
reset role;

-- Not even the owner can rewrite history.
select t.expect_error('update public.action_decisions set decision = ''rejected''', '55000', 'owner edit');
select t.expect_error('delete from public.action_decisions', '55000', 'owner delete');
select t.expect_error('truncate public.action_decisions cascade', '55000', 'owner truncate, even cascading');

-- Another org sees none of it; an account with no org can't decide; anon can't read or decide.
select t.act_as('b@acme.test');
set role authenticated;
do $$ begin
  assert (select count(*) from public.action_decisions) = 0, 'acme sees no duke decisions';
end $$;
reset role;
select t.act_as('nobody@nowhere.test');
set role authenticated;
select t.expect_error($q$select public.record_action_decision('add:x:y', 'add', 'X', 'Y', null, 'accepted', 'why not', 'm', null, null, '{}', now() - interval '1 day', now())$q$,
  '42501', 'no org, no decision');
reset role;
select t.act_as('anon');
set role anon;
select t.expect_error('select 1 from public.action_decisions', '42501', 'anon reads decisions');
select t.expect_error($q$select public.record_action_decision('add:x:y', 'add', 'X', 'Y', null, 'accepted', 'why not', 'm', null, null, '{}', now() - interval '1 day', now())$q$,
  '42501', 'anon decides');
reset role;
select 'decisions.test.sql: ok' as result;
