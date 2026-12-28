-- #292 / #565. Resolve the two distinct instants in the #520 proof.
-- Retain its exact event, source, actor and direct-revision requirements.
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
          and p_change->'previous'->'approvedRevision'=to_jsonb(prior.version)))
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
