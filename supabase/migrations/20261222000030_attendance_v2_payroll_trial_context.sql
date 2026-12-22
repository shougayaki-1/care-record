-- #304: explicit browser-only, staff-scoped payroll simulation admission.
-- No rows, grant writers, V1 fallbacks, amount/working-time columns, or result
-- publication. Pending authoritative rate/source adapters keep the UI on hold.
create table private.attendance_v2_payroll_trial_grants (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  membership_id uuid not null references public.organization_members(id) on delete cascade,
  staff_id uuid not null references public.staffs(id) on delete cascade,
  grant_version bigint not null check (grant_version between 1 and 9007199254740991),
  revoked_at timestamptz,
  primary key (organization_id, actor_id, staff_id)
);

-- Reuse the shared monotonic allocation; supplied generations are ignored.
create trigger attendance_v2_payroll_trial_grant_revision
  before insert or update on private.attendance_v2_payroll_trial_grants
  for each row execute function private.assign_attendance_v2_grant_version();

alter table private.attendance_v2_payroll_trial_grants enable row level security;
alter table private.attendance_v2_payroll_trial_grants force row level security;
revoke all on table private.attendance_v2_payroll_trial_grants from public, anon, authenticated, service_role, mcp_import;
grant select (organization_id, actor_id, staff_id, grant_version)
  on private.attendance_v2_payroll_trial_grants to authenticated;

create policy attendance_v2_read_own_payroll_trial_grant
on private.attendance_v2_payroll_trial_grants for select to authenticated
using (
  actor_id = (select auth.uid())
  and (select auth.role()) = 'authenticated'
  and (select auth.jwt() ->> 'client_id') is null
  and (select private.is_session_active())
  and revoked_at is null
  and exists (
    select 1 from public.organizations o
    where o.id = attendance_v2_payroll_trial_grants.organization_id and o.deleted_at is null
  )
  and exists (
    select 1 from public.organization_members m
    where m.id = attendance_v2_payroll_trial_grants.membership_id
      and m.organization_id = attendance_v2_payroll_trial_grants.organization_id
      and m.user_id = attendance_v2_payroll_trial_grants.actor_id
  )
  and exists (
    select 1 from public.staffs s
    where s.id = attendance_v2_payroll_trial_grants.staff_id
      and s.organization_id = attendance_v2_payroll_trial_grants.organization_id
      and s.deleted_at is null and s.archived_at is null
  )
);

-- A distinct, additive control policy; access to this control alone never
-- exposes self attendance or proves current payroll evidence.
create policy attendance_v2_read_scoped_payroll_trial_control
on private.attendance_v2_office_controls for select to authenticated
using (
  mode in ('comparison','formal')
  and exists (
    select 1 from private.attendance_v2_payroll_trial_grants g
    where g.organization_id = attendance_v2_office_controls.organization_id
      and g.actor_id = (select auth.uid())
  )
);

-- Only the current, exact finalized *metadata* can be joined by the invoker.
-- No time/amount/approval fields or direct calls to #292's private reader.
grant select (organization_id, staff_id, close_kind, period_start, period_end_exclusive, state,
  head_version, active_result_version) on private.attendance_v2_close_heads to authenticated;
grant select (organization_id, staff_id, close_kind, period_start, period_end_exclusive,
  result_version, mode_version) on private.attendance_v2_sealed_results to authenticated;

create policy attendance_v2_read_scoped_payroll_trial_head_metadata
on private.attendance_v2_close_heads for select to authenticated
using (
  close_kind = 'attendance' and state = 'finalized' and exists (
    select 1 from private.attendance_v2_payroll_trial_grants g
    join private.attendance_v2_office_controls c using (organization_id)
    where g.organization_id = attendance_v2_close_heads.organization_id
      and g.staff_id = attendance_v2_close_heads.staff_id
      and g.actor_id = (select auth.uid()) and c.mode = 'formal'
  )
);

create policy attendance_v2_read_scoped_payroll_trial_result_metadata
on private.attendance_v2_sealed_results for select to authenticated
using (
  close_kind = 'attendance' and exists (
    select 1 from private.attendance_v2_close_heads h
    join private.attendance_v2_office_controls c using (organization_id)
    where h.organization_id = attendance_v2_sealed_results.organization_id
      and h.staff_id = attendance_v2_sealed_results.staff_id
      and h.close_kind = attendance_v2_sealed_results.close_kind
      and h.period_start = attendance_v2_sealed_results.period_start
      and h.period_end_exclusive = attendance_v2_sealed_results.period_end_exclusive
      and h.active_result_version = attendance_v2_sealed_results.result_version
      and h.state = 'finalized' and c.mode = 'formal'
      and c.state_version = attendance_v2_sealed_results.mode_version
  )
);

create function public.read_attendance_v2_payroll_trial_context(
  p_organization_id uuid, p_staff_id uuid, p_period_start date
) returns jsonb language sql stable security invoker set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'organizationId', g.organization_id, 'staffId', g.staff_id, 'actorId', g.actor_id,
    'periodStart', p_period_start, 'mode', c.mode, 'modeVersion', c.state_version, 'grantVersion', g.grant_version,
    'sealed', case when r.result_version is null then null else pg_catalog.jsonb_build_object(
      'headVersion', h.head_version, 'resultVersion', r.result_version
    ) end
  )
  from private.attendance_v2_payroll_trial_grants g
  join private.attendance_v2_office_controls c using (organization_id)
  left join private.attendance_v2_close_heads h
    on c.mode = 'formal' and h.organization_id = g.organization_id and h.staff_id = g.staff_id
      and h.close_kind = 'attendance' and h.state = 'finalized' and h.period_start = p_period_start
  left join private.attendance_v2_sealed_results r
    on r.organization_id = h.organization_id and r.staff_id = h.staff_id and r.close_kind = h.close_kind
      and r.period_start = h.period_start and r.period_end_exclusive = h.period_end_exclusive
      and r.result_version = h.active_result_version and r.mode_version = c.state_version
  where g.organization_id = p_organization_id and g.staff_id = p_staff_id
    and g.actor_id = (select auth.uid()) and (select auth.role()) = 'authenticated'
    and (select auth.jwt() ->> 'client_id') is null and (select private.is_session_active())
    and c.mode in ('comparison','formal')
    and p_period_start >= date '1000-01-01' and p_period_start < date '10000-01-01'
    and extract(day from p_period_start) = 1;
$$;

revoke all on function public.read_attendance_v2_payroll_trial_context(uuid,uuid,date)
  from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.read_attendance_v2_payroll_trial_context(uuid,uuid,date) to authenticated;

-- Browser landing page picker. Drive the query from the RLS-filtered grants,
-- never the regular staff list. The existing organization/staff read policies
-- still apply to the two labels; this function does not add a staff policy.
create function public.list_attendance_v2_payroll_trial_targets()
returns jsonb language sql stable security invoker set search_path = ''
as $$
  with matching as (
    select g.organization_id, g.staff_id, o.name as organization_label, s.name as staff_label
    from private.attendance_v2_payroll_trial_grants g
    join private.attendance_v2_office_controls c using (organization_id)
    join public.organizations o on o.id = g.organization_id
    join public.staffs s on s.id = g.staff_id and s.organization_id = g.organization_id
    where g.actor_id = (select auth.uid()) and (select auth.role()) = 'authenticated'
      and (select auth.jwt() ->> 'client_id') is null and (select private.is_session_active())
      and c.mode in ('comparison','formal')
      and o.deleted_at is null and s.deleted_at is null and s.archived_at is null
    order by o.name, s.name, g.organization_id, g.staff_id
    limit 201
  )
  -- Do not silently present a partial roster. Larger offices require a
  -- separately designed scoped search, not a fallback to the general list.
  select case when count(*) > 200 then null else pg_catalog.jsonb_build_object(
    'actorId', (select auth.uid()),
    'targets', coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'organizationId', organization_id, 'staffId', staff_id,
      'organizationLabel', organization_label, 'staffLabel', staff_label
    ) order by organization_label, staff_label, organization_id, staff_id), '[]'::jsonb)
  ) end
  from matching;
$$;

revoke all on function public.list_attendance_v2_payroll_trial_targets()
  from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.list_attendance_v2_payroll_trial_targets() to authenticated;
