-- #299. The initial day remains effective until the first accepted
-- correction. Thereafter the latest approval names one precise submitted
-- revision. A pending or returned proposal also holds an overlapping
-- request. Neither a withdrawal nor older drafts are additional work.
create function private.attendance_v2_leave_manual_conflict(
 x private.attendance_v2_manual_initial_submissions,lo bigint,hi bigint)
returns boolean language plpgsql stable strict security invoker set search_path='' as $$
declare
 tip private.attendance_v2_manual_revision_events;
 approval private.attendance_v2_manual_revision_events;
 candidate private.attendance_v2_manual_revision_events;
 evidence jsonb:=x.intervals; seconds int:=x.provisional_worked_seconds;
 proposal bigint;
begin
 if lo>=hi then return true;end if;
 select * into approval from private.attendance_v2_manual_revision_events
  where initial_revision=x.revision and action='approve' order by version desc limit 1;
 if found then
  select * into candidate from private.attendance_v2_manual_revision_events
    where (initial_revision,version,organization_id,initial_review_version,action)=
      (x.revision,approval.previous_version,x.organization_id,approval.initial_review_version,'submit');
  if not found or approval.organization_id<>x.organization_id then return true;end if;
  evidence:=candidate.intervals; seconds:=candidate.worked_seconds;
 end if;
 if private.attendance_v2_manual_initial_interval_seconds(x.work_date,evidence) is distinct from seconds
    or exists(select from jsonb_array_elements(evidence) i where i->>'kind'='work'
       and (i->>'startSecond')::bigint<hi and lo<(i->>'endSecond')::bigint)
 then return true;end if;
 select * into tip from private.attendance_v2_manual_revision_events
  where initial_revision=x.revision order by version desc limit 1;
 if not found or tip.action in ('withdraw','approve') then return false;end if;
 proposal:=case when tip.action='submit' then tip.version when tip.action='remand' then tip.previous_version end;
 select * into candidate from private.attendance_v2_manual_revision_events
    where (initial_revision,version,organization_id,initial_review_version,action)=
      (x.revision,proposal,x.organization_id,tip.initial_review_version,'submit');
 if not found or tip.organization_id<>x.organization_id then return true;end if;
 return private.attendance_v2_manual_initial_interval_seconds(x.work_date,candidate.intervals)
          is distinct from candidate.worked_seconds
    or exists(select from jsonb_array_elements(candidate.intervals) i where i->>'kind'='work'
       and (i->>'startSecond')::bigint<hi and lo<(i->>'endSecond')::bigint);
exception when data_exception then return true;
end$$;
revoke all on function private.attendance_v2_leave_manual_conflict(private.attendance_v2_manual_initial_submissions,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_leave_conflict(b private.attendance_v2_privilege_bindings,d date,lo int,hi int)
returns boolean language plpgsql stable security invoker set search_path='' as $$
declare staff uuid; midnight timestamptz:=d::timestamp at time zone 'Asia/Tokyo';
  starts timestamptz:=midnight+lo*interval '1 second'; stops timestamptz:=midnight+hi*interval '1 second';
begin
 select legacy_staff_id into staff from private.attendance_v2_identity_revisions where version=b.assignment_version;
 return staff is null or exists(
    select from public.internal_work_records w where (w.organization_id,w.staff_id)=(b.organization_id,staff)
      and w.deleted_at is null and w.start_at<stops and starts<w.end_at)
  or exists(select from public.report_actual_staffs x join public.reports r on r.id=x.report_id
    where x.staff_id=staff and r.deleted_at is null
      and ((r.start_at<stops and starts<r.end_at) or ((r.start_at is null or r.end_at is null) and r.service_date=d)))
  or exists(select from private.attendance_v2_manual_initial_submissions x
    where (x.employer_id,x.worker_id,x.work_date)=(b.employer_id,b.staff_id,d)
      and private.attendance_v2_leave_manual_conflict(x,extract(epoch from starts)::bigint,
       extract(epoch from stops)::bigint) is not false)
  or exists(select from private.attendance_v2_visit_duty_declarations x
    where (x.employer_id,x.worker_id,x.work_date)=(b.employer_id,b.staff_id,d)
      and not exists(select from private.attendance_v2_visit_duty_declarations y where y.previous_id=x.declaration_id)
      and (not x.complete or private.attendance_v2_visit_duty_payload(x.duty_kind,x.intervals,x.complete) is null
       or exists(select from jsonb_array_elements(x.intervals) i where i->>'kind'='work' and
          (i->>'startSecond')::int<hi and lo<(i->>'endSecond')::int)))
  or exists(select from private.attendance_v2_punch_receipts p
    where (p.employer_id,p.worker_id)=(b.employer_id,b.staff_id)
     and p.occurred_ms>=extract(epoch from starts)*1000 and p.occurred_ms<extract(epoch from stops)*1000)
  or private.attendance_v2_manual_review_competing(b.organization_id,staff,b.staff_id,d);
end $$;
