begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(9);

select is((select count(*) from private.attendance_v2_review_deadlines),0::bigint,
 'no default handover, pay deadline or organization opt-in');
select is((select count(*) from private.attendance_v2_review_reminders),0::bigint,'no implied staff or payroll recipients');
select ok((select count(*)=2 and bool_and(c.relrowsecurity and c.relforcerowsecurity
  and not exists(select from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
    where has_table_privilege(actor,c.oid,'SELECT,INSERT,UPDATE,DELETE')))
 from pg_class c where c.oid in ('private.attendance_v2_review_deadlines'::regclass,'private.attendance_v2_review_reminders'::regclass)),
 'deadline, pending event and receipt associations are private');
select ok((select count(*)=6 and bool_and(not p.prosecdef and not exists(
 select from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor) where has_function_privilege(actor,p.oid,'execute')))
 from pg_proc p where p.pronamespace='private'::regnamespace and p.proname in ('attendance_v2_review_recipient',
 'attendance_v2_review_pending','attendance_v2_notify_review','attendance_v2_deadline_changed',
 'attendance_v2_sweep_before_deadlines','attendance_v2_recalc_sweep')),
 'the authority check, notification writer and bounded daily reconciliation are not callable by clients');
select ok(has_function_privilege('authenticated','public.list_attendance_v2_review_deadlines(uuid)','execute')
 and not exists(select from (values('anon'),('service_role'),('mcp_import')) r(actor)
 where has_function_privilege(actor,'public.list_attendance_v2_review_deadlines(uuid)','execute')),
 'only browser client admits the review endpoint');
select is(public.list_attendance_v2_review_deadlines(gen_random_uuid()),null::jsonb,'no session yields no work or deadline metadata');
select is(private.attendance_v2_notify_review(gen_random_uuid()),0,'no trusted instruction cannot produce an alert');
select ok((select count(*)=3 from pg_trigger where tgname='z_review_notice' and tgenabled='O'),
 'submissions, corrections and late instructions share the notification path');
with spans as (select jsonb_build_array(jsonb_build_object('kind','work',
 'startSecond',extract(epoch from timestamptz '2028-05-02 09:00:00+09')::bigint,
 'endSecond',extract(epoch from timestamptz '2028-05-02 18:00:00+09')::bigint)) as items)
select is(private.attendance_v2_manual_initial_interval_seconds('2028-05-02',items),32400,
 'R09 continuous work is nine hours even when the scheduled break is 12 to 13') from spans;
select * from finish();
rollback;
