-- #292. A first #214 declaration can have a dedicated submit binding,
-- while the original review, correction and month use a separate #330
-- worker binding. #430 admitted that first decision, but #411 still
-- required the submit binding to be the close binding.
--
-- Only the one directly re-approved correction of the sealed day can use
-- the independent path. Inputs come from the two server-side manifests,
-- never from the reopen request. Existing matching-binding cases use the
-- original branch below. No substitution of other equivalent grants.
create function private.attendance_v2_manual_independent_reseal_matches(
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
          and p_change->'previous'->'approvedRevision'=to_jsonb(prior.version)))
      -- Exactly the original independent binding and both of the recorded
      -- reviewer grants, not merely the same actor, label or organization.
      and private.attendance_v2_manual_independent_review_binding_matches(s,p_binding,p_at)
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

create or replace function private.attendance_v2_month_reopen_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype;
  old private.attendance_v2_month_close_artifacts%rowtype; h private.attendance_v2_close_heads%rowtype;
  ev private.attendance_v2_month_reopen_events%rowtype;
  scope_pin jsonb; approval private.attendance_v2_manual_revision_events%rowtype; decision_id uuid;
  ready jsonb; manifest jsonb; changed_day jsonb; current_day date; worker_label text; current_rev bigint;
begin
  if not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  select * into c from private.attendance_v2_month_close_cases x where (x.organization_id,x.case_id)=(p_org,p_case);
  if not found then return null; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return null; end if;
  scope_pin:=private.attendance_v2_month_revision_scope(c,'attendance-reopen');
  if scope_pin is null then return null; end if;
  select x.* into old from private.attendance_v2_month_close_artifacts x where x.case_id=c.case_id;
  if not found then return null; end if;
  select x.* into h from private.attendance_v2_close_heads x where
    (x.organization_id,x.staff_id,x.close_kind,x.period_start,x.period_end_exclusive)
    =(p_org,c.worker_id,'attendance',c.period_start,old.period_end_exclusive);
  if not found or h.last_sealed_result_version<>old.result_version then return '{"status":"historical"}'::jsonb; end if;
  if h.state='reopened' then
    select * into ev from private.attendance_v2_month_reopen_events x where x.reopened_head_version=h.head_version and x.prior_result_version=old.result_version;
    if not found or private.attendance_v2_month_revision_scope(c,'attendance-reopen') is distinct from scope_pin then return null; end if;
    return pg_catalog.jsonb_build_object('status','reopened','periodStart',c.period_start,'referenceId',ev.reference_id);
  end if;
  if h.state<>'finalized' or (h.active_result_version,h.head_version) is distinct from (old.result_version,old.head_version)
    then return null; end if;
  manifest:=private.attendance_v2_month_close_manifest(c);
  changed_day:=private.attendance_v2_single_reseal_day(old.days,manifest->'days');
  if (manifest->>'missingDays') is distinct from '0' or changed_day is null then return '{"status":"held"}'::jsonb; end if;
  current_day:=(changed_day->'current'->>'day')::date;
  current_rev:=(changed_day->'current'->>'approvedRevision')::bigint;
  if changed_day->'current'->>'sourceKind'='visit-duty' then
    -- One directly corrected and independently approved immutable visit
    -- declaration. Do not reuse a manual-numbered approval or infer a
    -- correction that crossed bindings or source-setting versions.
    begin
    select r.review_id into strict decision_id from private.attendance_v2_visit_duty_declarations d
      join private.attendance_v2_visit_duty_reviews r on r.declaration_id=d.declaration_id
      join private.attendance_v2_visit_duty_declarations prior on prior.declaration_id=d.previous_id
      join private.attendance_v2_visit_duty_reviews pr on pr.declaration_id=prior.declaration_id
    where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version)
      =(p_org,c.employer_id,c.office_id,c.worker_id,current_day,c.mode_version)
      and d.revision=(changed_day->'current'->>'sourceRevision')::bigint and r.revision=current_rev and r.outcome='confirmed'
      and prior.revision=(changed_day->'previous'->>'sourceRevision')::bigint
      and pr.revision=(changed_day->'previous'->>'approvedRevision')::bigint and pr.outcome='confirmed'
      and d.revision_reason='correction' and d.actor_id<>r.actor_id
      and d.subject_person_id<>r.reviewer_person_id and d.source_observed and d.complete
      and r.source_pin=d.source_pin and r.evidence_pins=d.evidence_pins
      and (prior.organization_id,prior.employer_id,prior.office_id,prior.worker_id,prior.work_date,prior.binding_version,prior.mode_version)
        =(d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.binding_version,d.mode_version)
      and (prior.assignment_version,prior.employment_version)=(d.assignment_version,d.employment_version);
    exception when no_data_found or too_many_rows then return '{"status":"held"}'::jsonb;
    end;
  else
  select v.* into approval from private.attendance_v2_manual_revision_events v
    join private.attendance_v2_manual_initial_submissions s on s.revision=v.initial_revision
    where v.version=current_rev and v.action='approve' and
    (s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version)
    =(p_org,c.employer_id,c.office_id,c.worker_id,current_day,c.mode_version)
    and (s.binding_version=c.binding_version or private.attendance_v2_manual_independent_reseal_matches(
      changed_day,c.binding_version,pg_catalog.clock_timestamp()));
  if not found then return '{"status":"held"}'::jsonb; end if;
    decision_id:=approval.action_reference;
  end if;
  ready:=pg_catalog.jsonb_build_object('workDate',current_day,'approvalVersion',current_rev,
    'decisionId',decision_id,'oldSeconds',changed_day->'previous'->'confirmedWorkedSeconds',
    'newSeconds',changed_day->'current'->'confirmedWorkedSeconds');
  select pg_catalog.btrim(s.name) into worker_label from private.attendance_v2_privilege_bindings b
    join private.attendance_v2_identity_revisions ar on ar.version=b.assignment_version
    join public.staffs s on (s.organization_id,s.id)=(p_org,ar.legacy_staff_id)
    where b.version=c.binding_version and s.deleted_at is null and s.archived_at is null for share of s;
  if worker_label is null or char_length(worker_label) not between 1 and 100 or worker_label ~ '[[:cntrl:]]' then return null; end if;
  if private.attendance_v2_month_revision_scope(c,'attendance-reopen') is distinct from scope_pin then return null; end if;
  return ready||pg_catalog.jsonb_build_object('status','ready','periodStart',c.period_start,'officeLabel',c.office_label,
    'workerLabel',worker_label,'reviewId',c.case_id,'headVersion',h.head_version,'resultVersion',old.result_version,
    'canReauthenticateWithPassword',public.current_user_has_password(),
    'pin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(c.case_id,c.mode_version,h.head_version,scope_pin,ready,manifest)));
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_month_reopen_state(uuid,uuid,boolean)
  from public,anon,authenticated,service_role,mcp_import;
