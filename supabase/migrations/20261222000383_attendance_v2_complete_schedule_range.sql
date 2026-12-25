-- #294 complete source reader for an independently authorized calculation
-- consumer. The native source projection is unchanged for all V1-view-bound
-- callers. Private complete-range resolution cannot leak V1 shift details,
-- infer absence, or create a placeholder scheduleRevision.
create function private.attendance_v2_schedule_source_canonical(p_org uuid,p_staff uuid,p_day date,p_check_v1_scope boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  with bounds as (select p_day::timestamp at time zone 'Asia/Tokyo' lo,(p_day+1)::timestamp at time zone 'Asia/Tokyo' hi),
  source as materialized (
    select s.id,s.status,s.start_at,s.end_at,s.xmin::text shift_generation,x.xmin::text link_generation,
      (not p_check_v1_scope or private.can_access_shift(s.id)) and x.staff_id is not null visible
    from private.attendance_v2_schedule_day_shift_ids(p_org,p_staff,p_day) q join public.shifts s on s.id=q.id
    left join public.shift_staffs x on (x.shift_id,x.staff_id)=(s.id,p_staff)
  ), own_intervals as materialized (
    select s.*,g.id segment_id,g.start_at begins,g.end_at stops,g.segment_generation,g.assignment_generation
    from source s left join lateral (
      select x.id,x.start_at,x.end_at,x.xmin::text segment_generation,a.xmin::text assignment_generation from public.shift_segments x
      join public.shift_segment_staffs a on a.segment_id=x.id and a.staff_id=p_staff
      where x.shift_id=s.id order by x.start_at,x.id limit 41
    ) g on true
  ), checked as materialized (
    select e.*,count(*) over(partition by e.id) n,
      lag(e.stops) over(partition by e.id order by e.begins,e.stops,e.segment_id) prior
    from own_intervals e
  ), active as (
    select a.*,lag(stops) over(order by begins,stops,id,segment_id) prior_active
    from checked a where a.status='published'
  )
  select case when (select count(*) from source) between 1 and 64
    and (select count(*) from checked) between 1 and 96
    and not exists(select 1 from checked u cross join bounds b
      where not u.visible or u.segment_id is null or u.n>40 or not isfinite(u.start_at) or not isfinite(u.end_at)
        or not isfinite(u.begins) or not isfinite(u.stops) or u.begins<u.start_at or u.stops>u.end_at or u.begins>=u.stops
        or u.begins<b.lo or u.stops>b.hi or u.prior>u.begins
        or (extract(epoch from u.begins)%1)<>0 or (extract(epoch from u.stops)%1)<>0)
    and not exists(select 1 from active a where a.prior_active>a.begins)
    and not exists(select 1 from public.shifts parent join public.shift_segments g on g.shift_id=parent.id
      join public.shift_segment_staffs a on (a.segment_id,a.staff_id)=(g.id,p_staff)
      where parent.organization_id=p_org and parent.deleted_at is null
        and private.attendance_v2_schedule_segment_conflict(parent.start_at,parent.end_at,g.start_at,g.end_at,p_day))
  then jsonb_build_object(
    'kind',case when exists(select 1 from active) then 'scheduled' else 'cancelled' end,
    'sources',(select jsonb_agg(
      jsonb_build_object('shift',x.id,'segment',segment_id,'published',x.status='published',
        'originRows',jsonb_build_array(x.shift_generation,x.link_generation,x.segment_generation,x.assignment_generation),
        'startSecond',extract(epoch from (x.begins-b.lo))::integer,'endSecond',extract(epoch from (x.stops-b.lo))::integer)
      order by x.begins,x.stops,x.id,x.segment_id) from checked x cross join bounds b))
  end
$$;

create or replace function private.attendance_v2_schedule_source(p_org uuid,p_staff uuid,p_day date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.attendance_v2_schedule_source_canonical(p_org,p_staff,p_day,true)
$$;

create function private.attendance_v2_complete_schedule_snapshot(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_person uuid,p_assignment bigint,p_employment bigint,
  p_legacy uuid,p_from date,p_until date,p_mode bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare day date; h record; source jsonb; plan jsonb; days jsonb:='[]'::jsonb; pins jsonb:='[]'::jsonb;
begin
  for day in select p_from+i from generate_series(0,p_until-p_from-1) i loop
    select p.*,v.version,v.reviewer_actor_id,v.reviewer_person_id,v.confirmed_at into h from private.attendance_v2_schedule_proposals p
      join private.attendance_v2_schedule_versions v using(proposal_id)
      where (p.employer_id,p.worker_id,p.work_date)=(p_employer,p_worker,day)
      order by v.version desc limit 1;
    if not found or (h.organization_id,h.office_id,h.worker_person_id,h.mode_version)
      is distinct from (p_org,p_office,p_person,p_mode)
      or h.reviewer_actor_id=h.proposer_actor_id or h.reviewer_person_id in (h.proposer_person_id,p_person)
      or h.proposer_person_id=p_person or h.confirmed_at<h.proposed_at or h.confirmed_at>=h.expires_at
      or private.attendance_v2_schedule_digest(h.source_snapshot) is distinct from h.source_pin
      or exists(select 1 from private.attendance_v2_schedule_proposals p join private.attendance_v2_schedule_versions v using(proposal_id)
        where (p.employer_id,p.worker_id,p.work_date)=(p_employer,p_worker,day)
          and (p.organization_id,p.office_id,p.worker_person_id) is distinct from (p_org,p_office,p_person))
      or not exists(select 1 from private.attendance_v2_privilege_bindings b where b.version=h.binding_version
        and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version)
          =(p_org,p_employer,p_office,p_worker,p_assignment,p_employment)
        and private.attendance_v2_privilege_binding_is_current(b.version,clock_timestamp()))
      or not private.attendance_v2_privilege_binding_is_current(h.office_binding_version,clock_timestamp())
      then return null; end if;
    if h.source_snapshot->>'kind'='no-schedule' then
      -- A native independently confirmed assertion is required even if the
      -- V1 list happens to be empty. It must still match today's source.
      if private.attendance_v2_schedule_has_any_assignment(p_org,p_legacy,day)
        or h.source_snapshot->>'reason' is null or h.source_snapshot->>'checkedDate' is distinct from day::text
        or h.source_snapshot->'worker' is distinct from to_jsonb(p_worker)
        or h.source_snapshot->'bindingVersion' is distinct from to_jsonb(h.binding_version)
        or h.source_snapshot->'officeBindingVersion' is distinct from to_jsonb(h.office_binding_version)
        or h.source_snapshot->'modeVersion' is distinct from to_jsonb(p_mode)
        or h.source_snapshot->'sources' is distinct from '[]'::jsonb then return null; end if;
    else
      source:=private.attendance_v2_schedule_source_canonical(p_org,p_legacy,day,false);
      if source is null or source is distinct from h.source_snapshot then return null; end if;
    end if;
    plan:=private.attendance_v2_schedule_projection(h.source_snapshot);
    pins:=pins||jsonb_build_array(jsonb_build_object('day',day,'version',h.version));
    days:=days||jsonb_build_array(jsonb_build_object('day',day,'version',h.version,'kind',plan->'kind','intervals',plan->'intervals'));
  end loop;
  return jsonb_build_object('versionPins',pins,'days',days);
end $$;

-- Caller independently proves calculation purpose, scope, rule, actuals and
-- adoption state. This reader adds native identity/mode/session and source
-- freshness; all N days of the actual requested range must have a current
-- independent version. No schedule grant or browser result is minted here.
create function private.resolve_attendance_v2_confirmed_schedule_range(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,p_from date,p_until date,
  p_mode_version bigint,p_expected_versions jsonb default null
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=clock_timestamp(); today date:=(t at time zone 'Asia/Tokyo')::date;
  a private.attendance_v2_identity_revisions%rowtype; e private.attendance_v2_identity_revisions%rowtype;
  person uuid; subject_actor uuid; first_result jsonb; latest jsonb; office_count bigint;
begin
  if p_org is null or p_employer is null or p_office is null or p_worker is null or p_assignment is null or p_employment is null
    or p_mode_version is null or p_from is null or p_until is null or not isfinite(p_from) or not isfinite(p_until)
    or p_from not between date '1000-01-01' and date '9999-12-30' or p_until not between date '1000-01-02' and date '9999-12-31'
    or current_setting('transaction_isolation')<>'read committed' or not private.attendance_v2_manual_initial_session_at(t)
    then return null; end if;
  if p_until-p_from not between 1 and 366 then return null; end if;
  perform 1 from private.attendance_v2_identity_employers x where x.employer_id=p_employer for share;
  if not found then return null; end if;
  select x.person_id into person from private.attendance_v2_identity_staff x where (x.employer_id,x.staff_id)=(p_employer,p_worker) for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls c where (c.organization_id,c.state_version,c.mode)=(p_org,p_mode_version,'formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
  perform 1 from public.profiles q where q.id=auth.uid() and q.last_organization_id=p_org and q.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return null; end if;
  t:=clock_timestamp();
  select r.* into strict a from private.attendance_v2_identity_live_revisions(p_employer,p_worker,t) r where
    (r.kind,r.version,r.organization_id,r.staff_id)=('assignment',p_assignment,p_org,p_worker)
    and r.effective_from<=p_from and (r.effective_until is null or r.effective_until>=p_until);
  select r.* into strict e from private.attendance_v2_identity_live_revisions(p_employer,p_worker,t) r where
    (r.kind,r.version,r.entity_id,r.staff_id)=('employment',p_employment,a.employment_contract_id,p_worker)
    and r.effective_from<=p_from and (r.effective_until is null or r.effective_until>=p_until);
  if exists(select 1 from private.attendance_v2_identity_live_revisions(p_employer,p_worker,t) r
    where r.kind in ('assignment','employment') and r.version not in (p_assignment,p_employment)
      and r.effective_from<p_until and (r.effective_until is null or r.effective_until>p_from))
    or exists(select 1 from private.attendance_v2_identity_incident_state(p_employer,p_worker,p_from,p_until,t) i where i.blocked) then return null; end if;
  select count(*) into office_count from private.attendance_v2_privilege_bindings b where b.organization_id=p_org
    and b.binding_kind='office-settings' and private.attendance_v2_privilege_binding_is_current(b.version,t);
  if office_count<>1 or not exists(select 1 from private.attendance_v2_privilege_bindings b where
    (b.organization_id,b.employer_id,b.office_id,b.binding_kind)=(p_org,p_employer,p_office,'office-settings')
      and b.valid_from<=p_from and b.valid_until>=p_until and private.attendance_v2_privilege_binding_is_current(b.version,t)) then return null; end if;
  -- This is an independent read-only candidate source, not adoption.
  -- SHARE on identity staff remains compatible with V1 FK KEY SHARE
  -- (including report_actual_staffs inserts). Do not hold exclusive V1
  -- shifts/staff locks over a whole-period calculation. Read exact source
  -- generations twice; a later adoption must recheck these version pins in
  -- its own short protected transaction.
  select q.user_id into subject_actor from public.staffs q where (q.organization_id,q.id)=(p_org,a.legacy_staff_id)
    and q.deleted_at is null and q.archived_at is null for share;
  if not found or subject_actor is null then return null; end if;
  perform 1 from auth.users u where u.id in(auth.uid(),subject_actor) order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id in(auth.uid(),subject_actor) order by m.user_id for share;
  t:=clock_timestamp();
  if (t at time zone 'Asia/Tokyo')::date is distinct from today or not private.attendance_v2_manual_initial_session_at(t)
    or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),t) or not private.attendance_v2_ordinary_active_member(p_org,subject_actor,t)
    or private.resolve_attendance_v2_identity_person_at(p_employer,p_worker,subject_actor,t)->>'personId' is distinct from person::text
    then return null; end if;
  first_result:=private.attendance_v2_complete_schedule_snapshot(p_org,p_employer,p_office,p_worker,person,p_assignment,p_employment,
    a.legacy_staff_id,p_from,p_until,p_mode_version);
  if first_result is null or (p_expected_versions is not null and first_result->'versionPins' is distinct from p_expected_versions) then return null; end if;
  latest:=private.attendance_v2_complete_schedule_snapshot(p_org,p_employer,p_office,p_worker,person,p_assignment,p_employment,
    a.legacy_staff_id,p_from,p_until,p_mode_version);
  t:=clock_timestamp();
  if first_result is distinct from latest or (t at time zone 'Asia/Tokyo')::date is distinct from today
    or not private.attendance_v2_manual_initial_session_at(t)
    or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),t) or not private.attendance_v2_ordinary_active_member(p_org,subject_actor,t)
    or private.resolve_attendance_v2_identity_person_at(p_employer,p_worker,subject_actor,t)->>'personId' is distinct from person::text
    then return null; end if;
  return latest||jsonb_build_object('status','complete','scheduleRevision',private.attendance_v2_schedule_digest(jsonb_build_object(
    'organization',p_org,'employer',p_employer,'office',p_office,'worker',p_worker,'person',person,'assignmentVersion',p_assignment,
    'employmentVersion',p_employment,'from',p_from,'until',p_until,'mode',p_mode_version,'versions',latest->'versionPins')));
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.attendance_v2_schedule_source_canonical(uuid,uuid,date,boolean),
  private.attendance_v2_complete_schedule_snapshot(uuid,uuid,uuid,uuid,uuid,bigint,bigint,uuid,date,date,bigint),
  private.resolve_attendance_v2_confirmed_schedule_range(uuid,uuid,uuid,uuid,bigint,bigint,date,date,bigint,jsonb)
  from public,anon,authenticated,service_role,mcp_import;
