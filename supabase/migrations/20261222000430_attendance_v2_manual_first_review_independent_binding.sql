-- #288/#291: a first manual submission can predate a separately admitted
-- #330 worker binding. Keep the original receipt and original authority;
-- do not require a second submission or copy its old grant.
-- This predicate supplies only binding compatibility to #262/#311.
-- The caller still requires both dedicated other-person review grants,
-- current session, policy, exact candidate and canonical source readback.
create function private.attendance_v2_manual_independent_review_binding_matches(
  s private.attendance_v2_manual_initial_submissions,p_binding bigint,p_at timestamptz
) returns boolean language sql volatile security invoker set search_path='' as $$
  select coalesce(
    s.revision is not null and p_at is not null and pg_catalog.isfinite(p_at)
    and s.binding_version<>p_binding
    and exists(select 1 from private.attendance_v2_manual_initial_submissions original
      where original.revision=s.revision and original is not distinct from s)
    and private.attendance_v2_privilege_binding_is_current(s.binding_version,p_at)
    and private.attendance_v2_independent_worker_binding_current(p_binding,p_at)
    and private.attendance_v2_manual_binding_equivalent(s.binding_version,p_binding)
    and private.attendance_v2_manual_initial_origin(s)
    and exists(
      select 1 from private.attendance_v2_privilege_bindings a
      join private.attendance_v2_privilege_bindings b on b.version=p_binding
      join private.attendance_v2_worker_binding_case_applications x on x.binding_version=b.version
      join private.attendance_v2_worker_binding_cases c on c.case_id=x.case_id
      join private.attendance_v2_privilege_events g on g.version=s.grant_version
      join private.attendance_v2_identity_staff w on (w.employer_id,w.staff_id)=(s.employer_id,s.worker_id)
      where a.version=s.binding_version
        and (a.organization_id,a.employer_id,a.office_id,a.staff_id,a.binding_kind)
          =(s.organization_id,s.employer_id,s.office_id,s.worker_id,'worker')
        and a.payroll_version is null and b.payroll_version is null
        and s.work_date>=greatest(a.valid_from,b.valid_from)
        and s.work_date<least(a.valid_until,b.valid_until)
        and (c.organization_id,c.employer_id,c.office_id,c.worker_id,c.worker_actor_id,c.worker_person_id,
          c.assignment_version,c.employment_version,c.mode_version,c.action)
          =(s.organization_id,s.employer_id,s.office_id,s.worker_id,s.actor_id,w.person_id,
            a.assignment_version,a.employment_version,s.mode_version,'issue')
        and (g.holder_person_id,g.subject_person_id,g.holder_actor_id,g.binding_version,g.operation,g.relation)
          =(w.person_id,w.person_id,s.actor_id,s.binding_version,'attendance-submit-own-initial','own')
        and (c.worker_account_pin->>'actorId',c.worker_account_pin->>'personId',
          c.worker_account_pin->'accountVersion',c.worker_account_pin->'actorAuthorityVersion',c.worker_account_pin->'incidentVersion')
          is not distinct from (s.actor_id::text,w.person_id::text,s.person_pins->'account',s.person_pins->'authority',s.person_pins->'incident')
    )
    and (
      -- No new decision without the original current submit authority. The
      -- existing writer rechecks this even after its insert and audit.
      (not private.attendance_v2_manual_initial_reviewed(s)
        and private.attendance_v2_manual_initial_origin_live(s,p_at))
      or (
        -- Post-insert readback, then historical read: only an exact durable
        -- decision made with the same independent binding on both grants.
        -- Mere existence of an unrelated reviewed receipt is insufficient.
        private.attendance_v2_manual_initial_reviewed(s)
        and exists(
          select 1 from private.attendance_v2_manual_initial_reviews d
          join private.attendance_v2_privilege_events v on v.version=d.view_grant_version
          join private.attendance_v2_privilege_events a on a.version=d.approve_grant_version
          join private.attendance_v2_identity_staff w on (w.employer_id,w.staff_id)=(s.employer_id,s.worker_id)
          where (d.source_revision,d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,
            d.mode_version,d.selection_revision,d.selection_head_version)
            =(s.revision,s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,
              s.mode_version,s.selection_revision,s.selection_head_version)
            and d.state in ('approved','remanded') and d.decided_at<=p_at
            and d.actor_id<>s.actor_id and d.actor_person_id<>w.person_id
            and (v.organization_id,v.employer_id,v.binding_version,v.mode_version,v.holder_actor_id,v.holder_person_id,
              v.subject_person_id,v.kind,v.operation,v.relation)
              =(s.organization_id,s.employer_id,p_binding,s.mode_version,d.actor_id,d.actor_person_id,w.person_id,
                'grant','attendance-view-detail','other')
            and (a.organization_id,a.employer_id,a.binding_version,a.mode_version,a.holder_actor_id,a.holder_person_id,
              a.subject_person_id,a.kind,a.operation,a.relation)
              =(s.organization_id,s.employer_id,p_binding,s.mode_version,d.actor_id,d.actor_person_id,w.person_id,
                'grant','attendance-approve','other')
            and s.work_date>=greatest(v.scope_from,a.scope_from) and s.work_date<least(v.scope_until,a.scope_until)
            and (d.decided_at at time zone 'Asia/Tokyo')::date>=greatest(v.valid_from,a.valid_from)
            and (d.decided_at at time zone 'Asia/Tokyo')::date<least(v.valid_until,a.valid_until)
        )
      )
    ),false)
$$;

revoke all on function private.attendance_v2_manual_independent_review_binding_matches(
  private.attendance_v2_manual_initial_submissions,bigint,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

-- Preserve both prior outcomes verbatim. The new branch is evaluated with
-- current #330 evidence; it is not a legacy-equivalence-only fallback.
create or replace function private.attendance_v2_manual_review_binding_matches(
  s private.attendance_v2_manual_initial_submissions,p_binding bigint,p_at timestamptz
) returns boolean language sql volatile security invoker set search_path='' as $$
  select coalesce(s.binding_version=p_binding or (
    not private.attendance_v2_privilege_binding_is_current(s.binding_version,p_at)
    and private.attendance_v2_manual_initial_reviewed(s)
    and private.attendance_v2_manual_binding_equivalent(s.binding_version,p_binding)),false)
    or private.attendance_v2_manual_independent_review_binding_matches(s,p_binding,p_at)
$$;
