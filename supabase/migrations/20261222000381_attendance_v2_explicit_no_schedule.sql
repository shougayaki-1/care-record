-- #294 §11: explicitly verified no scheduled assignment. Absence from V1
-- is only a negative prerequisite for a human proposal, never a confirmed
-- state, statutory holiday, actual non-work, or payroll zero on its own.
-- V1 permits a segment interval which is not contained by its parent
-- shift. Its separate time must be considered for absence; malformed or
-- non-finite linked intervals are unknown, never an empty schedule.
create function private.attendance_v2_schedule_interval_touches_day(p_start timestamptz,p_end timestamptz,p_day date)
returns boolean language sql immutable security invoker set search_path='' as $$
  select case when p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end) or p_start>=p_end then true
    else p_start<((p_day+1)::timestamp at time zone 'Asia/Tokyo') and p_end>(p_day::timestamp at time zone 'Asia/Tokyo') end
$$;
create function private.attendance_v2_schedule_segment_conflict(
  p_shift_start timestamptz,p_shift_end timestamptz,p_seg_start timestamptz,p_seg_end timestamptz,p_day date
) returns boolean language sql immutable security invoker set search_path='' as $$
  select (private.attendance_v2_schedule_interval_touches_day(p_shift_start,p_shift_end,p_day)
    or private.attendance_v2_schedule_interval_touches_day(p_seg_start,p_seg_end,p_day))
    and (p_shift_start is null or p_shift_end is null or p_seg_start is null or p_seg_end is null
      or not isfinite(p_shift_start) or not isfinite(p_shift_end) or not isfinite(p_seg_start) or not isfinite(p_seg_end)
      or p_shift_start>=p_shift_end or p_seg_start>=p_seg_end or p_seg_start<p_shift_start or p_seg_end>p_shift_end)
$$;
create function private.attendance_v2_schedule_has_any_assignment(p_org uuid,p_staff uuid,p_day date)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.shifts s
    where s.organization_id=p_org and s.deleted_at is null
      and ((private.attendance_v2_schedule_interval_touches_day(s.start_at,s.end_at,p_day)
        and exists(select 1 from public.shift_staffs a where (a.shift_id,a.staff_id)=(s.id,p_staff)))
      or exists(select 1 from public.shift_segments g join public.shift_segment_staffs a on a.segment_id=g.id
        where (g.shift_id,a.staff_id)=(s.id,p_staff)
          and (private.attendance_v2_schedule_interval_touches_day(s.start_at,s.end_at,p_day)
            or private.attendance_v2_schedule_interval_touches_day(g.start_at,g.end_at,p_day)))))
$$;

create function private.attendance_v2_schedule_absence_source(p_org uuid,p_scope jsonb,p_day date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  if p_scope is null or p_day is null or p_day not between date '1000-01-01' and date '9999-12-30'
    or private.attendance_v2_schedule_has_any_assignment(p_org,(p_scope->>'legacyStaff')::uuid,p_day) then return null; end if;
  return jsonb_build_object('kind','no-schedule','sources','[]'::jsonb,'checkedDate',p_day,
    'worker',p_scope->'worker','bindingVersion',p_scope->'bindingVersion','officeBindingVersion',p_scope->'officeBindingVersion',
    'modeVersion',p_scope->'modeVersion');
end $$;

-- A no-schedule proposal cannot erase a formerly scheduled/cancelled
-- native shift which disappeared. Such a history still requires the
-- existing explicit V1 correction/cancellation path.
create function private.attendance_v2_schedule_absence_successor(p_previous uuid,p_org uuid,p_scope jsonb,p_day date)
returns boolean language sql stable security invoker set search_path='' as $$
  select p_previous is not distinct from private.attendance_v2_schedule_head(p_org,p_scope,p_day)
    and (p_previous is null or exists(select 1 from private.attendance_v2_schedule_proposals p
      where p.proposal_id=p_previous and p.source_snapshot->>'kind'='no-schedule'))
$$;

-- Existing assigned shifts outside the requested day could be retimed into
-- it. Staff FK lock prevents new assignments; locking every already-linked
-- shift (including deleted/draft rows) prevents that absence phantom. Bound
-- the lock set and hold instead of claiming a partial source is complete.
create function private.attendance_v2_schedule_lock_subject_shifts(p_org uuid,p_staff uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare ids uuid[]; segment_ids uuid[];
begin
  select array_agg(x.id order by x.id) into ids from (
    select s.id from public.shifts s where s.organization_id=p_org
      and (exists(select 1 from public.shift_staffs a where (a.shift_id,a.staff_id)=(s.id,p_staff))
        or exists(select 1 from public.shift_segments g join public.shift_segment_staffs a on a.segment_id=g.id
          where (g.shift_id,a.staff_id)=(s.id,p_staff)))
      order by s.id limit 1025) x;
  if coalesce(cardinality(ids),0)>1024 then return false; end if;
  perform s.id from public.shifts s where s.id=any(ids) order by s.id for update;
  select array_agg(x.id order by x.id) into segment_ids from (
    select s.id from public.shift_segments s where s.shift_id=any(ids) order by s.id limit 4097) x;
  if coalesce(cardinality(segment_ids),0)>4096 then return false; end if;
  perform s.id from public.shift_segments s where s.id=any(segment_ids) order by s.id for update;
  return true;
end $$;

-- Same lock epoch as the existing schedule writer; in the no-assignment
-- case the worker row FOR UPDATE is essential to serialize V1 foreign-key
-- assignment inserts. No source rows are fabricated or changed.
create function private.attendance_v2_schedule_absence_lock(p_org uuid,p_scope jsonb)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare a uuid:=auth.uid(); holder uuid;
begin
  if p_scope is null or private.get_member_shift_action_scope(p_org,a,'view') is distinct from 'all' then return false; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=(p_scope->>'employer')::uuid for no key update;
  if not found then return false; end if;
  perform 1 from private.attendance_v2_office_controls c where (c.organization_id,c.state_version,c.mode)
    =(p_org,(p_scope->>'modeVersion')::bigint,'formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return false; end if;
  perform 1 from public.profiles p where p.id=a and p.last_organization_id=p_org and p.deleted_at is null for share;
  if not found then return false; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return false; end if;
  select e.holder_actor_id into holder from private.attendance_v2_privilege_events e where e.version=(p_scope->>'grantVersion')::bigint;
  if holder is distinct from a then return false; end if;
  perform 1 from auth.users u where u.id in (a,(p_scope->>'workerActor')::uuid,(p_scope->>'issuerActor')::uuid) order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=p_org and
    m.user_id in (a,(p_scope->>'workerActor')::uuid,(p_scope->>'issuerActor')::uuid) order by m.user_id for share;
  perform 1 from public.staffs x where (x.organization_id,x.id,x.user_id)
    =(p_org,(p_scope->>'legacyStaff')::uuid,(p_scope->>'workerActor')::uuid)
    and x.deleted_at is null and x.archived_at is null for update;
  return found and private.attendance_v2_schedule_lock_subject_shifts(p_org,(p_scope->>'legacyStaff')::uuid)
    and private.attendance_v2_schedule_browser(p_org,clock_timestamp())
    and private.get_member_shift_action_scope(p_org,a,'view')='all';
end $$;

create function private.attendance_v2_schedule_absence_reviewable(
  p private.attendance_v2_schedule_proposals,p_scope jsonb,p_at timestamptz
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare owner_grant jsonb;
begin
  if p_scope is null or p.proposal_id is null or p.expires_at<=p_at or p.source_snapshot->>'kind' is distinct from 'no-schedule'
    or p.proposer_actor_id=auth.uid() or p.proposer_person_id=(p_scope->>'person')::uuid
    or private.get_member_shift_action_scope(p.organization_id,auth.uid(),'view') is distinct from 'all'
    or private.get_member_shift_action_scope(p.organization_id,p.proposer_actor_id,'view') is distinct from 'all'
    or (p.employer_id,p.office_id,p.worker_id,p.worker_person_id,p.binding_version,p.office_binding_version,p.mode_version)
       is distinct from ((p_scope->>'employer')::uuid,(p_scope->>'office')::uuid,(p_scope->>'worker')::uuid,
          (p_scope->>'workerPerson')::uuid,(p_scope->>'bindingVersion')::bigint,(p_scope->>'officeBindingVersion')::bigint,
          (p_scope->>'modeVersion')::bigint)
    or not private.attendance_v2_schedule_absence_successor(p.previous_proposal_id,p.organization_id,p_scope,p.work_date)
    or private.attendance_v2_schedule_absence_source(p.organization_id,p_scope,p.work_date) is distinct from p.source_snapshot-'reason'
    or exists(select 1 from private.attendance_v2_schedule_versions v where v.proposal_id=p.proposal_id)
  then return false; end if;
  owner_grant:=private.attendance_v2_schedule_grant(p.organization_id,p.proposer_grant_version,p.work_date,
    'attendance-schedule-propose',p.proposer_actor_id,p_at);
  return coalesce(owner_grant is not null and owner_grant->'person'=to_jsonb(p.proposer_person_id)
    and (owner_grant->'employer',owner_grant->'office',owner_grant->'worker',owner_grant->'workerPerson',
      owner_grant->'legacyStaff',owner_grant->'bindingVersion',owner_grant->'officeBindingVersion',owner_grant->'modeVersion')
      is not distinct from (p_scope->'employer',p_scope->'office',p_scope->'worker',p_scope->'workerPerson',
      p_scope->'legacyStaff',p_scope->'bindingVersion',p_scope->'officeBindingVersion',p_scope->'modeVersion'),false);
end $$;

create function public.propose_attendance_v2_schedule_no_assignment(
  p_organization_id uuid,p_work_date date,p_grant_version bigint,p_absence_pin text,p_reason text,p_expected_previous uuid default null
) returns text language plpgsql volatile security definer set search_path='' as $$
declare s jsonb; source jsonb; h uuid; k uuid; t timestamptz:=clock_timestamp();
begin
  if not private.attendance_v2_schedule_browser(p_organization_id,t)
    or p_absence_pin is null or length(p_absence_pin)<>64 or p_absence_pin!~'^[0-9a-f]{64}$'
    or p_reason is null or length(p_reason) not between 1 and 500 or p_reason<>btrim(p_reason) or p_reason~'[[:cntrl:]]' then return 'held'; end if;
  s:=private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p_work_date,'attendance-schedule-propose',auth.uid(),t);
  if not private.attendance_v2_schedule_absence_lock(p_organization_id,s) then return 'held'; end if;
  t:=clock_timestamp();
  if s is distinct from private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p_work_date,'attendance-schedule-propose',auth.uid(),t) then return 'held'; end if;
  source:=private.attendance_v2_schedule_absence_source(p_organization_id,s,p_work_date);
  h:=private.attendance_v2_schedule_head(p_organization_id,s,p_work_date);
  if source is null or h is distinct from p_expected_previous
    or not private.attendance_v2_schedule_absence_successor(h,p_organization_id,s,p_work_date)
    or private.attendance_v2_schedule_digest(source) is distinct from p_absence_pin
    or exists(select 1 from private.attendance_v2_schedule_proposals p where p.proposal_id=h and p.source_snapshot=source||jsonb_build_object('reason',p_reason))
    or exists(select 1 from private.attendance_v2_schedule_proposals p where
      (p.organization_id,p.employer_id,p.office_id,p.worker_id,p.work_date,p.mode_version,p.binding_version,p.office_binding_version)
        =(p_organization_id,(s->>'employer')::uuid,(s->>'office')::uuid,(s->>'worker')::uuid,p_work_date,(s->>'modeVersion')::bigint,
          (s->>'bindingVersion')::bigint,(s->>'officeBindingVersion')::bigint)
      and p.source_snapshot-'reason'=source and p.previous_proposal_id is not distinct from h and p.expires_at>t
      and private.attendance_v2_schedule_grant(p.organization_id,p.proposer_grant_version,p_work_date,'attendance-schedule-propose',p.proposer_actor_id,t) is not null)
      then return 'held'; end if;
  source:=source||jsonb_build_object('reason',p_reason);
  insert into private.attendance_v2_schedule_proposals(organization_id,employer_id,office_id,worker_id,worker_person_id,work_date,
    binding_version,office_binding_version,mode_version,proposer_grant_version,proposer_actor_id,proposer_person_id,previous_proposal_id,
    source_snapshot,source_pin,proposed_at,expires_at)
    values(p_organization_id,(s->>'employer')::uuid,(s->>'office')::uuid,(s->>'worker')::uuid,(s->>'workerPerson')::uuid,
      p_work_date,(s->>'bindingVersion')::bigint,(s->>'officeBindingVersion')::bigint,(s->>'modeVersion')::bigint,
      p_grant_version,auth.uid(),(s->>'person')::uuid,h,source,private.attendance_v2_schedule_digest(source),t,t+interval '30 minutes') returning proposal_id into k;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.schedule.no_assignment.proposed','attendance_v2_schedule_proposal',k::text,auth.jwt()->>'session_id','success');
  t:=clock_timestamp();
  if not private.attendance_v2_schedule_browser(p_organization_id,t) or private.get_member_shift_action_scope(p_organization_id,auth.uid(),'view') is distinct from 'all'
    or s is distinct from private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p_work_date,'attendance-schedule-propose',auth.uid(),t)
    or source-'reason' is distinct from private.attendance_v2_schedule_absence_source(p_organization_id,s,p_work_date) then raise check_violation; end if;
  return 'proposed';
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return 'held';
end $$;

create function public.confirm_attendance_v2_schedule_no_assignment(
  p_organization_id uuid,p_proposal_id uuid,p_review_id uuid,p_grant_version bigint,p_proof text
) returns text language plpgsql volatile security definer set search_path='' as $$
declare p private.attendance_v2_schedule_proposals%rowtype; s jsonb; t timestamptz:=clock_timestamp(); k uuid;
begin
  if not private.attendance_v2_schedule_browser(p_organization_id,t) then return 'held'; end if;
  select x.* into p from private.attendance_v2_schedule_proposals x where (x.organization_id,x.proposal_id,x.review_id)=(p_organization_id,p_proposal_id,p_review_id)
    and x.source_snapshot->>'kind'='no-schedule';
  if not found then return 'held'; end if;
  s:=private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p.work_date,'attendance-schedule-confirm',auth.uid(),t);
  if not private.attendance_v2_schedule_absence_reviewable(p,s,t) or not private.attendance_v2_schedule_absence_lock(p_organization_id,s) then return 'held'; end if;
  perform 1 from auth.users u where u.id=p.proposer_actor_id for share;
  perform 1 from public.organization_members m where (m.organization_id,m.user_id)=(p_organization_id,p.proposer_actor_id) for share;
  t:=clock_timestamp();
  if s is distinct from private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p.work_date,'attendance-schedule-confirm',auth.uid(),t)
    or not private.attendance_v2_schedule_absence_reviewable(p,s,t) or not public.current_user_has_password()
    or not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,p_proposal_id,null,p_review_id,p_proof)
    then return 'held'; end if;
  t:=clock_timestamp();
  if not private.attendance_v2_schedule_browser(p_organization_id,t)
    or s is distinct from private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p.work_date,'attendance-schedule-confirm',auth.uid(),t)
    or not private.attendance_v2_schedule_absence_reviewable(p,s,t) then raise check_violation; end if;
  insert into private.attendance_v2_schedule_versions(proposal_id,reviewer_grant_version,reviewer_actor_id,reviewer_person_id,confirmed_at)
    values(p.proposal_id,p_grant_version,auth.uid(),(s->>'person')::uuid,t) returning proposal_id into k;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.schedule.no_assignment.confirmed','attendance_v2_schedule_proposal',k::text,auth.jwt()->>'session_id',p_review_id::text,'success');
  t:=clock_timestamp();
  if t>=p.expires_at or not private.attendance_v2_schedule_browser(p_organization_id,t)
    or private.get_member_shift_action_scope(p_organization_id,auth.uid(),'view') is distinct from 'all'
    or private.get_member_shift_action_scope(p_organization_id,p.proposer_actor_id,'view') is distinct from 'all'
    or s is distinct from private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p.work_date,'attendance-schedule-confirm',auth.uid(),t)
    or private.attendance_v2_schedule_grant(p_organization_id,p.proposer_grant_version,p.work_date,'attendance-schedule-propose',p.proposer_actor_id,t) is null
    or p.source_snapshot-'reason' is distinct from private.attendance_v2_schedule_absence_source(p_organization_id,s,p.work_date)
    or private.attendance_v2_schedule_head(p_organization_id,s,p.work_date) is distinct from k then raise check_violation; end if;
  return 'confirmed';
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return 'held';
end $$;

-- Existing real scheduled/cancelled route remains intact, except a newly
-- published no-assignment head cannot make a never-confirmed V1 cancellation
-- count as a legitimate successor cancellation.
create or replace function private.attendance_v2_schedule_successor(p_previous uuid,p_source jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
  select p_source is not null and (p_previous is null or exists(
    select 1 from private.attendance_v2_schedule_proposals old
    where old.proposal_id=p_previous and not(old.source_snapshot->>'kind'='no-schedule' and p_source->>'kind'='cancelled')
      and not exists(select 1 from jsonb_array_elements(old.source_snapshot->'sources') had
        where not exists(select 1 from jsonb_array_elements(p_source->'sources') has where has->>'shift'=had->>'shift'))))
$$;

revoke all on function private.attendance_v2_schedule_has_any_assignment(uuid,uuid,date),
  private.attendance_v2_schedule_interval_touches_day(timestamptz,timestamptz,date),
  private.attendance_v2_schedule_segment_conflict(timestamptz,timestamptz,timestamptz,timestamptz,date),
  private.attendance_v2_schedule_absence_source(uuid,jsonb,date),private.attendance_v2_schedule_absence_successor(uuid,uuid,jsonb,date),
  private.attendance_v2_schedule_absence_lock(uuid,jsonb),private.attendance_v2_schedule_lock_subject_shifts(uuid,uuid),
  private.attendance_v2_schedule_absence_reviewable(private.attendance_v2_schedule_proposals,jsonb,timestamptz),
  public.propose_attendance_v2_schedule_no_assignment(uuid,date,bigint,text,text,uuid),
  public.confirm_attendance_v2_schedule_no_assignment(uuid,uuid,uuid,bigint,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.propose_attendance_v2_schedule_no_assignment(uuid,date,bigint,text,text,uuid),
  public.confirm_attendance_v2_schedule_no_assignment(uuid,uuid,uuid,bigint,text) to authenticated;
