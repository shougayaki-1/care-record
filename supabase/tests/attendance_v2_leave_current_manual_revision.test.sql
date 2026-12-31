-- One synthetic #250 chain. The immutable historical events must remain
-- available for audit without permanently preventing a corrected absence.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(12);

create temporary table manual_leave_ids as select gen_random_uuid() org,gen_random_uuid() employer,
 gen_random_uuid() office,gen_random_uuid() worker,gen_random_uuid() subject,gen_random_uuid() reviewer,
 gen_random_uuid() staff,date '2026-09-07' d;
insert into private.attendance_v2_identity_employers(employer_id,registered_at,approved_at,approved_by,approval_basis_id)
 select employer,now()-interval '2 days',now()-interval '1 day',reviewer,gen_random_uuid() from manual_leave_ids;

create function pg_temp.hour_299(start_hour int) returns bigint language sql stable strict as $$
 select extract(epoch from d::timestamp at time zone 'Asia/Tokyo')::bigint+3600*start_hour from manual_leave_ids
$$;
create function pg_temp.slot_299(start_hour int) returns jsonb language sql stable strict as $$
 select jsonb_build_array(jsonb_build_object('kind','work','startSecond',pg_temp.hour_299(start_hour),
    'endSecond',pg_temp.hour_299(start_hour+1)))
$$;
insert into private.attendance_v2_manual_initial_submissions
 (request_id,organization_id,employer_id,office_id,worker_id,actor_id,legacy_staff_id,work_date,mode_version,
  grant_version,binding_version,office_binding_version,selection_revision,selection_head_version,person_pins,
  intervals,provisional_worked_seconds,confirmed_by_subject_at)
 select gen_random_uuid(),org,employer,office,worker,subject,staff,d,71,1,2,3,4,5,'{}'::jsonb,
   pg_temp.slot_299(9),3600,clock_timestamp() from manual_leave_ids;
insert into private.attendance_v2_manual_initial_reviews
 (source_revision,organization_id,employer_id,office_id,worker_id,work_date,mode_version,policy_version,
 view_grant_version,approve_grant_version,actor_id,request_id,actor_person_id,selection_revision,selection_head_version,state,decided_at)
 select s.revision,org,employer,office,worker,d,71,1,2,3,reviewer,gen_random_uuid(),reviewer,4,5,'approved',clock_timestamp()
 from private.attendance_v2_manual_initial_submissions s join manual_leave_ids i on i.org=s.organization_id;
create function pg_temp.correct_299(kind text,start_hour int default null) returns void language sql volatile as $$
 insert into private.attendance_v2_manual_revision_events(initial_revision,initial_review_version,previous_version,
  organization_id,actor_id,request_id,action,reason,intervals,worked_seconds,mode_version,policy_version,actor_scope,recorded_at)
 select s.revision,r.version,(select max(e.version) from private.attendance_v2_manual_revision_events e where e.initial_revision=s.revision),
   i.org,case when kind in ('submit','withdraw') then i.subject else i.reviewer end,gen_random_uuid(),kind,
   case when kind<>'approve' then 'synthetic' end,pg_temp.slot_299(start_hour),case when kind='submit' then 3600 end,
   71,1,'{}',clock_timestamp()
 from private.attendance_v2_manual_initial_submissions s join manual_leave_ids i on i.org=s.organization_id
 join private.attendance_v2_manual_initial_reviews r on r.source_revision=s.revision
$$;
create function pg_temp.conflict_299(start_hour int) returns boolean language sql stable as $$
 select private.attendance_v2_leave_manual_conflict(s,pg_temp.hour_299(start_hour),pg_temp.hour_299(start_hour+1))
 from private.attendance_v2_manual_initial_submissions s join manual_leave_ids i on i.org=s.organization_id
$$;
select ok(pg_temp.conflict_299(9),'the originally approved shift blocks overlapping leave');
select ok(not pg_temp.conflict_299(10),'half-open leave may begin at the exact end');
select pg_temp.correct_299('submit',12);
select ok(pg_temp.conflict_299(9) and pg_temp.conflict_299(12),'pending includes approved and proposed time');
select pg_temp.correct_299('remand');
select ok(pg_temp.conflict_299(9) and pg_temp.conflict_299(12),'a returned conflict remains unresolved');
select pg_temp.correct_299('submit',13);
select ok(not pg_temp.conflict_299(12),'superseded draft no longer controls leave');
select pg_temp.correct_299('approve');
select ok(not pg_temp.conflict_299(9),'a corrected initial submission no longer blocks an absence');
select ok(pg_temp.conflict_299(13),'latest approved revision still blocks a conflict');
select pg_temp.correct_299('submit',15);
select pg_temp.correct_299('withdraw');
select ok(pg_temp.conflict_299(13) and not pg_temp.conflict_299(15),'withdrawal restores the approved shift');
select pg_temp.correct_299('submit',16);
select pg_temp.correct_299('approve');
select ok(not pg_temp.conflict_299(13) and pg_temp.conflict_299(16),'only the current approved version applies');
select is((select count(*) from private.attendance_v2_manual_revision_events e join manual_leave_ids i on e.organization_id=i.org),
 8::bigint,'historical corrections remain intact');
select ok(not has_function_privilege('authenticated',
 'private.attendance_v2_leave_manual_conflict(private.attendance_v2_manual_initial_submissions,bigint,bigint)','EXECUTE'),
 'the resolver is not a browser operation');
select ok(not has_function_privilege('service_role',
 'private.attendance_v2_leave_manual_conflict(private.attendance_v2_manual_initial_submissions,bigint,bigint)','EXECUTE'),
 'no service role access');
select * from finish();
rollback;
