-- #291. #411 can re-open a single approved correction at a time. Do
-- not create a successor that would strand the first one before re-open.
-- This predicate only withholds a write. It cannot grant access or certify
-- any chain: #411 and the manual / visit history checks still do that.
create function private.attendance_v2_correction_waits_for_month(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_day date,p_mode bigint
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare
  seal bigint;
  reopened boolean;
  first_day date;
  end_day date;
begin
  -- All callers already hold the employer lock (#262, #391, #600).
  -- The active close, manual events and visit declarations all allocate
  -- from attendance_v2_gate_version (CACHE 1, NO CYCLE) under that lock.
  -- Compare versions, never clocks, and start over after each new seal.
  select a.result_version,h.state='reopened',a.period_start,a.period_end_exclusive
    into seal,reopened,first_day,end_day
  from private.attendance_v2_close_heads h
  join private.attendance_v2_month_close_artifacts a
    on (a.result_version,a.organization_id,a.worker_id,a.period_start,a.period_end_exclusive)=
       (h.last_sealed_result_version,h.organization_id,h.staff_id,h.period_start,h.period_end_exclusive)
  where (h.organization_id,h.staff_id,h.close_kind)=(p_org,p_worker,'attendance')
    and (a.employer_id,a.office_id,a.mode_version)=(p_employer,p_office,p_mode)
    and a.period_start<=p_day and p_day<a.period_end_exclusive
    and (h.state='reopened' or (h.state='finalized'
      and (h.active_result_version,h.head_version)=(a.result_version,a.head_version)));
  if not found then return false; end if;
  if reopened then return true; end if;

  -- A returned visit can be corrected only on the same day. A pending
  -- declaration must remain the reviewable head, even for that day.
  if exists(
    select 1 from private.attendance_v2_visit_duty_declarations d
    left join private.attendance_v2_visit_duty_reviews r
      on (r.organization_id,r.declaration_id)=(d.organization_id,d.declaration_id)
    where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.mode_version)=
      (p_org,p_employer,p_office,p_worker,p_mode)
      and d.work_date>=first_day and d.work_date<end_day and d.revision>seal
      and (d.work_date<>p_day or r.outcome is distinct from 'returned')
  ) then return true; end if;

  -- Pending manual requests already disallow same-day resubmission.
  -- Keep their review/withdrawal and a same-day remand resubmission open.
  -- A withdrawal frees the month only if no newer approval remains.
  return exists(
    select 1 from private.attendance_v2_manual_initial_submissions s
    cross join lateral (
      select e.action from private.attendance_v2_manual_revision_events e
      where e.initial_revision=s.revision and e.version>seal order by e.version desc limit 1
    ) tip
    where (s.organization_id,s.employer_id,s.office_id,s.worker_id,s.mode_version)=
      (p_org,p_employer,p_office,p_worker,p_mode)
      and s.work_date>=first_day and s.work_date<end_day
      and ((s.work_date<>p_day and tip.action in ('submit','remand'))
        or exists(select 1 from private.attendance_v2_manual_revision_events e
          where e.initial_revision=s.revision and e.version>seal and e.action='approve'))
  );
end $$;

-- #262 reads this again after locking for write. The withdrawal path
-- remains independent of canSubmit/canReview, including for legacy drafts.
create or replace function private.attendance_v2_manual_reseal_in_progress(s private.attendance_v2_manual_initial_submissions)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.attendance_v2_month_reopen_events e
    join private.attendance_v2_close_heads h on h.head_version=e.reopened_head_version and h.state='reopened'
    where (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.mode_version)
      =(s.organization_id,s.employer_id,s.office_id,s.worker_id,s.mode_version)
      and s.work_date>=e.period_start and s.work_date<e.period_end_exclusive)
    or private.attendance_v2_correction_waits_for_month(
      s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version)
$$;

-- Apply the new check only to declarations. #600 still guards reviews
-- while reopened. A pending declaration must remain independently reviewable.
create or replace function private.attendance_v2_guard_visit_declaration()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  perform private.attendance_v2_guard_visit_reseal(new.organization_id,new.employer_id,new.office_id,
    new.worker_id,new.work_date,new.mode_version);
  if private.attendance_v2_correction_waits_for_month(new.organization_id,new.employer_id,new.office_id,
    new.worker_id,new.work_date,new.mode_version) then
    raise check_violation using message='attendance visit month awaiting reseal';
  end if;
  return new;
end $$;

create or replace function public.read_attendance_v2_own_visit_duty_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb;s jsonb;source jsonb;d private.attendance_v2_visit_duty_declarations%rowtype;
 old private.attendance_v2_visit_duty_declarations%rowtype;current_view jsonb;prior_view jsonb;waiting boolean;
begin
 v:=private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-view-own',false);
 if v is null then return '{"status":"denied"}'::jsonb;end if;
 s:=private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-submit-own',false);
 if not private.attendance_v2_visit_duty_same_subject(v,s) then s:=null;end if;
 source:=private.attendance_v2_visit_duty_source_snapshot(v,p_work_date,pg_catalog.clock_timestamp());
 if source is null then return '{"status":"held"}'::jsonb;end if;
 d:=private.attendance_v2_visit_duty_head(v,p_work_date);
 if d.declaration_id is not null and not private.attendance_v2_visit_duty_matches(d,v) then return '{"status":"held"}'::jsonb;end if;
 current_view:=private.attendance_v2_visit_duty_projection(d,source,false);
 select x.* into old from private.attendance_v2_visit_duty_declarations x join private.attendance_v2_visit_duty_reviews r on r.declaration_id=x.declaration_id and r.outcome='confirmed'
 where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date)=(d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date)
  and x.revision<d.revision and private.attendance_v2_visit_duty_matches(x,v) order by x.revision desc limit 1;
 prior_view:=private.attendance_v2_visit_duty_projection(old,source,true);
 -- The existing #391 read holds a shared lock on the employer. Never
 -- disclose why a grant is absent to a reader without submission rights.
 waiting:=s is not null and private.attendance_v2_correction_waits_for_month(p_organization_id,
  (v->>'employer')::uuid,(v->>'office')::uuid,(v->>'worker')::uuid,p_work_date,(v->>'mode')::bigint);
 if private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-view-own',false) is distinct from v
  or (s is not null and private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-submit-own',false) is distinct from s)
  or source is distinct from private.attendance_v2_visit_duty_source_snapshot(v,p_work_date,pg_catalog.clock_timestamp())
  or private.attendance_v2_visit_duty_head(v,p_work_date) is distinct from d
  or private.attendance_v2_visit_duty_projection(d,source,false) is distinct from current_view then return '{"status":"held"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','workDate',p_work_date,'modeVersion',(v->>'mode')::bigint,'viewGrant',(v->>'grant')::bigint,
  'submitGrant',case when not waiting then (s->>'grant')::bigint end,'source',source,'current',current_view,'previousConfirmed',prior_view)
  ||case when waiting then '{"heldForReseal":true}'::jsonb else '{}'::jsonb end;
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;

revoke all on function private.attendance_v2_correction_waits_for_month(uuid,uuid,uuid,uuid,date,bigint),
  private.attendance_v2_manual_reseal_in_progress(private.attendance_v2_manual_initial_submissions),
  private.attendance_v2_guard_visit_declaration(),
  public.read_attendance_v2_own_visit_duty_day(uuid,date)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_visit_duty_day(uuid,date) to authenticated;
