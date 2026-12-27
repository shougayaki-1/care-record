-- #292 / #291. A withdrawn or returned draft never replaces an approval.
-- For the independent #430 path, prove each intervening decision and its
-- own submit. Walk the ledger, not a filtered list of successful decisions.
create function private.attendance_v2_manual_resubmission_matches(
  p_change jsonb,p_binding bigint,p_at timestamptz
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
  s private.attendance_v2_manual_initial_submissions%rowtype;
  first_review private.attendance_v2_manual_initial_reviews%rowtype;
  e private.attendance_v2_manual_revision_events%rowtype;
  subject_person uuid; sealed_at timestamptz;
  expected_version bigint; latest_at timestamptz:=p_at;
  need_submit boolean:=false; prior_approval boolean:=false; interrupted boolean:=false;
  own_action boolean;
begin
  if p_binding is null or pg_catalog.isfinite(p_at) is not true then return false; end if;
  expected_version:=(p_change->'current'->>'approvedRevision')::bigint;
  select i.* into strict s from private.attendance_v2_manual_initial_submissions i
    join private.attendance_v2_manual_revision_events a on a.initial_revision=i.revision
    where a.version=expected_version and a.action='approve';
  select * into strict first_review from private.attendance_v2_manual_initial_reviews r where r.source_revision=s.revision;
  select w.person_id into strict subject_person from private.attendance_v2_identity_staff w
    where (w.employer_id,w.staff_id)=(s.employer_id,s.worker_id);
  -- The caller compares the entire live manifest with its exact active
  -- close head. Bound the new submit by the most recent matching seal,
  -- including months already resealed for a different day.
  select max(x.sealed_at) into sealed_at from private.attendance_v2_month_close_artifacts x
    join private.attendance_v2_month_close_cases c on c.case_id=x.case_id
    where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.mode_version,c.binding_version)
      =(s.organization_id,s.employer_id,s.office_id,s.worker_id,s.mode_version,p_binding)
      and s.work_date>=x.period_start and s.work_date<x.period_end_exclusive
      and x.days->(s.work_date-x.period_start)=p_change->'previous';
  if pg_catalog.isfinite(sealed_at) is not true or first_review.decided_at>sealed_at or sealed_at>p_at
    or first_review.policy_version is distinct from private.attendance_v2_ordinary_approval_policy(
      s.organization_id,s.employer_id,s.office_id,s.work_date,s.mode_version,first_review.decided_at)
  then return false; end if;

  for e in select x.* from private.attendance_v2_manual_revision_events x
    where x.initial_revision=s.revision order by x.version desc
  loop
    if (e.version,e.organization_id,e.mode_version,e.initial_review_version) is distinct from
       (expected_version,s.organization_id,s.mode_version,first_review.version)
      or not pg_catalog.isfinite(e.recorded_at) or e.recorded_at>latest_at or e.recorded_at<first_review.decided_at
      or e.policy_version is distinct from private.attendance_v2_ordinary_approval_policy(
        s.organization_id,s.employer_id,s.office_id,s.work_date,s.mode_version,e.recorded_at)
      or (e.action='submit')<>need_submit
    then return false; end if;

    -- #490 proves the protected issue, subject and actor, scope and any
    -- replacement at the action time. Use the exact grant(s) in each pin.
    own_action:=e.action in ('submit','withdraw');
    if (e.actor_id=s.actor_id)<>own_action or e.actor_scope is distinct from
      (case when own_action then pg_catalog.jsonb_build_object(
        'grantVersion',(e.actor_scope->>'grantVersion')::bigint,'bindingVersion',p_binding)
      else pg_catalog.jsonb_build_object('viewGrantVersion',(e.actor_scope->>'viewGrantVersion')::bigint,
        'approveGrantVersion',(e.actor_scope->>'approveGrantVersion')::bigint) end)
    then return false; end if;
    if exists (
      select 1 from (values
        (true,'grantVersion','attendance-request-own-correction','own'),
        (false,'viewGrantVersion','attendance-view-detail','other'),
        (false,'approveGrantVersion','attendance-approve','other')
      ) k(is_own,field_name,operation,relation)
      left join private.attendance_v2_privilege_events g on g.version=(e.actor_scope->>k.field_name)::bigint
      where k.is_own=own_action and (
        g.binding_version is distinct from p_binding or
        private.attendance_v2_visit_duty_historical_grant(g.version,s.organization_id,s.employer_id,s.office_id,
          s.worker_id,subject_person,e.actor_id,g.holder_person_id,s.mode_version,
          (s.person_pins->>'assignment')::bigint,(s.person_pins->>'employment')::bigint,
          s.work_date,k.operation,k.relation,e.recorded_at) is not true)
    ) then return false; end if;
    if not own_action and not exists (
      select 1 from private.attendance_v2_privilege_events v
      join private.attendance_v2_privilege_events a on a.holder_person_id=v.holder_person_id
      where v.version=(e.actor_scope->>'viewGrantVersion')::bigint and a.version=(e.actor_scope->>'approveGrantVersion')::bigint
    ) then return false; end if;

    if need_submit then
      if private.attendance_v2_manual_initial_interval_seconds(s.work_date,e.intervals) is distinct from e.worked_seconds
        then return false; end if;
      if prior_approval then
        return (p_change->'previous'->'sourceRevision'=to_jsonb(e.version)
          and p_change->'previous'->'confirmedWorkedSeconds'=to_jsonb(e.worked_seconds)) is true;
      end if;
      if not interrupted and (e.recorded_at<sealed_at
        or p_change->'current'->'sourceRevision' is distinct from to_jsonb(e.version)
        or p_change->'current'->'confirmedWorkedSeconds' is distinct from to_jsonb(e.worked_seconds))
      then return false; end if;
      if e.previous_version is null then
        return (interrupted and first_review.state='approved'
          and p_change->'previous'->'sourceRevision'=to_jsonb(s.revision)
          and p_change->'previous'->'approvedRevision'=to_jsonb(first_review.version)
          and p_change->'previous'->'confirmedWorkedSeconds'=to_jsonb(s.provisional_worked_seconds)) is true;
      end if;
    elsif e.action in ('withdraw','remand') then
      interrupted:=true;
    elsif p_change->'current'->'approvedRevision' is distinct from to_jsonb(e.version) then
      -- Stop at the nearest earlier approval. Never search past another
      -- approved change to find a more convenient match.
      if not interrupted or e.recorded_at>sealed_at
        or p_change->'previous'->'approvedRevision' is distinct from to_jsonb(e.version)
      then return false; end if;
      prior_approval:=true;
    end if;
    need_submit:=not need_submit;
    expected_version:=e.previous_version; latest_at:=e.recorded_at;
  end loop;
  return false;
exception when data_exception or no_data_found or too_many_rows then return false;
end $$;
revoke all on function private.attendance_v2_manual_resubmission_matches(jsonb,bigint,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

-- #570 unchanged except for one more proven predecessor in the disjunction.
create or replace function private.attendance_v2_manual_independent_reseal_matches(
  p_change jsonb,p_binding bigint,p_at timestamptz
) returns boolean language sql volatile security invoker set search_path='' as $$
  select exists (
    select 1 from private.attendance_v2_manual_revision_events a
    join private.attendance_v2_manual_revision_events d on d.version=a.previous_version
    join private.attendance_v2_manual_initial_submissions s on s.revision=a.initial_revision
    join private.attendance_v2_manual_initial_reviews first_review
      on (first_review.source_revision,first_review.version)=(s.revision,a.initial_review_version)
    join private.attendance_v2_privilege_events own on own.version=(d.actor_scope->>'grantVersion')::bigint
    join private.attendance_v2_privilege_events detail on detail.version=(a.actor_scope->>'viewGrantVersion')::bigint
    join private.attendance_v2_privilege_events approve on approve.version=(a.actor_scope->>'approveGrantVersion')::bigint
    left join private.attendance_v2_manual_revision_events prior on prior.version=d.previous_version
    left join private.attendance_v2_manual_revision_events prior_input on prior_input.version=prior.previous_version
    where a.version=(p_change->'current'->>'approvedRevision')::bigint
      and a.action='approve' and d.action='submit' and d.version=(p_change->'current'->>'sourceRevision')::bigint
      and (a.organization_id,d.organization_id,a.mode_version,d.mode_version,d.initial_revision,d.initial_review_version)
        =(s.organization_id,s.organization_id,s.mode_version,s.mode_version,s.revision,first_review.version)
      and first_review.decided_at<=d.recorded_at and d.recorded_at<=a.recorded_at and a.recorded_at<=p_at
      and d.actor_id=s.actor_id and a.actor_id<>s.actor_id
      and p_change->'current'->'day'=to_jsonb(s.work_date)
      and p_change->'current'->'confirmedWorkedSeconds'=to_jsonb(d.worked_seconds)
      and p_change->'current'->>'state'='work'
      and not (p_change->'current' ? 'sourceKind')
      and (p_change->'current')-'sourceRevision'-'approvedRevision'-'confirmedWorkedSeconds'
        =(p_change->'previous')-'sourceRevision'-'approvedRevision'-'confirmedWorkedSeconds'
      and (p_change->'current'->'assignmentVersion',p_change->'current'->'employmentVersion',
           p_change->'current'->'settingRevision',p_change->'current'->'settingHeadVersion')
        =(s.person_pins->'assignment',s.person_pins->'employment',to_jsonb(s.selection_revision),to_jsonb(s.selection_head_version))
      and ((d.previous_version is null and first_review.state='approved'
          and p_change->'previous'->'confirmedWorkedSeconds'=to_jsonb(s.provisional_worked_seconds)
          and p_change->'previous'->'sourceRevision'=to_jsonb(s.revision)
          and p_change->'previous'->'approvedRevision'=to_jsonb(first_review.version))
        or (prior.action='approve' and prior.initial_revision=s.revision and prior.initial_review_version=first_review.version
          and prior_input.action='submit' and prior_input.initial_revision=s.revision
          and prior_input.initial_review_version=first_review.version
          and prior_input.recorded_at<=prior.recorded_at and prior.recorded_at<=d.recorded_at
          and p_change->'previous'->'confirmedWorkedSeconds'=to_jsonb(prior_input.worked_seconds)
          and p_change->'previous'->'sourceRevision'=to_jsonb(prior.previous_version)
          and p_change->'previous'->'approvedRevision'=to_jsonb(prior.version))
        or (prior.action in ('withdraw','remand') and private.attendance_v2_manual_resubmission_matches(p_change,p_binding,p_at)))
      -- Exactly the original independent binding and both of the recorded
      -- reviewer grants, not merely the same actor, label or organization.
      and pg_catalog.isfinite(p_at)
      -- #213 limits the initial submission binding to its own scope. #430
      -- required that binding and the independent binding at the decision.
      -- Its natural expiry cannot undo a decision already recorded. Recheck
      -- the same #330 binding now, never authorize from historical rights.
      and private.attendance_v2_manual_independent_review_binding_matches(
        s,p_binding,first_review.decided_at)
      and private.attendance_v2_independent_worker_binding_current(p_binding,p_at)
      and d.actor_scope->'bindingVersion'=to_jsonb(p_binding)
      and own.subject_person_id=own.holder_person_id
      -- Reconstruct each recorded operation at its own decision instant.
      -- A later revocation must not be applied retroactively.
      and not exists (
        select 1 from (values (own,d.recorded_at),(detail,a.recorded_at),(approve,a.recorded_at)) x(g,at_time)
        where ((x.g).organization_id=s.organization_id and (x.g).employer_id=s.employer_id
          and (x.g).mode_version=s.mode_version and (x.g).kind='grant' and (x.g).active
          and (x.g).recorded_at<=x.at_time
          and s.work_date>=(x.g).scope_from and s.work_date<(x.g).scope_until
          and (x.at_time at time zone 'Asia/Tokyo')::date>=(x.g).valid_from
          and (x.at_time at time zone 'Asia/Tokyo')::date<(x.g).valid_until
          and not exists(select 1 from private.attendance_v2_privilege_events newer
            where newer.replaces_version=(x.g).version and newer.recorded_at<=x.at_time)
        ) is not true
      )
      and (own.binding_version,own.holder_actor_id,own.operation,own.relation)
        =(p_binding,d.actor_id,'attendance-request-own-correction','own')
      and (detail.binding_version,detail.holder_actor_id,detail.operation,detail.relation)
        =(p_binding,a.actor_id,'attendance-view-detail','other')
      and (approve.binding_version,approve.holder_actor_id,approve.operation,approve.relation)
        =(p_binding,a.actor_id,'attendance-approve','other')
      and detail.holder_person_id=approve.holder_person_id and detail.holder_person_id<>own.holder_person_id
      and detail.subject_person_id=own.holder_person_id and approve.subject_person_id=own.holder_person_id
  )
$$;
revoke all on function private.attendance_v2_manual_independent_reseal_matches(jsonb,bigint,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;
