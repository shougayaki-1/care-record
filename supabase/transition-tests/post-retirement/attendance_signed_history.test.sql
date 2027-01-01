-- Real prior payroll and the signed stopped month are in different offices.
-- Run only after the native transition fixtures and the retirement migration.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select plan(18);
select org,worker,colleague,operator_id,other_org,staff,cycle_month,decision_id
  from attendance_transition_test.closed \gset
select e.org as pay_org,e.actor as pay_actor,e.sid as pay_session,e.staff as pay_staff,
  e.statements#>>'{0,contract_id}' as contract,e.statements#>>'{0,period_start}' as pay_start,
  e.statements#>>'{0,period_end}' as pay_end,i.statement_id as statement_id,i.event_id as issuance
  from attendance_transition_test.expected e join private.attendance_v2_statement_events i
    on i.statement_id=(e.statements#>>'{0,statement_id}')::uuid and i.stage='issue' \gset

select ok(to_regprocedure('public.apply_attendance_v2_formal_mode_decision(uuid,uuid,uuid,text)') is null
 and to_regprocedure('public.confirm_attendance_v2_ordinary_payroll_setup(uuid,uuid,uuid,text)') is null,
 'old setup and formal cutover are gone');
select ok(not exists(select from pg_proc p cross join (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(n)
 where p.pronamespace='public'::regnamespace and p.proname~'(^|_)attendance_v2_'
   and has_function_privilege(r.n,p.oid,'execute')), 'retained old signatures are still unavailable');
select ok(not exists(select from (values('anon'),('authenticated'),('service_role'),('mcp_import')) r(n)
  where has_schema_privilege(r.n,'attendance_transition_test','usage')), 'no access through the test expectations');
select is((select mode::text from private.attendance_v2_office_controls where organization_id=:'org'),
 'normal-stop','old office state retained');
select ok((select to_jsonb(a)=c.artifact from attendance_transition_test.closed c
 join private.attendance_v2_month_close_artifacts a on a.organization_id=c.org), 'signed monthly artifact unchanged');
select ok((select to_jsonb(e)=c.signature from attendance_transition_test.closed c
 join private.attendance_v2_privilege_events e using(decision_id)), 'immutable approval evidence unchanged');
select ok((select private.attendance_v2_ordinary_grant_provenance(version,clock_timestamp())
  from private.attendance_v2_privilege_events where decision_id=:'decision_id'), 'signature remains verifiable');
select ok((select (select jsonb_agg(to_jsonb(a) order by a.event_id) from public.audit_events a
  where a.organization_id=c.org) @> c.audited from attendance_transition_test.closed c), 'prior audit retained');

select set_config('request.jwt.claims',jsonb_build_object('sub',:'worker','role','authenticated',
  'session_id','fixture-208-15')::text,true) as who \gset
set local role authenticated;
select ok(public.read_attendance_own_closes(:'org')=jsonb_build_object('before',null,'entries',
  jsonb_build_array(jsonb_build_object('month',:'cycle_month'::date,'reopened',false))),
  'the worker retains exactly the signed month during a normal stop');
select throws_ok(format('select public.read_attendance_own_closes(%L)',:'other_org'),'42501',null,
  'the same actor cannot read another office');
select throws_ok(format('select public.read_payroll_statements(%L,null,false)',:'pay_org'),'42501',null,
  'the attendance actor cannot read another office’s payroll as their own');
select throws_ok(format('select public.read_payroll_target(%L,%L,%L,%L,%L)',
  :'pay_org',:'pay_staff',:'contract',:'pay_start',:'pay_end'),'42501',null,
  'the attendance actor cannot read the manager history');
select throws_ok(format('select public.download_payroll_statement(%L,%L,%L,false,%L,gen_random_uuid())',
  :'pay_org',:'pay_staff',:'statement_id',:'issuance'),'42501',null,
  'a known issue ID does not permit a historical CSV download');
reset role;

select set_config('request.jwt.claims',jsonb_build_object('sub',:'colleague','role','authenticated',
  'session_id','fixture-208-14')::text,true) as who \gset
set local role authenticated;
select is(public.read_attendance_own_closes(:'org')->'entries','[]'::jsonb,
  'another member gets none of the worker’s receipts');
reset role;
select set_config('request.jwt.claims',jsonb_build_object('sub',:'operator_id','role','authenticated',
  'session_id','fixture-208-18')::text,true) as who \gset
set local role authenticated;
select throws_ok(format('select public.read_attendance_own_closes(%L)',:'org'),'42501',null,
  'the former operator does not inherit the worker identity');
reset role;

select set_config('request.jwt.claims',jsonb_build_object('sub',:'pay_actor','role','authenticated',
  'session_id',:'pay_session')::text,true) as who \gset
set local role authenticated;
select is(jsonb_array_length(public.read_payroll_statements(:'pay_org',null,false)),2,
  'the original recipient still reads both payroll editions');
select throws_ok(format('select public.read_attendance_own_closes(%L)',:'org'),'42501',null,
  'the payroll office cannot read the other office’s signed month');
reset role;

-- Only vary the active pointer inside this rolled-back test.
update private.attendance_v2_close_heads set state='reopened',active_result_version=null
 where (organization_id,staff_id,close_kind,period_start)=(:'org',:'staff','attendance',:'cycle_month');
select set_config('request.jwt.claims',jsonb_build_object('sub',:'worker','role','authenticated',
  'session_id','fixture-208-15')::text,true) as who \gset
set local role authenticated;
select is(public.read_attendance_own_closes(:'org')#>>'{entries,0,reopened}','true',
  'the ordinary endpoint also reports a reopened legacy result');
reset role;
select * from finish();
rollback;
