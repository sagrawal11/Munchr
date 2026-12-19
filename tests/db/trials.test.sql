-- X01: trial records. Planned only from an accepted decision of the same org, before the change starts, and kept as
-- written; the outcome and the partner's review of the case study are each set once, in order, by a member of the org.
\set ON_ERROR_STOP on

select t.act_as('a@duke.test');
set role authenticated;
do $$
declare
  duke bigint := (select id from public.organizations where slug = 'duke');
  today date := (now() at time zone 'America/New_York')::date;
  yes bigint; no bigint; v bigint;
  plan text := 'select public.plan_trial(%s, %L, %L, %L, %L, null, %s, %s, %L, %L, %L, %L, %L, %L, %L, null)';
begin
  yes := public.record_action_decision('expand:sprite:arts-annex', 'expand', 'Sprite', 'Arts Annex', 2, 'accepted', 'worth a try', 'm', 70, 0.7, '{}', now() - interval '30 days', now());
  no := public.record_action_decision('add:takis:arts-annex', 'add', 'Takis', 'Arts Annex', 2, 'rejected', 'no room', 'm', 40, 0.7, '{}', now() - interval '30 days', now());
  v := public.plan_trial(yes, E'Adding Sprite to\n Arts Annex closes its local gap.', 'Duke Vending ops', 'Arts Annex machine only', 'Sprite', 'Water',
    2, 1, today - 28, today - 1, today + 1, today + 28, 'local_gap_rate', 'Reverse if Water sells out twice', today + 7, 'None planned');
  assert (select org_id = duke and created_by = 'a@duke.test' and decision_id = yes and outcome is null from public.trials where id = v), 'planned, org and actor stamped';
  assert (select hypothesis from public.trials where id = v) = 'Adding Sprite to Arts Annex closes its local gap.', 'text cleaned';

  perform t.expect_error(format(plan, no, 'A hypothesis here.', 'o', 'scope', 'Takis', 2, 1, today - 28, today - 1, today + 1, today + 28, 'local_gap_rate', 'g', today + 7), '22023', 'only an accepted suggestion');
  perform t.expect_error(format(plan, 987654, 'A hypothesis here.', 'ops', 'scope', 'Sprite', 2, 1, today - 28, today - 1, today + 1, today + 28, 'local_gap_rate', 'g', today + 7), '42501', 'unknown decision');
  perform t.expect_error(format(plan, yes, 'A hypothesis here.', 'ops', 'scope', 'Sprite', 900, 1, today - 28, today - 1, today + 1, today + 28, 'local_gap_rate', 'ggg', today + 7), '42501', 'another org''s machine');
  perform t.expect_error(format(plan, yes, 'A hypothesis here.', 'ops', 'scope', 'Sprite', 2, 2, today - 28, today - 1, today + 1, today + 28, 'local_gap_rate', 'ggg', today + 7), '23514', 'compared with itself');
  perform t.expect_error(format(plan, yes, 'A hypothesis here.', 'ops', 'scope', 'Sprite', 2, 1, today - 28, today - 2, today - 1, today + 28, 'local_gap_rate', 'ggg', today + 7), '23514', 'planned after the change started');
  perform t.expect_error(format(plan, yes, 'A hypothesis here.', 'ops', 'scope', 'Sprite', 2, 1, today - 28, today + 1, today + 1, today + 28, 'local_gap_rate', 'ggg', today + 7), '23514', 'baseline runs into the trial');
  perform t.expect_error(format(plan, yes, 'A hypothesis here.', 'ops', 'scope', 'Sprite', 2, 1, today - 28, today - 1, today + 1, today + 28, 'happiness', 'ggg', today + 7), '23514', 'measures are a closed set');
  perform t.expect_error(format(plan, yes, 'short', 'ops', 'scope', 'Sprite', 2, 1, today - 28, today - 1, today + 1, today + 28, 'local_gap_rate', 'ggg', today + 7), '23514', 'a hypothesis is required');
  perform t.expect_error(format('select public.record_trial_outcome(%s, %L, %L, null)', v, 'expand', 'too early'), '22023', 'no outcome before it starts');
  perform t.expect_error(format('select public.review_trial_case(%s)', v), '22023', 'no review before an outcome');
  perform t.expect_error(format('update public.trials set hypothesis = %L where id = %s', 'changed my mind', v), '42501', 'no direct edit');
  perform t.expect_error(format('delete from public.trials where id = %s', v), '42501', 'no direct delete');
  perform t.expect_error(format('insert into public.trials (org_id, decision_id, hypothesis, owner, scope, product_added, machine_id, baseline_from, baseline_to, starts_on, ends_on, primary_metric, guardrails, review_on, created_by) values (%s, %s, %L, %L, %L, %L, 2, %L, %L, %L, %L, %L, %L, %L, %L)',
    duke, yes, 'A hypothesis here.', 'ops', 'scope', 'Sprite', today - 28, today - 1, today + 1, today + 28, 'local_gap_rate', 'ggg', today + 7, 'me'), '42501', 'no direct insert');
end $$;
reset role;

-- A trial that has run (planned in November, so written here as the owner). Not even the owner rewrites a plan.
insert into public.trials (org_id, decision_id, hypothesis, owner, scope, product_added, machine_id, comparison_machine_id,
  baseline_from, baseline_to, starts_on, ends_on, primary_metric, guardrails, review_on, created_by, created_at)
select org_id, id, 'Sprite at Arts Annex raises revenue per day.', 'Duke Vending ops', 'Arts Annex', 'Sprite', 2, 1,
  '2026-10-01', '2026-10-28', '2026-11-02', '2026-11-29', 'revenue_per_day', 'Reverse if total revenue falls', '2026-11-09', 'a@duke.test', '2026-11-01T12:00:00Z'
from public.action_decisions where action_id = 'expand:sprite:arts-annex' and decision = 'accepted';
select t.expect_error('update public.trials set ends_on = ends_on + 1', '55000', 'owner edits a plan');
select t.expect_error('delete from public.trials', '55000', 'owner deletes a trial');
select t.expect_error('truncate public.trials', '55000', 'owner truncates trials');
select t.expect_error($q$insert into public.trials (org_id, decision_id, hypothesis, owner, scope, product_added, machine_id, baseline_from, baseline_to, starts_on, ends_on, primary_metric, guardrails, review_on, created_by, created_at)
  select org_id, decision_id, hypothesis, owner, scope, product_added, machine_id, baseline_from, baseline_to, starts_on, ends_on, primary_metric, guardrails, review_on, created_by, '2026-11-05T12:00:00Z'
  from public.trials where starts_on = '2026-11-02'$q$, '23514', 'a plan recorded after its start');

select t.act_as('a@duke.test');
set role authenticated;
do $$
declare v bigint := (select id from public.trials where starts_on = '2026-11-02');
begin
  perform public.record_trial_outcome(v, 'inconclusive', E'Sales feed dropped\tfor a week.', 'Two extra restock visits');
  assert (select outcome = 'inconclusive' and outcome_reason = 'Sales feed dropped for a week.' and outcome_by = 'a@duke.test' and outcome_at is not null
          from public.trials where id = v), 'outcome recorded by name';
  perform t.expect_error(format('select public.record_trial_outcome(%s, %L, %L, null)', v, 'expand', 'second thoughts'), '55000', 'outcome set once');
  perform t.expect_error(format('select public.record_trial_outcome(%s, %L, %L, null)', (select id from public.trials where starts_on > now()::date limit 1), 'maybe', 'whatever'), '22023', 'outcome before start still refused');
  perform public.review_trial_case(v);
  assert (select partner_reviewed_by = 'a@duke.test' and partner_reviewed_at is not null from public.trials where id = v), 'reviewed by name';
  perform t.expect_error(format('select public.review_trial_case(%s)', v), '55000', 'reviewed once');
end $$;
reset role;
select t.expect_error('update public.trials set outcome = ''expand'' where outcome is not null', '55000', 'owner rewrites an outcome');
select t.expect_error('update public.trials set partner_reviewed_by = ''someone'' where partner_reviewed_by is not null', '55000', 'owner rewrites a review');

-- Another org sees none and can't act on them; an account with no org can't plan; anon can't read or plan.
select t.act_as('b@acme.test');
set role authenticated;
do $$
declare v bigint;
begin
  assert (select count(*) from public.trials) = 0, 'acme sees no duke trials';
end $$;
reset role;
select set_config('t.trial', (select id::text from public.trials where starts_on = '2026-11-02'), false);
select t.act_as('b@acme.test');
set role authenticated;
select t.expect_error(format('select public.review_trial_case(%s)', current_setting('t.trial')), '42501', 'other org reviews');
select t.expect_error(format('select public.record_trial_outcome(%s, %L, %L, null)', current_setting('t.trial'), 'expand', 'not mine'), '42501', 'other org decides');
reset role;
select t.act_as('nobody@nowhere.test');
set role authenticated;
select t.expect_error('select public.review_trial_case(1)', '42501', 'no org');
reset role;
select t.act_as('anon');
set role anon;
select t.expect_error('select 1 from public.trials', '42501', 'anon reads trials');
select t.expect_error('select public.review_trial_case(1)', '42501', 'anon reviews');
reset role;
select 'trials.test.sql: ok' as result;
