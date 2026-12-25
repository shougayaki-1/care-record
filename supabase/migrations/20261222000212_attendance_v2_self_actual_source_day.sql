-- #288 / #281 §9/10: one current employee, one JST day, one explicitly
-- configured source. V1 service approval is not V2 attendance approval.
-- There is no writer, formal result, payroll data, seed or V1 change.

-- A V1 staff ID is only a lookup key after explicit self authorization.
-- The #509 approved assignment/employment and account are the authority.
-- First slice requires one lineage covering both the workday and today.
create function private.attendance_v2_actual_source_person_day(
  p_org uuid,p_v1_staff uuid,p_actor uuid,p_day date,p_at timestamptz
) returns table(employer_id uuid,worker_id uuid,version_pins jsonb)
language sql stable security invoker set search_path='' as $$
  with clock as (
    select (p_at at time zone 'Asia/Tokyo')::date today
    where p_day between date '0001-01-01' and date '9999-12-30'
      and p_day<=(p_at at time zone 'Asia/Tokyo')::date
  ), candidates as materialized (
    select a.employer_id,a.staff_id as worker_id,a.version as assignment_version,
      a.employment_contract_id,c.today
    from clock c
    join private.attendance_v2_identity_revisions a
      on a.kind='assignment' and a.organization_id=p_org and a.legacy_staff_id=p_v1_staff
    where a.state='approved' and a.approved_at<=p_at
      and a.effective_from<=p_day and (a.effective_until is null or a.effective_until>c.today)
      and not exists(select 1 from private.attendance_v2_identity_revisions newer
        where newer.replaces_version=a.version and newer.approved_at<=p_at)
    limit 2
  ), bundles as materialized (
    select a.employer_id,a.worker_id,pg_catalog.jsonb_build_object(
      'employer',er.version,'staff',sr.version,'employment',ec.version,'assignment',a.assignment_version,
      'account',(person.proof->>'accountVersion')::bigint,'authority',(person.proof->>'actorAuthorityVersion')::bigint,
      'authorizationDate',person.proof->>'authorizationDate','incident',(person.proof->>'incidentVersion')::bigint,
      'dayIncident',day_incident.version) as version_pins
    from candidates a
    cross join lateral (select private.resolve_attendance_v2_identity_person_at(
      a.employer_id,a.worker_id,p_actor,p_at) as proof) person
    cross join lateral private.attendance_v2_identity_incident_state(
      a.employer_id,a.worker_id,p_day,p_day+1,p_at) day_incident
    cross join lateral private.attendance_v2_identity_live_revisions(a.employer_id,a.worker_id,p_at) er
    cross join lateral private.attendance_v2_identity_live_revisions(a.employer_id,a.worker_id,p_at) sr
    cross join lateral private.attendance_v2_identity_live_revisions(a.employer_id,a.worker_id,p_at) ec
    where person.proof is not null and not day_incident.blocked and (
      select pg_catalog.count(*) from candidates)=1
      and (er.kind,er.entity_id)=('employer',a.employer_id)
      and (sr.kind,sr.entity_id)=('staff',a.worker_id)
      and (ec.kind,ec.entity_id)=('employment',a.employment_contract_id)
      and er.effective_from<=p_day and (er.effective_until is null or er.effective_until>a.today)
      and sr.effective_from<=p_day and (sr.effective_until is null or sr.effective_until>a.today)
      and ec.effective_from<=p_day and (ec.effective_until is null or ec.effective_until>a.today)
  )
  select b.employer_id,b.worker_id,b.version_pins from bundles b
    where (select pg_catalog.count(*) from bundles)=1;
$$;

-- Narrow reconstruction from actual V1 workflow, not shift, helper name,
-- submitted form, service totals or a timestamp used as a made-up revision.
-- Only an independently authored native status transition captured by the
-- append-only V1 history may follow the full source. A bulk Web audit entry
-- is written later without a version pin; it cannot substitute for this.
create function private.attendance_v2_read_v1_service_source_day(p_org uuid,p_v1_staff uuid,p_day date,p_at timestamptz)
returns jsonb language sql stable security invoker set search_path='' set timezone='UTC' as $$
  with bounds as (
    select p_day::timestamp at time zone 'Asia/Tokyo' first_at,
      (p_day+1)::timestamp at time zone 'Asia/Tokyo' excluded_at
    where p_day between date '0001-01-01' and date '9999-12-30'
  ), rows as materialized (
    select r.id,r.client_id,r.start_at,r.end_at,r.service_date,r.status,r.approved_by,r.approved_at,
      r.current_version,r.current_revision_id
    from bounds t
    join public.report_actual_staffs own on own.staff_id=p_v1_staff
    join public.reports r on r.id=own.report_id and r.deleted_at is null
    join public.clients c on c.id=r.client_id and c.organization_id=p_org and c.deleted_at is null
    where private.can_access_report(r.id) and (
      (r.start_at<t.excluded_at and r.end_at>t.first_at)
      or (r.service_date=p_day and (r.start_at is null or r.end_at is null or r.start_at>=r.end_at)))
    group by r.id order by r.id limit 65
  ), matched as materialized (
    select r.*, source.id source_revision_id,approval.id approval_revision_id,
      approval.snapshot matches_approval,source.snapshot matches_source
    from rows r
    left join public.record_versions source on source.id=r.current_revision_id
      and (source.organization_id,source.resource_type,source.resource_id,source.version_number)
        =(p_org,'report',r.id,r.current_version)
      and source.created_at<=p_at
    left join lateral (
      -- Resolve the latest row before validating it. Filtering by actor,
      -- origin, shape or time here would silently fall back to older approval.
      select v.id,v.organization_id,v.version_number,v.created_at,v.actor_id,v.snapshot
      from public.record_versions v where (v.resource_type,v.resource_id)=('report',r.id)
      order by v.version_number desc limit 1
    ) approval on approval.created_at<=p_at and approval.created_at=r.approved_at
      and approval.organization_id=p_org and approval.id<>source.id
      and approval.version_number=source.version_number+1
      and approval.actor_id=r.approved_by and source.actor_id is not null and approval.actor_id<>source.actor_id
      and not (approval.snapshot ?| array['report','report_actual_staffs','report_values'])
      and source.snapshot->'report'->>'status' in ('pending','remanded')
  ), evidence as (
    select r.id,r.source_revision_id,r.approval_revision_id,r.start_at,r.end_at,
      coalesce(r.status='approved' and r.approved_by is not null and r.approved_at<=p_at
        and r.start_at is not null and r.end_at is not null and r.end_at>r.start_at and r.end_at<=p_at
        and pg_catalog.isfinite(r.start_at) and pg_catalog.isfinite(r.end_at)
        and extract(epoch from r.start_at)=pg_catalog.trunc(extract(epoch from r.start_at))
        and extract(epoch from r.end_at)=pg_catalog.trunc(extract(epoch from r.end_at))
        and r.matches_approval @> pg_catalog.jsonb_build_object('id',r.id,'client_id',r.client_id,
          'status','approved','approved_by',r.approved_by,'approved_at',r.approved_at,'start_at',r.start_at,'end_at',r.end_at)
        and r.matches_source->'report' @> pg_catalog.jsonb_build_object('id',r.id,'client_id',r.client_id,
          'start_at',r.start_at,'end_at',r.end_at)
        and (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_array(x->>'id',x->>'staff_id',x->>'report_id',x->>'staff_role_id') order by x->>'id')
          from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(r.matches_source->'report_actual_staffs')='array'
            then r.matches_source->'report_actual_staffs' else '[]'::jsonb end) x
        )=(
          select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(s.id,s.staff_id,s.report_id,s.staff_role_id) order by s.id)
            from public.report_actual_staffs s where s.report_id=r.id
        ),false) materialized_visit
    from matched r
  )
  select case when pg_catalog.count(*)>64 then null else pg_catalog.jsonb_build_object(
    'visits',coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reportId',e.id,
      'sourceRevisionId',e.source_revision_id,'approvalBearingRevisionId',e.approval_revision_id,
      'startSecond',extract(epoch from e.start_at)::bigint,'endSecond',extract(epoch from e.end_at)::bigint)
      order by e.id) filter(where e.materialized_visit),'[]'::jsonb),
    'holdsVisitEvidence',coalesce(pg_catalog.bool_or(not e.materialized_visit),false),
    -- Browser access to these rows is neither needed nor inferred. They have
    -- no immutable operational source+approval history; always leave the
    -- wider attendance coverage unattested, even if a complete visit is seen.
    'unversionedInternalCanNotBeVerified',true)
  end from evidence e;
$$;

create function private.attendance_v2_actual_source_self_pin(p_org uuid,p_mode bigint,p_grant bigint,p_at timestamptz)
returns uuid language sql volatile security invoker set search_path='' as $$
  select g.staff_id from private.attendance_v2_self_read_grants g
  join private.attendance_v2_office_controls c on c.organization_id=g.organization_id
  join public.organizations o on o.id=g.organization_id and o.deleted_at is null
  join public.organization_members m on (m.id,m.organization_id,m.user_id)=(g.membership_id,g.organization_id,g.actor_id)
  join public.staffs s on (s.id,s.organization_id,s.user_id)=(g.staff_id,g.organization_id,g.actor_id)
    and s.deleted_at is null and s.archived_at is null
  join auth.users u on u.id=g.actor_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at)
  where g.organization_id=p_org and g.actor_id=auth.uid() and g.revoked_at is null
    and g.grant_version=p_grant and c.mode='formal' and c.state_version=p_mode
    and private.attendance_v2_privilege_session_at(p_at);
$$;

-- One authenticated, own-only read. The server compares a second fresh
-- occurrence independently before using these bounded diagnostic facts.
-- Both the setup-only and comparison modes are intentionally rejected.
create function public.read_attendance_v2_self_actual_source_day(
  p_organization_id uuid,p_work_date date,p_mode_version bigint,p_grant_version bigint
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  v_at timestamptz:=pg_catalog.clock_timestamp();
  v_today date:=(v_at at time zone 'Asia/Tokyo')::date;
  v_staff uuid;
  v_initial record;
  v_now record;
  v_base jsonb;
  v_office jsonb;
  v_selection jsonb;
  v_evidence jsonb;
  v_reason text;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or p_work_date is null or p_work_date not between date '0001-01-01' and LEAST(v_today,date '9999-12-30')
    then return null; end if;
  v_staff:=private.attendance_v2_actual_source_self_pin(p_organization_id,p_mode_version,p_grant_version,v_at);
  if v_staff is null then return null; end if;
  v_base:=pg_catalog.jsonb_build_object('status','held','organizationId',p_organization_id,'actorId',auth.uid(),
    'staffId',v_staff,'workDate',pg_catalog.to_char(p_work_date,'YYYY-MM-DD'),'modeVersion',p_mode_version,'grantVersion',p_grant_version);
  select * into v_initial from private.attendance_v2_actual_source_person_day(
    p_organization_id,v_staff,auth.uid(),p_work_date,v_at);
  if not found then
    if private.attendance_v2_actual_source_self_pin(
      p_organization_id,p_mode_version,p_grant_version,pg_catalog.clock_timestamp()) is distinct from v_staff then return null; end if;
    return v_base||pg_catalog.jsonb_build_object('reason','identity-unavailable');
  end if;

  -- Same dependency order as the setting resolver and canonical writers.
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=v_initial.employer_id for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_identity_staff w
    where (w.employer_id,w.staff_id)=(v_initial.employer_id,v_initial.worker_id) for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_organization_id
    and c.mode='formal' and c.state_version=p_mode_version for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
  v_at:=pg_catalog.clock_timestamp();
  if (v_at at time zone 'Asia/Tokyo')::date is distinct from v_today
    or private.attendance_v2_actual_source_self_pin(p_organization_id,p_mode_version,p_grant_version,v_at) is distinct from v_staff
  then return null; end if;
  select * into v_now from private.attendance_v2_actual_source_person_day(
    p_organization_id,v_staff,auth.uid(),p_work_date,v_at);
  if not found or (v_now.employer_id,v_now.worker_id,v_now.version_pins)
    is distinct from (v_initial.employer_id,v_initial.worker_id,v_initial.version_pins) then return null; end if;

  v_office:=private.attendance_v2_office_source_scope(p_organization_id,v_now.employer_id,p_work_date,p_work_date+1);
  if v_office is not null then
    v_selection:=private.resolve_attendance_v2_office_source_selection(p_organization_id,v_now.employer_id,
      (v_office->>'officeId')::uuid,p_work_date,p_work_date+1,p_mode_version);
  end if;
  if v_selection->>'status' is distinct from 'configured' then
    v_reason:='source-selection-unavailable';
  elsif v_selection->>'sourceSelection' is distinct from 'care_records' then
    v_reason:='source-not-connected';
  else
    v_evidence:=private.attendance_v2_read_v1_service_source_day(p_organization_id,v_staff,p_work_date,pg_catalog.clock_timestamp());
    v_reason:=case when v_evidence is null then 'source-observation-uncertain' else 'attendance-approvals-unattested' end;
  end if;

  v_at:=pg_catalog.clock_timestamp();
  if (v_at at time zone 'Asia/Tokyo')::date is distinct from v_today
    or private.attendance_v2_actual_source_self_pin(p_organization_id,p_mode_version,p_grant_version,v_at) is distinct from v_staff
    or private.attendance_v2_office_source_scope(
      p_organization_id,v_now.employer_id,p_work_date,p_work_date+1) is distinct from v_office
    or (v_office is not null and private.resolve_attendance_v2_office_source_selection(p_organization_id,v_now.employer_id,
      (v_office->>'officeId')::uuid,p_work_date,p_work_date+1,p_mode_version) is distinct from v_selection)
  then return null; end if;

  -- Never publish employed-person identifiers, client details, counterpart
  -- staff, errors, a guessed zero or any confirmed/proposed hours.
  return v_base||pg_catalog.jsonb_build_object('reason',v_reason,'identityVersions',v_now.version_pins,
    'officeBindingVersion',v_office->'bindingVersion','selection',
    case when v_selection->>'status'='configured' then v_selection end,'v1CareEvidence',v_evidence);
end;
$$;

revoke all on function private.attendance_v2_actual_source_person_day(uuid,uuid,uuid,date,timestamptz),
  private.attendance_v2_read_v1_service_source_day(uuid,uuid,date,timestamptz),
  private.attendance_v2_actual_source_self_pin(uuid,bigint,bigint,timestamptz),
  public.read_attendance_v2_self_actual_source_day(uuid,date,bigint,bigint)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_self_actual_source_day(uuid,date,bigint,bigint) to authenticated;
