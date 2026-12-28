-- #573. Retained grants for archived or reassigned V1 staff must not
-- consume #540's bounded search before the first usable card. This is
-- only a prefilter. #402 still locks and rechecks each case, anchor and
-- continuation witness, including competing grants and their provenance.
create or replace view private.attendance_v2_payroll_candidate_queue
with (security_invoker=true) as
  select a.organization_id,a.employer_id,a.period_start,a.case_id
  from private.attendance_v2_month_close_artifacts a
  join private.attendance_v2_close_heads h on
    (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.head_version,h.state)=
    (a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version,a.head_version,'finalized')
  join private.attendance_v2_month_close_cases c on c.case_id=a.case_id
  join private.attendance_v2_privilege_bindings original on original.version=c.binding_version
  join private.attendance_v2_office_controls o on
    (o.organization_id,o.state_version,o.mode)=(a.organization_id,a.mode_version,'formal')
  join private.attendance_v2_identity_revisions r on
    (r.version,r.organization_id,r.employer_id,r.staff_id,r.kind,r.state)=
    (original.assignment_version,a.organization_id,a.employer_id,a.worker_id,'assignment','approved')
  join public.staffs s on (s.organization_id,s.id)=(a.organization_id,r.legacy_staff_id)
    and s.deleted_at is null and s.archived_at is null
  where a.period_end_exclusive<=(statement_timestamp() at time zone 'Asia/Tokyo')::date
    and exists (
      select 1 from private.attendance_v2_privilege_bindings b
      join private.attendance_v2_privilege_events g on g.binding_version=b.version
      where (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.binding_kind,b.assignment_version,b.employment_version)=
        (a.organization_id,a.employer_id,a.office_id,a.worker_id,'worker',original.assignment_version,original.employment_version)
        and (g.organization_id,g.employer_id,g.holder_actor_id,g.kind,g.relation,g.mode_version)=
          (a.organization_id,a.employer_id,(select auth.uid()),'grant','other',a.mode_version)
        and ((g.operation='payroll-ordinary-candidate-read' and b.payroll_version is not null)
          -- #384 proves the owner through the time reader's applied #330
          -- binding. Neither the original closer nor the payroll binding
          -- needs a #330 case of its own. Admission expiry is irrelevant.
          or (g.operation='attendance-ordinary-calculation-read' and b.payroll_version is null and exists (
            select 1 from private.attendance_v2_worker_binding_case_applications x
            join private.attendance_v2_worker_binding_cases w on w.case_id=x.case_id
            where x.binding_version=b.version and w.action='issue'
              and (w.organization_id,w.employer_id,w.office_id,w.worker_id,w.assignment_version,w.employment_version,w.worker_actor_id)=
                (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,s.user_id)
              and w.worker_actor_id<>g.holder_actor_id
              and private.attendance_v2_ordinary_active_member(b.organization_id,w.worker_actor_id,statement_timestamp())
          )))
        and b.active and b.valid_from<=a.period_start and b.valid_until>=a.period_end_exclusive
        and not exists(select 1 from private.attendance_v2_privilege_bindings n where n.replaces_version=b.version)
        and g.active and g.scope_from<=a.period_start and g.scope_until>=a.period_end_exclusive
        and (statement_timestamp() at time zone 'Asia/Tokyo')::date>=g.valid_from
        and (statement_timestamp() at time zone 'Asia/Tokyo')::date<least(g.valid_until,b.valid_until)
        and not exists(select 1 from private.attendance_v2_privilege_events n where n.replaces_version=g.version)
      having count(distinct g.operation)=2
    );
revoke all on private.attendance_v2_payroll_candidate_queue from public,anon,authenticated,service_role,mcp_import;
