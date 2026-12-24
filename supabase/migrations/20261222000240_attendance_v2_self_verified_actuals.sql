-- #288/#289/#306: read-only self attendance from the pinned native producers.
-- A V1 service approval is visit evidence, not attendance coverage. Existing
-- approved manual work and separately attested non-work are the formal inputs.
create function private.attendance_v2_self_verified_day(
  p_org uuid,p_v1_staff uuid,p_employer uuid,p_worker uuid,p_office uuid,p_day date,p_at timestamptz,
  p_mode bigint,p_include_visits boolean
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  person record; office jsonb; selection jsonb; v_office_id uuid; selected text;
  approved jsonb; nonwork jsonb; candidate jsonb; native_visits jsonb; visits jsonb;
  entry jsonb:=jsonb_build_object('state','unknown','reason','identity-unconfirmed');
  s private.attendance_v2_manual_initial_submissions%rowtype;
  d private.attendance_v2_manual_initial_reviews%rowtype;
  conflict boolean; own_submission boolean; old_approval boolean;
  first_sec bigint; stop_sec bigint;
begin
  if p_day>(p_at at time zone 'Asia/Tokyo')::date then
    return jsonb_build_object('entry',jsonb_build_object('state','future'),'pins',null);
  end if;
  select * into person from private.attendance_v2_actual_source_person_day(p_org,p_v1_staff,auth.uid(),p_day,p_at);
  if not found or (person.employer_id,person.worker_id) is distinct from (p_employer,p_worker) then
    return jsonb_build_object('entry',entry,'pins',null);
  end if;

  office:=private.attendance_v2_office_source_scope(p_org,p_employer,p_day,p_day+1);
  v_office_id:=(office->>'officeId')::uuid;
  if v_office_id=p_office then
    selection:=private.resolve_attendance_v2_office_source_selection(p_org,p_employer,v_office_id,p_day,p_day+1,p_mode);
  end if;
  selected:=selection->>'sourceSelection';
  if selection->>'status' is distinct from 'configured' then
    entry:=jsonb_build_object('state','unknown','reason','source-unconfirmed');
  elsif selected='care_records' then
    -- Month-only navigation never scans V1 records. The selected day is
    -- scoped by the actual-staff join and native latest approval chain.
    entry:=jsonb_build_object('state','unknown','reason','visit-only');
    if p_include_visits then
      native_visits:=private.attendance_v2_read_v1_service_source_day(p_org,p_v1_staff,p_day,p_at);
      if native_visits is not null then
        first_sec:=extract(epoch from (p_day::timestamp at time zone 'Asia/Tokyo'))::bigint;
        stop_sec:=first_sec+86400;
        select jsonb_agg(jsonb_build_array((v->>'startSecond')::bigint-first_sec,(v->>'endSecond')::bigint-first_sec)
           order by (v->>'startSecond')::bigint,(v->>'endSecond')::bigint)
          into visits from jsonb_array_elements(native_visits->'visits') v
          where (v->>'startSecond')::bigint>=first_sec and (v->>'endSecond')::bigint<=stop_sec;
        if visits is not null then
          entry:=entry||jsonb_build_object('verifiedVisits',visits);
        end if;
      end if;
    end if;
  elsif selected='manual' then
    approved:=private.read_attendance_v2_approved_manual_day(p_org,p_employer,v_office_id,p_worker,p_day,p_mode);
    nonwork:=private.read_attendance_v2_confirmed_nonwork_day(p_org,p_employer,v_office_id,p_worker,p_day,p_mode);
    select x.* into s from private.attendance_v2_manual_initial_submissions x
      where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version,x.legacy_staff_id)
        =(p_org,p_employer,v_office_id,p_worker,p_day,p_mode,p_v1_staff);
    own_submission:=s.revision is not null and s.actor_id=auth.uid()
      and (s.selection_revision,s.selection_head_version,s.office_binding_version)
        is not distinct from ((selection->>'selectionRevision')::bigint,(selection->>'headVersion')::bigint,(office->>'bindingVersion')::bigint)
      and (s.person_pins-'authorizationDate') is not distinct from (person.version_pins-'authorizationDate');
    if own_submission then
      candidate:=private.read_attendance_v2_manual_pending_candidate(p_org,p_employer,p_worker,p_day,s.revision);
      select x.* into d from private.attendance_v2_manual_initial_reviews x
        where x.source_revision=s.revision and x.decided_at<=p_at;
    end if;

    -- The existence of conflicting signed evidence invalidates both branches
    -- even when the native zero reader already returned null.
    conflict:=s.revision is not null and exists(
      select 1 from private.attendance_v2_nonwork_cases n join private.attendance_v2_nonwork_confirmations f using(case_id)
      where (n.organization_id,n.employer_id,n.office_id,n.worker_id,n.work_date,n.mode_version)
         =(p_org,p_employer,v_office_id,p_worker,p_day,p_mode)
        and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=n.case_id));
    if conflict then
      entry:=jsonb_build_object('state','unknown','reason','evidence-conflict');
    elsif approved->>'status'='approved'
      and (approved->>'assignmentVersion',approved->>'employmentVersion',approved->>'selectionRevision',approved->>'selectionHeadVersion')
        is not distinct from (person.version_pins->>'assignment',person.version_pins->>'employment',
                             selection->>'selectionRevision',selection->>'headVersion')
    then entry:=jsonb_build_object('state','verified-work','seconds',approved->'workedSeconds');
    elsif nonwork->>'state'='confirmed-nonwork'
      and (nonwork->>'assignmentVersion',nonwork->>'employmentVersion',nonwork->>'settingRevision',nonwork->>'settingHeadVersion')
        is not distinct from (person.version_pins->>'assignment',person.version_pins->>'employment',
                             selection->>'selectionRevision',selection->>'headVersion')
    then entry:=jsonb_build_object('state','confirmed-nonwork','seconds',0);
    elsif candidate is not null and not private.attendance_v2_manual_review_competing(p_org,p_v1_staff,p_worker,p_day)
      and d.version is null
    then entry:=jsonb_build_object('state','pending','seconds',s.provisional_worked_seconds);
    elsif candidate is not null and d.state='remanded'
      and not private.attendance_v2_manual_review_competing(p_org,p_v1_staff,p_worker,p_day)
      and d.policy_version=private.attendance_v2_ordinary_approval_policy(p_org,p_employer,v_office_id,p_day,p_mode,d.decided_at)
    then entry:=jsonb_build_object('state','remanded');
    else entry:=jsonb_build_object('state','unknown','reason',
      case when s.revision is null then 'no-confirmed-evidence' else 'recheck-required' end);
    end if;

    -- A former approved version is a read-only receipt, never a fallback.
    -- Limit it to the same person, source, setting and historic approval scope.
    old_approval:=not conflict and own_submission and d.state='approved'
      and d.policy_version=private.attendance_v2_ordinary_approval_policy(p_org,p_employer,v_office_id,p_day,p_mode,d.decided_at)
      and private.attendance_v2_manual_initial_interval_seconds(p_day,s.intervals)=s.provisional_worked_seconds
      and (private.attendance_v2_manual_review_competing(p_org,p_v1_staff,p_worker,p_day)
          or (approved->>'status'='approved' and approved->>'sourceRevision'<>s.revision::text));
    if old_approval then
      entry:=entry||jsonb_build_object('previousApprovedSeconds',s.provisional_worked_seconds);
    end if;
  else
    entry:=jsonb_build_object('state','unknown','reason','source-not-connected');
  end if;
  return jsonb_build_object('entry',entry,'pins',jsonb_build_array(
    person.version_pins,office,selection,approved,nonwork,s.revision,d.version,native_visits));
end $$;

create function private.attendance_v2_self_verified_projection(
  p_org uuid,p_v1_staff uuid,p_employer uuid,p_worker uuid,p_office uuid,p_month date,p_end date,
  p_date date,p_at timestamptz,p_mode bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  day date:=p_month; datum jsonb; entry jsonb;
  entries jsonb:='[]'::jsonb; receipt jsonb:='[]'::jsonb;
begin
  while day<p_end loop
    datum:=private.attendance_v2_self_verified_day(p_org,p_v1_staff,p_employer,p_worker,p_office,day,p_at,p_mode,day=p_date);
    entry:=datum->'entry';
    entries:=entries||jsonb_build_array(entry||jsonb_build_object('date',to_char(day,'YYYY-MM-DD')));
    receipt:=receipt||jsonb_build_array(datum->'pins');
    day:=day+1;
  end loop;
  return jsonb_build_object('view',jsonb_build_object('status','available',
    'month',to_char(p_month,'YYYY-MM'),'asOf',to_char((p_at at time zone 'Asia/Tokyo')::date,'YYYY-MM-DD'),
    'selectedDate',p_date,'days',entries),'receipt',receipt);
end $$;

-- #201's canonical "attendance-view-own" is independent from submit, other
-- detail, V1 role and #497's legacy read-only admission grant. Only the real
-- separately confirmed #215 issuance is accepted. No historical fallback.
create function private.attendance_v2_self_verified_authority(p_org uuid,p_month date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  t timestamptz:=clock_timestamp(); today date:=(t at time zone 'Asia/Tokyo')::date;
  a uuid:=auth.uid(); selected record; subject record; issuer private.attendance_v2_privilege_events%rowtype;
  v1_staff uuid; proof jsonb;
begin
  if auth.role() is distinct from 'authenticated' or a is null or auth.jwt()->>'client_id' is not null
    or current_setting('transaction_isolation')<>'read committed'
    or (p_month is not null and (p_month not between date '1000-01-01' and date '9999-11-01' or extract(day from p_month)<>1))
    or not private.attendance_v2_privilege_session_at(t) then return null; end if;
  with possible as materialized (
    select g.version,g.record_id,g.employer_id,g.holder_staff_id,g.basis_version,g.binding_version,g.mode_version,
      b.office_id,b.assignment_version,b.employment_version,g.scope_from,g.scope_until,
      coalesce(p_month,least(date_trunc('month',today::timestamp)::date,
        (date_trunc('month',g.scope_until::timestamp)-interval '1 month')::date)) month_start
    from private.attendance_v2_privilege_events g
    join private.attendance_v2_privilege_bindings b on (b.version,b.organization_id,b.employer_id,b.staff_id)
      =(g.binding_version,g.organization_id,g.employer_id,g.holder_staff_id)
      and b.binding_kind='worker'
    join private.attendance_v2_ordinary_approval_cases c on (c.case_id,c.organization_id,c.employer_id,c.office_id,
      c.mode_version,c.issuer_version,c.binding_version,c.worker_id,c.worker_person_id,c.target_actor_id,c.target_staff_id,
      c.operation,c.scope_from,c.scope_until,c.valid_from,c.valid_until)
      =(g.decision_id,g.organization_id,g.employer_id,b.office_id,g.mode_version,g.basis_version,g.binding_version,
        g.holder_staff_id,g.holder_person_id,g.holder_actor_id,g.holder_staff_id,
        g.operation,g.scope_from,g.scope_until,g.valid_from,g.valid_until)
      and c.action='issue'
    join private.attendance_v2_ordinary_approval_confirmations f on f.case_id=c.case_id and f.actor_id=c.reviewer_actor_id
      and f.confirmed_at>=c.recorded_at and f.confirmed_at<c.expires_at
    join private.attendance_v2_office_controls m on (m.organization_id,m.state_version,m.mode)
      =(g.organization_id,g.mode_version,'formal')
    where g.organization_id=p_org and g.holder_actor_id=a and g.subject_person_id=g.holder_person_id
      and g.kind='grant' and g.operation='attendance-view-own' and g.relation='own' and g.active
      and (private.attendance_v2_privilege_current_event(g.version,t)).version=g.version
  ), bounded as materialized (
    select p.*,(p.month_start+interval '1 month')::date month_until from possible p
    where p.month_start between date '1000-01-01' and date '9999-11-01'
      and p.scope_from<=p.month_start and p.scope_until>=(p.month_start+interval '1 month')::date
  )
  select b.*,(select count(*) from bounded same where same.month_start=b.month_start) ties into selected
    from bounded b order by b.month_start desc,b.version desc limit 1;
  if not found or selected.ties<>1 then return null; end if;

  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=selected.employer_id for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_identity_staff s
    where (s.employer_id,s.staff_id)=(selected.employer_id,selected.holder_staff_id) for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls c
    where (c.organization_id,c.state_version,c.mode)=(p_org,selected.mode_version,'formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
  perform 1 from public.profiles p where p.id=a and p.last_organization_id=p_org and p.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from auth.users u where u.id=a for share;
  if not found then return null; end if;
  select r.legacy_staff_id into v1_staff from private.attendance_v2_identity_revisions r
    where r.version=selected.assignment_version and (r.organization_id,r.employer_id,r.staff_id,r.kind)
      =(p_org,selected.employer_id,selected.holder_staff_id,'assignment');
  if v1_staff is null then return null; end if;
  perform 1 from public.staffs s
    join public.organizations o on o.id=s.organization_id and o.deleted_at is null
    join public.organization_members m on (m.organization_id,m.user_id)=(s.organization_id,s.user_id)
    where (s.id,s.organization_id,s.user_id)=(v1_staff,p_org,a)
      and s.deleted_at is null and s.archived_at is null for share of s,o,m;
  if not found then return null; end if;

  t:=clock_timestamp();
  if (t at time zone 'Asia/Tokyo')::date is distinct from today
    or not private.attendance_v2_manual_initial_session_at(t) then return null; end if;
  proof:=private.attendance_v2_privilege_read_candidate(p_org,selected.employer_id,selected.version,selected.binding_version,
    'attendance-view-own','own',selected.month_start,selected.month_until,selected.mode_version,today);
  if proof is null or (proof->>'designationVersion')::bigint is distinct from selected.basis_version then return null; end if;
  t:=clock_timestamp();
  issuer:=private.attendance_v2_privilege_current_event(selected.basis_version,t);
  if (private.attendance_v2_office_grant_issuer(p_org,selected.office_id,issuer.holder_actor_id,t)).version
    is distinct from selected.basis_version then return null; end if;
  select * into subject from private.attendance_v2_actual_source_person_day(p_org,v1_staff,a,today,t);
  if not found or (subject.employer_id,subject.worker_id,(subject.version_pins->>'assignment')::bigint,
      (subject.version_pins->>'employment')::bigint) is distinct from
    (selected.employer_id,selected.holder_staff_id,selected.assignment_version,selected.employment_version)
    or (t at time zone 'Asia/Tokyo')::date is distinct from today
    or not private.attendance_v2_manual_initial_session_at(t)
    or (private.attendance_v2_privilege_current_event(selected.version,t)).version is distinct from selected.version
  then return null; end if;
  return jsonb_build_object('month',selected.month_start,'until',selected.month_until,'modeVersion',selected.mode_version,
    'grantVersion',selected.version,'employer',selected.employer_id,'worker',selected.holder_staff_id,
    'office',selected.office_id,'legacyStaff',v1_staff,'authorization',proof,'person',subject.version_pins);
end $$;

create function public.read_attendance_v2_self_verified_actuals_admission(
  p_organization_id uuid,p_period_start date default null
) returns jsonb language sql volatile security definer set search_path='' as $$
  select jsonb_build_object('month',to_char((p->>'month')::date,'YYYY-MM'),
      'modeVersion',p->'modeVersion','grantVersion',p->'grantVersion')
    from (select private.attendance_v2_self_verified_authority(p_organization_id,p_period_start) p) x
    where p is not null;
$$;

create function public.read_attendance_v2_self_verified_actuals(
  p_organization_id uuid,p_period_start date,p_mode_version bigint,p_grant_version bigint,p_work_date date default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  t timestamptz; today date; until_day date; v1_staff uuid; employer uuid; worker uuid; office uuid;
  authority jsonb; first_read jsonb; recheck jsonb;
begin
  if p_period_start is null or p_period_start not between date '1000-01-01' and date '9999-11-01'
    or extract(day from p_period_start)<>1 or p_mode_version is null or p_grant_version is null then return null; end if;
  until_day:=(p_period_start+interval '1 month')::date;
  if p_work_date is not null and (p_work_date<p_period_start or p_work_date>=until_day) then return null; end if;
  authority:=private.attendance_v2_self_verified_authority(p_organization_id,p_period_start);
  if authority is null or ((authority->>'modeVersion')::bigint,(authority->>'grantVersion')::bigint)
    is distinct from (p_mode_version,p_grant_version) then return null; end if;
  v1_staff:=(authority->>'legacyStaff')::uuid;
  employer:=(authority->>'employer')::uuid;
  worker:=(authority->>'worker')::uuid;
  office:=(authority->>'office')::uuid;
  today:=(authority->'authorization'->>'authorizationDate')::date;
  t:=clock_timestamp();
  if (t at time zone 'Asia/Tokyo')::date is distinct from today then return null; end if;
  first_read:=private.attendance_v2_self_verified_projection(
    p_organization_id,v1_staff,employer,worker,office,p_period_start,until_day,p_work_date,t,p_mode_version);
  t:=clock_timestamp();
  if (t at time zone 'Asia/Tokyo')::date is distinct from today then return null; end if;
  recheck:=private.attendance_v2_self_verified_projection(
    p_organization_id,v1_staff,employer,worker,office,p_period_start,until_day,p_work_date,t,p_mode_version);

  -- All versions were re-observed. The very last check can only veto this
  -- exact authority, not reinterpret a new workspace or grant.
  if first_read is distinct from recheck
    or private.attendance_v2_self_verified_authority(p_organization_id,p_period_start) is distinct from authority
  then return null; end if;
  return recheck->'view';
exception when serialization_failure or deadlock_detected or data_exception then return null;
end $$;

revoke all on function private.attendance_v2_self_verified_day(uuid,uuid,uuid,uuid,uuid,date,timestamptz,bigint,boolean),
  private.attendance_v2_self_verified_projection(uuid,uuid,uuid,uuid,uuid,date,date,date,timestamptz,bigint),
  private.attendance_v2_self_verified_authority(uuid,date),
  public.read_attendance_v2_self_verified_actuals_admission(uuid,date),
  public.read_attendance_v2_self_verified_actuals(uuid,date,bigint,bigint,date)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_self_verified_actuals_admission(uuid,date),
  public.read_attendance_v2_self_verified_actuals(uuid,date,bigint,bigint,date) to authenticated;
