-- Only on the local synthetic database seeded at the original 407 boundary.
-- The readers are invokable only inside PostgreSQL after the cutover.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(54);

-- Run only with all three synthetic sessions and the signed stopped close.
do $$begin
 if (select count(distinct x) from (
   select org x from attendance_transition_test.expected union all select org from reader_311_test.l
   union all select org from reader_311_test.m union all select other from reader_311_test.m
   union all select org from attendance_transition_test.closed) z)<>5 then raise exception 'office collision';end if;
 if exists(select from reader_311_test.m m join reader_311_test.l l on m.actor in (l.actor,l.reviewer)
   or m.reviewer in (l.actor,l.reviewer) or m.operator in (l.actor,l.reviewer))
   or exists(select from attendance_transition_test.expected e cross join reader_311_test.m m cross join reader_311_test.l l
     where e.actor in(m.actor,m.reviewer,m.operator,l.actor,l.reviewer)) then raise exception 'actor collision';end if;
end$$;
select ok((select count(*)=2 and bool_and(p.proacl::text='{postgres=X/postgres}'
  and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef and p.provolatile='v'
  and (p.proconfig@>array['search_path=""'] or p.proconfig@>array['search_path=']))
 from pg_proc p where p.oid in ('public.attendance_v2_workflow(uuid,uuid,text)'::regprocedure,
 'public.review_attendance_v2_multi_office(uuid,uuid,text,text)'::regprocedure)),
 'both old readers keep owner, path, definer and client restrictions');
select ok(not exists(select from unnest(array['anon','authenticated','service_role','mcp_import']) r
 cross join unnest(array['public.attendance_v2_workflow(uuid,uuid,text)',
 'public.review_attendance_v2_multi_office(uuid,uuid,text,text)',
 'public.read_attendance_v2_leave_application(uuid,uuid)','public.list_attendance_v2_multi_office_tasks(uuid)',
 'private.reissue_attendance_v2_workflow(uuid,uuid)']) f
 where has_function_privilege(r,f,'execute')), 'readers and original callers stay unavailable as public RPCs');
set local role authenticated;
select throws_ok('select public.attendance_v2_workflow(null,null,''read'')','42501',
 'permission denied for function attendance_v2_workflow','no web grant for workflow history');
select throws_ok('select public.review_attendance_v2_multi_office(null,null,''read'','''')','42501',
 'permission denied for function review_attendance_v2_multi_office','no web grant for multi-office history');
reset role;
create function pg_temp.actor(a uuid,s uuid,oauth boolean default false) returns void language sql volatile as $$
 select set_config('request.jwt.claims',(jsonb_build_object('sub',a,'role','authenticated','session_id',s)||
  case when oauth then jsonb_build_object('client_id',gen_random_uuid()) else '{}'::jsonb end)::text,true)
$$;
create function pg_temp.history() returns table(relation text, n bigint, contents bytea) language plpgsql as $$
declare r regclass;
begin
 for r in select c.oid::regclass from pg_class c
  where c.relnamespace='private'::regnamespace and c.relkind='r' and c.relname ~ '^(attendance_|payroll_)'
 loop
  relation:=r::text;
  execute format('select count(*),sha256(convert_to(coalesce(string_agg(to_jsonb(s)::text,chr(10) order by to_jsonb(s)::text),''''),''UTF8'')) from %s s',r)
   into n,contents;
  return next;
 end loop;
end$$;
create temporary table sample311 as select * from pg_temp.history();
create temporary table audit311 as select event_id from public.audit_events;

select pg_temp.actor(actor,sid) from reader_311_test.l;
select is(public.attendance_v2_workflow(org,ticket,'read'),mine,'employee reads exactly the old approved leave case')
 from reader_311_test.l;
select is(public.read_attendance_v2_leave_application(org,ticket),details,'employee sees the previously approved hours and balance')
 from reader_311_test.l;
select is(public.attendance_v2_workflow(m.org,l.ticket,'read'),null::jsonb,'same employee cannot move the case to another office')
 from reader_311_test.l l cross join reader_311_test.m m;
select is(public.attendance_v2_workflow(org,ticket,op),null::jsonb,'employee workflow action denied '||coalesce(op,'NULL'))
 from reader_311_test.l cross join unnest(array[null,'submit','approve','reject','cancel','renew-approval','cancel-approval','READ']) op;
select pg_temp.actor(reviewer,reviewer_sid) from reader_311_test.l;
select is(public.attendance_v2_workflow(org,ticket,'read'),decision,'assigned reviewer reads the same case with original scope')
 from reader_311_test.l;
select is(public.read_attendance_v2_leave_application(org,ticket),details,'assigned reviewer reads the same leave details')
 from reader_311_test.l;
select is(public.attendance_v2_workflow(org,ticket,op),null::jsonb,'reviewer cannot change prior decision '||coalesce(op,'NULL'))
 from reader_311_test.l cross join unnest(array[null,'submit','approve','reject','cancel','renew-approval','cancel-approval','read ']) op;
select pg_temp.actor(actor,sid) from reader_311_test.l;
select is(private.reissue_attendance_v2_workflow(org,ticket),null::jsonb,
 'no private retry on an existing approved case can re-open the workflow')
 from reader_311_test.l;
select pg_temp.actor(colleague,other_sid) from reader_311_test.l;
select is(public.attendance_v2_workflow(org,ticket,'read'),null::jsonb,'other staff cannot read a leave case')
 from reader_311_test.l;
select pg_temp.actor(reviewer,reviewer_sid,true) from reader_311_test.l;
select is(public.attendance_v2_workflow(org,ticket,'read'),null::jsonb,'OAuth claims cannot read as the web reviewer')
 from reader_311_test.l;
select pg_temp.actor(actor,sid) from reader_311_test.m;
select is(public.read_attendance_v2_leave_application(org,ticket),null::jsonb,'unrelated office cannot use the signed leave ticket')
 from reader_311_test.l;
select is(public.review_attendance_v2_multi_office(org,task,'read',''),null::jsonb,'subject alone has no reviewer privilege')
 from reader_311_test.m;
select pg_temp.actor(operator,operator_sid) from reader_311_test.m;
select is(public.review_attendance_v2_multi_office(org,task,'read',''),null::jsonb,'a closing mandate is not a reviewer mandate')
 from reader_311_test.m;
select pg_temp.actor(reviewer,reviewer_sid) from reader_311_test.m;
select is(public.review_attendance_v2_multi_office(org,task,'read',''),details,'reviewer sees only prior metadata and the original version')
 from reader_311_test.m;
select is(public.review_attendance_v2_multi_office(org,task,'read',version::text),details,'exact current version matches')
 from reader_311_test.m;
select is(public.list_attendance_v2_multi_office_tasks(org),inbox,'original internal list keeps the same task preview')
 from reader_311_test.m;
select is(public.review_attendance_v2_multi_office(org,task,'read',(version+1)::text),null::jsonb,'never substitute a different pin')
 from reader_311_test.m;
select is(public.review_attendance_v2_multi_office(org,task,'read',null),null::jsonb,'required argument cannot be null')
 from reader_311_test.m;
select is(public.review_attendance_v2_multi_office(other,task,'read',''),null::jsonb,'case stays in its original office')
 from reader_311_test.m;
select is(public.review_attendance_v2_multi_office(org,task,op,version::text),null::jsonb,'reviewer cannot mutate the permit '||coalesce(op,'NULL'))
 from reader_311_test.m cross join unnest(array[null,'allow','revoke','read ']) op;
select pg_temp.actor(reviewer,reviewer_sid,true) from reader_311_test.m;
select is(public.review_attendance_v2_multi_office(org,task,'read',''),null::jsonb,'OAuth is not an assigned web session')
 from reader_311_test.m;
select pg_temp.actor(actor,sid) from reader_311_test.l;
select is(public.review_attendance_v2_multi_office(org,task,'read',''),null::jsonb,'no cross-office review of a known task')
 from reader_311_test.m;
savepoint revoked_employee;
update private.attendance_v2_self_read_grants g set revoked_at=clock_timestamp()
 from reader_311_test.l l where g.organization_id=l.org and g.actor_id=l.actor and g.revoked_at is null;
select (public.attendance_v2_workflow(org,ticket,'read') is null
 and public.read_attendance_v2_leave_application(org,ticket) is null) as revoked_own from reader_311_test.l \gset
rollback to revoked_employee;
select ok(:'revoked_own'::boolean,'self grant revocation removes the old case immediately');

select pg_temp.actor(reviewer,reviewer_sid) from reader_311_test.m;
savepoint session_loss;
update public.user_session_activity s set revoked_at=clock_timestamp()
 from reader_311_test.m m where (s.user_id,s.auth_session_id)=(m.reviewer,m.reviewer_sid::text);
select (public.review_attendance_v2_multi_office(org,task,'read','') is null) as no_session from reader_311_test.m \gset
rollback to session_loss;
select ok(:'no_session'::boolean,'revoked reviewer session no longer reads a permit');

savepoint permit_loss;
insert into private.attendance_v2_multi_office_revocations(decision_id)
select p.decision_id from reader_311_test.m m join private.attendance_v2_multi_office_permits p
 on (p.case_id,p.result_version)=(m.close_case,m.version);
select (public.review_attendance_v2_multi_office(org,task,'read','')->>'state'='revoked') as prior_revoked
 from reader_311_test.m \gset
rollback to permit_loss;
select ok(:'prior_revoked'::boolean,'an existing revocation remains visible as revoked');

savepoint pending;
insert into private.attendance_v2_multi_office_tasks(case_id,work_date,reviewer,designations)
 select t.case_id,t.work_date+1,t.reviewer,t.designations from private.attendance_v2_multi_office_tasks t
 join reader_311_test.m m on m.task=t.task_id returning task_id as other_day \gset
select d.version as other_pin from reader_311_test.m m join private.attendance_v2_multi_office_days d
 on d.work_date=m.day+1 and d.organization_id=m.org \gset
select (public.review_attendance_v2_multi_office(org,:'other_day','read','')->>'state'='pending'
 and public.review_attendance_v2_multi_office(org,:'other_day','allow',:'other_pin') is null
 and not exists(select from private.attendance_v2_multi_office_permits p where p.result_version=:'other_pin'))
 as still_pending from reader_311_test.m \gset
insert into private.attendance_v2_multi_office_permits(decision_id,case_id,result_version,expires_at)
 select gen_random_uuid(),close_case,:'other_pin',clock_timestamp()+interval '200 milliseconds' from reader_311_test.m;
select pg_sleep_until(expires_at) from private.attendance_v2_multi_office_permits where result_version=:'other_pin';
select (public.review_attendance_v2_multi_office(org,:'other_day','read',:'other_pin') is null) as expired_absent
 from reader_311_test.m \gset
rollback to pending;
select ok(:'still_pending'::boolean,'a pending case can be read without authorizing the day');
select ok(:'expired_absent'::boolean,'a lapsed permit cannot be displayed as active');

savepoint changed;
-- Simulate an archived successor with a changed computation. No source edits
-- or trigger overrides. Reads must not repair the ledger or revoke old permits.
insert into private.attendance_v2_multi_office_days
 (organization_id,employer_id,worker_id,work_date,previous_version,sources,worked_seconds)
select d.organization_id,d.employer_id,d.worker_id,d.work_date,d.version,d.sources,d.worked_seconds+1
 from private.attendance_v2_multi_office_days d join reader_311_test.m m on m.version=d.version;
create temporary table before_changed as select * from pg_temp.history();
select (public.review_attendance_v2_multi_office(org,task,'read','') is null
 and public.review_attendance_v2_multi_office(org,task,'read',version::text) is null
 and public.list_attendance_v2_multi_office_tasks(org)='[]'::jsonb) as bad_seconds from reader_311_test.m \gset
select not exists(select from pg_temp.history() c full join before_changed b using(relation)
  where (c.n,c.contents) is distinct from (b.n,b.contents)) as no_replacement \gset
rollback to changed;
select ok(:'bad_seconds'::boolean,'a one-second mismatch suppresses the preview, including a previously valid version');
select ok(:'no_replacement'::boolean,'no replacement, automatic refresh or revocation from a stale read');

savepoint changed_source;
insert into private.attendance_v2_multi_office_days
 (organization_id,employer_id,worker_id,work_date,previous_version,sources,worked_seconds)
select d.organization_id,d.employer_id,d.worker_id,d.work_date,d.version,
 jsonb_set(d.sources,'{0,receipt}',to_jsonb(gen_random_uuid())),d.worked_seconds
 from private.attendance_v2_multi_office_days d join reader_311_test.m m on m.version=d.version;
create temporary table before_source as select * from pg_temp.history();
select (public.review_attendance_v2_multi_office(org,task,'read','') is null) as bad_source from reader_311_test.m \gset
select not exists(select from pg_temp.history() c full join before_source b using(relation)
  where (c.n,c.contents) is distinct from (b.n,b.contents)) as no_refresh \gset
rollback to changed_source;
select ok(:'bad_source'::boolean and :'no_refresh'::boolean,'same seconds with changed original sources cannot create a new version');

savepoint missing;
insert into private.attendance_v2_multi_office_tasks(case_id,work_date,reviewer,designations)
 select t.case_id,t.work_date+2,t.reviewer,t.designations from private.attendance_v2_multi_office_tasks t
 join reader_311_test.m m on m.task=t.task_id returning task_id as missing_id \gset
select (public.review_attendance_v2_multi_office(org,:'missing_id','read','') is null
 and not exists(select from private.attendance_v2_multi_office_days where work_date=day+2)) as missing_absent
 from reader_311_test.m \gset
rollback to missing;
select ok(:'missing_absent'::boolean,'missing day has no synthesized history');
select ok(not exists(select from pg_temp.history() c full join sample311 b using(relation)
 where (c.n,c.contents) is distinct from (b.n,b.contents)),'all payroll, workflow and attendance data are unchanged');
select ok((select count(*)=7 and count(*) filter(where action_type='attendance_v2.workflow.read')=4
 and count(*) filter(where action_type='attendance_v2.multi_office.review')=3
 and bool_and(outcome='success')
 from public.audit_events a left join audit311 p using(event_id) where p.event_id is null),
 'only the seven authorized history reads append audit events');
select * from finish();
rollback;
