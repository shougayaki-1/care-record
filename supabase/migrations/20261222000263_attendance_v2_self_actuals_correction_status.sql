-- #288/#306: display the latest correction within an already authorized
-- employee's own-view projection. This is a read-only receipt, not a new
-- correction/approval authority. Existing #250 approved-only reader stays
-- authoritative for totals, including while a pending correction blocks it.
create function private.attendance_v2_self_correction_receipt(
  p_submission private.attendance_v2_manual_initial_submissions,
  p_initial_review private.attendance_v2_manual_initial_reviews,p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_tip private.attendance_v2_manual_revision_events%rowtype;
  v_draft private.attendance_v2_manual_revision_events%rowtype;
  v_approved private.attendance_v2_manual_revision_events%rowtype;
  v_approved_draft private.attendance_v2_manual_revision_events%rowtype;
  v_previous integer; v_status text; v_receipt jsonb;
  v_held constant jsonb:='{"status":"held"}'::jsonb;
begin
  if auth.uid() is null or p_submission.revision is null or p_initial_review.version is null
    or p_submission.actor_id is distinct from auth.uid() or p_initial_review.source_revision is distinct from p_submission.revision
    or coalesce(p_initial_review.state not in ('approved','remanded'),true) or p_at is null then return v_held; end if;

  select x.* into v_tip from private.attendance_v2_manual_revision_events x
    where x.initial_revision=p_submission.revision order by x.version desc limit 1;
  if not found then return null; end if;
  if (v_tip.organization_id,v_tip.initial_review_version,v_tip.mode_version) is distinct from
    (p_submission.organization_id,p_initial_review.version,p_submission.mode_version)
    or v_tip.recorded_at>p_at then return v_held; end if;
  -- A completed/withdrawn correction continues through the existing authoritative
  -- approved-day path. Keep its exact event version in the enclosing double-read.
  if v_tip.action not in ('submit','remand') then
    return jsonb_build_object('status','other','tipVersion',v_tip.version);
  end if;
  -- Preserve #240's contradictory-source hold for pending/remanded values.
  -- A historically valid submission is not evidence that a competing
  -- native source has been resolved.
  if private.attendance_v2_manual_review_competing(p_submission.organization_id,p_submission.legacy_staff_id,
      p_submission.worker_id,p_submission.work_date)
    or p_initial_review.policy_version is distinct from private.attendance_v2_ordinary_approval_policy(
      p_submission.organization_id,p_submission.employer_id,p_submission.office_id,p_submission.work_date,
      p_submission.mode_version,p_initial_review.decided_at) then return v_held; end if;
  if v_tip.action='submit' then
    v_draft:=v_tip;
    v_status:='pending';
  else
    select x.* into v_draft from private.attendance_v2_manual_revision_events x where x.version=v_tip.previous_version;
    if not found or v_tip.actor_id=p_submission.actor_id then return v_held; end if;
    v_status:='remanded';
  end if;
  if (v_draft.organization_id,v_draft.initial_revision,v_draft.initial_review_version,v_draft.mode_version,v_draft.action,v_draft.actor_id)
    is distinct from (p_submission.organization_id,p_submission.revision,p_initial_review.version,p_submission.mode_version,'submit',p_submission.actor_id)
    or v_draft.recorded_at>v_tip.recorded_at
    or v_draft.policy_version is distinct from private.attendance_v2_ordinary_approval_policy(
      p_submission.organization_id,p_submission.employer_id,p_submission.office_id,p_submission.work_date,p_submission.mode_version,v_draft.recorded_at)
    or v_tip.policy_version is distinct from private.attendance_v2_ordinary_approval_policy(
      p_submission.organization_id,p_submission.employer_id,p_submission.office_id,p_submission.work_date,p_submission.mode_version,v_tip.recorded_at)
    or v_draft.worked_seconds is null or v_draft.worked_seconds not between 1 and 86400
    or private.attendance_v2_manual_initial_interval_seconds(p_submission.work_date,v_draft.intervals) is distinct from v_draft.worked_seconds
    then return v_held; end if;

  -- Prior approval is a separate immutable display-only receipt, never a
  -- fallback total. If a previous correction was approved, it is the last
  -- approved value rather than necessarily the original submission.
  select x.* into v_approved from private.attendance_v2_manual_revision_events x
    where x.initial_revision=p_submission.revision and x.action='approve' and x.version<v_tip.version
    order by x.version desc limit 1;
  if found then
    select x.* into v_approved_draft from private.attendance_v2_manual_revision_events x where x.version=v_approved.previous_version;
    if not found or (v_approved.organization_id,v_approved.initial_review_version,v_approved.mode_version)
      is distinct from (p_submission.organization_id,p_initial_review.version,p_submission.mode_version)
      or (v_approved_draft.organization_id,v_approved_draft.initial_revision,v_approved_draft.initial_review_version,
          v_approved_draft.mode_version,v_approved_draft.action,v_approved_draft.actor_id)
      is distinct from (p_submission.organization_id,p_submission.revision,p_initial_review.version,p_submission.mode_version,'submit',p_submission.actor_id)
      or v_approved.actor_id=p_submission.actor_id or v_approved_draft.recorded_at>v_approved.recorded_at
      or v_approved.recorded_at>v_tip.recorded_at
      or v_approved.policy_version is distinct from private.attendance_v2_ordinary_approval_policy(
        p_submission.organization_id,p_submission.employer_id,p_submission.office_id,p_submission.work_date,p_submission.mode_version,v_approved.recorded_at)
      or v_approved_draft.policy_version is distinct from private.attendance_v2_ordinary_approval_policy(
        p_submission.organization_id,p_submission.employer_id,p_submission.office_id,p_submission.work_date,p_submission.mode_version,v_approved_draft.recorded_at)
      or v_approved_draft.worked_seconds is null or v_approved_draft.worked_seconds not between 1 and 86400
      or private.attendance_v2_manual_initial_interval_seconds(p_submission.work_date,v_approved_draft.intervals) is distinct from v_approved_draft.worked_seconds
      then return v_held; end if;
    v_previous:=v_approved_draft.worked_seconds;
  elsif p_initial_review.state='approved'
      and private.attendance_v2_manual_initial_interval_seconds(p_submission.work_date,p_submission.intervals)
        is not distinct from p_submission.provisional_worked_seconds then
    v_previous:=p_submission.provisional_worked_seconds;
  end if;
  v_receipt:=jsonb_build_object('status',v_status,'tipVersion',v_tip.version,'draftVersion',v_draft.version,
    'previousApprovalVersion',v_approved.version,'proposedSeconds',v_draft.worked_seconds);
  if v_previous is not null then
    v_receipt:=v_receipt||jsonb_build_object('previousApprovedSeconds',v_previous);
  end if;
  return v_receipt;
end $$;

create or replace function private.attendance_v2_self_verified_day(
  p_org uuid,p_v1_staff uuid,p_employer uuid,p_worker uuid,p_office uuid,p_day date,p_at timestamptz,
  p_mode bigint,p_include_visits boolean
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  person record; office jsonb; selection jsonb; v_office_id uuid; selected text;
  approved jsonb; nonwork jsonb; candidate jsonb; native_visits jsonb; visits jsonb; correction jsonb;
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
      if candidate is not null and d.version is not null then
        correction:=private.attendance_v2_self_correction_receipt(s,d,p_at);
      end if;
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
    elsif correction->>'status'='pending' then
      entry:=jsonb_build_object('state','pending','seconds',correction->'proposedSeconds');
      if correction ? 'previousApprovedSeconds' then
        entry:=entry||jsonb_build_object('previousApprovedSeconds',correction->'previousApprovedSeconds');
      end if;
    elsif correction->>'status'='remanded' then
      entry:=jsonb_build_object('state','remanded');
      if correction ? 'previousApprovedSeconds' then
        entry:=entry||jsonb_build_object('previousApprovedSeconds',correction->'previousApprovedSeconds');
      end if;
    elsif correction->>'status'='held' then
      entry:=jsonb_build_object('state','unknown','reason','recheck-required');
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
    if old_approval and not (entry ? 'previousApprovedSeconds') then
      entry:=entry||jsonb_build_object('previousApprovedSeconds',s.provisional_worked_seconds);
    end if;
  else
    entry:=jsonb_build_object('state','unknown','reason','source-not-connected');
  end if;
  return jsonb_build_object('entry',entry,'pins',jsonb_build_array(
    person.version_pins,office,selection,approved,nonwork,s.revision,d.version,native_visits,correction));
end $$;

revoke all on function private.attendance_v2_self_correction_receipt(
  private.attendance_v2_manual_initial_submissions,private.attendance_v2_manual_initial_reviews,timestamptz),
  private.attendance_v2_self_verified_day(uuid,uuid,uuid,uuid,uuid,date,timestamptz,bigint,boolean)
  from public,anon,authenticated,service_role,mcp_import;
