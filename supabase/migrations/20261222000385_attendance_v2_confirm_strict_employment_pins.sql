-- Make the exact employment version pin explicit in both complete-source readers.
-- Keep SELECT INTO STRICT, including zero/multiple matches, and existing privileges unchanged.
create or replace function private.attendance_v2_approved_actual_day_scope(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,
 p_day date,p_mode_version bigint,p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_identity_revisions%rowtype; e private.attendance_v2_identity_revisions%rowtype;
 subject_actor uuid; person record; subject_person uuid; office jsonb; selection jsonb;
begin
 if p_day is null or p_day not between date '1000-01-01' and date '9999-11-30'
  or p_day>=(p_at at time zone 'Asia/Tokyo')::date or p_assignment is null or p_employment is null or p_mode_version is null
  or p_org is null or p_employer is null or p_office is null or p_worker is null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null;end if;
 -- This is an employer-wide, single-office slice, never an office-only
 -- subtotal masquerading as the employer's whole day. #509 canonical
 -- person is unique per employer. Any concurrent other assignment or
 -- contract in ANY organization of this employer makes coverage unknown.
 select x.person_id into subject_person from private.attendance_v2_identity_staff x
  where (x.employer_id,x.staff_id)=(p_employer,p_worker);
 if not found then return null;end if;
 select x.* into strict a from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) x
  where (x.kind,x.version,x.organization_id,x.staff_id)=('assignment',p_assignment,p_org,p_worker)
   and x.effective_from<=p_day and (x.effective_until is null or x.effective_until>=(p_day+1));
 select x.* into strict e from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) x
  where (x.kind,x.version,x.entity_id,x.staff_id)=('employment',p_employment,a.employment_contract_id,p_worker)
   and x.effective_from<=p_day and (x.effective_until is null or x.effective_until>=(p_day+1));
 if e.version is distinct from p_employment then return null; end if;
 if exists(select 1 from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) x
   where x.kind in ('assignment','employment') and x.version not in (p_assignment,p_employment)
    and x.effective_from<p_day+1 and (x.effective_until is null or x.effective_until>p_day)) then return null;end if;
 select s.user_id into subject_actor from public.staffs s where (s.organization_id,s.id)=(p_org,a.legacy_staff_id)
  and s.deleted_at is null and s.archived_at is null;
 if subject_actor is null or not private.attendance_v2_ordinary_active_member(p_org,subject_actor,p_at) then return null;end if;
 select * into person from private.attendance_v2_actual_source_person_day(p_org,a.legacy_staff_id,subject_actor,p_day,p_at);
 if not found or (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint,(person.version_pins->>'employment')::bigint)
   is distinct from (p_employer,p_worker,p_assignment,p_employment) then return null;end if;
 -- Existing #211 resolver requires one current employer-office setting
 -- binding over this day. Do not enumerate or disclose other workplaces.
 office:=private.attendance_v2_office_source_scope(p_org,p_employer,p_day,p_day+1);
 if office->>'officeId' is distinct from p_office::text then return null;end if;
 selection:=private.resolve_attendance_v2_office_source_selection(p_org,p_employer,p_office,p_day,p_day+1,p_mode_version);
 if selection->>'status' is distinct from 'configured' then return null;end if;
 return pg_catalog.jsonb_build_object('person',subject_person,'actor',subject_actor,'legacyStaff',a.legacy_staff_id,
  'personPins',person.version_pins-'authorizationDate','office',office,'selection',selection);
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;

create or replace function private.resolve_attendance_v2_confirmed_schedule_range(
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
  if e.version is distinct from p_employment then return null; end if;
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
