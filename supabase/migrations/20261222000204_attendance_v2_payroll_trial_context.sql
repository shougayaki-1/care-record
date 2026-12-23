-- #304: explicit browser-only, staff-scoped payroll simulation admission.
-- No rows, grant writers, V1 fallbacks, or reads of payroll/attendance closing.
-- This Boolean gate is not a data permission or a formal freshness receipt.
create table private.attendance_v2_payroll_trial_grants (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  membership_id uuid not null references public.organization_members(id) on delete cascade,
  staff_id uuid not null references public.staffs(id) on delete cascade,
  revoked_at timestamptz,
  primary key (organization_id, actor_id, staff_id)
);

alter table private.attendance_v2_payroll_trial_grants enable row level security;
alter table private.attendance_v2_payroll_trial_grants force row level security;
revoke all on table private.attendance_v2_payroll_trial_grants from public, anon, authenticated, service_role, mcp_import;
grant select (organization_id, actor_id, staff_id)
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

-- Exact scope only, without any payroll/attendance result or shared revision
-- projection. A draft trial month is a UI assumption and does not reach SQL.
create function public.can_attendance_v2_payroll_trial(p_organization_id uuid, p_staff_id uuid)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select exists (
    select 1
    from private.attendance_v2_payroll_trial_grants g
    join private.attendance_v2_office_controls c using (organization_id)
    where g.organization_id = p_organization_id and g.staff_id = p_staff_id
      and g.actor_id = (select auth.uid()) and (select auth.role()) = 'authenticated'
      and (select auth.jwt() ->> 'client_id') is null and (select private.is_session_active())
      and c.mode in ('comparison','formal')
  );
$$;

revoke all on function public.can_attendance_v2_payroll_trial(uuid,uuid)
  from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.can_attendance_v2_payroll_trial(uuid,uuid) to authenticated;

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
