-- Test the day predicate with independent documents. The authenticated
-- end-to-end test also checks the caller, inbox, proofs and withdrawal.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(6);
select ok(not exists(
  select 1 from (values ('anon'),('authenticated'),('service_role'),('mcp_import')) r(actor)
    where has_function_privilege(r.actor,'private.attendance_v2_nonwork_day_confirmed(private.attendance_v2_nonwork_cases)','execute')
       or has_function_privilege(r.actor,'private.attendance_v2_nonwork_case_state(uuid,uuid,boolean)','execute')
), 'no direct client access to the day check or the ticket reader');

create temporary table nonwork_documents as
select gen_random_uuid() as org, gen_random_uuid() as employer, gen_random_uuid() as office,
  gen_random_uuid() as worker, gen_random_uuid() as legacy, gen_random_uuid() as actor, gen_random_uuid() as reviewer,
  gen_random_uuid() as first_id, gen_random_uuid() as other_id;
insert into private.attendance_v2_nonwork_cases(
  case_id,organization_id,employer_id,office_id,worker_id,legacy_staff_id,worker_actor_id,work_date,kind,evidence_id,
  evidence_fingerprint,reviewer_actor_id,pin,mode_version,recorded_by_role,recorded_at,expires_at)
select doc,org,employer,office,worker,legacy,actor,date '2028-04-08',kind,gen_random_uuid(),repeat('a',64),
  reviewer,'{}'::jsonb,1,current_user,statement_timestamp()-interval '5 minutes',expiry
from nonwork_documents d cross join lateral (values
  (first_id,'confirmed-holiday',statement_timestamp()-interval '1 minute'),
  (other_id,'confirmed-no-work',statement_timestamp()+interval '10 minutes')) v(doc,kind,expiry);

select is(private.attendance_v2_nonwork_day_confirmed(c),false,'a second intake alone cannot establish zero')
  from private.attendance_v2_nonwork_cases c join nonwork_documents d on c.case_id=d.other_id;
insert into private.attendance_v2_nonwork_confirmations(case_id,reviewer_actor_id,confirmed_at)
  select first_id,reviewer,statement_timestamp()-interval '3 minutes' from nonwork_documents;
select is(private.attendance_v2_nonwork_day_confirmed(c),true,'an earlier confirmation blocks another ticket even after expiry')
  from private.attendance_v2_nonwork_cases c join nonwork_documents d on c.case_id=d.other_id;
select is((select count(*) from private.attendance_v2_nonwork_cases c join nonwork_documents d on c.case_id=d.other_id
  cross join lateral (values
    (jsonb_build_object('organization_id',gen_random_uuid())),(jsonb_build_object('employer_id',gen_random_uuid())),
    (jsonb_build_object('office_id',gen_random_uuid())),(jsonb_build_object('worker_id',gen_random_uuid())),
    (jsonb_build_object('work_date',c.work_date+1)),(jsonb_build_object('mode_version',c.mode_version+1))
  ) v(change) where private.attendance_v2_nonwork_day_confirmed(jsonb_populate_record(c,v.change)) is false),
  6::bigint,'other organizations, employers, offices, workers, dates and modes are independent');
insert into private.attendance_v2_nonwork_withdrawals(case_id,basis_id,withdrawn_at,recorded_by_role)
  select first_id,gen_random_uuid(),clock_timestamp(),current_user from nonwork_documents;
select is(private.attendance_v2_nonwork_day_confirmed(c),false,'withdrawal allows a fresh review of the other ticket')
  from private.attendance_v2_nonwork_cases c join nonwork_documents d on c.case_id=d.other_id;
select is((select count(*) from private.attendance_v2_nonwork_confirmations f join nonwork_documents d
  on f.case_id in (d.first_id,d.other_id)),1::bigint,'the original confirmation remains and no second confirmation was inferred');
select * from finish();
rollback;
