-- #285 / #281 §9. Independent V2 controls and explicit self-read grants.
-- No records are seeded and no grant/control writer is exposed. Existing V1
-- permissions or role names never imply a V2 capability.
-- A shared allocation source survives row deletion and re-creation. Values are
-- opaque freshness tokens within this DB lineage, not per-actor counters.
create sequence private.attendance_v2_gate_version as bigint
  minvalue 1 maxvalue 9007199254740991 start with 1 increment by 1 cache 1 no cycle;
revoke all on sequence private.attendance_v2_gate_version
  from public, anon, authenticated, service_role, mcp_import;

create table private.attendance_v2_office_controls (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  mode text not null default 'off'
    check (mode in ('off','comparison','formal','normal-stop','emergency-stop')),
  state_version bigint not null
    check (state_version between 1 and 9007199254740991)
);

create table private.attendance_v2_self_read_grants (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  membership_id uuid not null references public.organization_members(id) on delete cascade,
  staff_id uuid not null references public.staffs(id) on delete cascade,
  grant_version bigint not null
    check (grant_version between 1 and 9007199254740991),
  revoked_at timestamptz,
  primary key (organization_id, actor_id)
);

-- Ignore caller-supplied epochs on both write paths. There is currently no
-- application writer, and untrusted roles have neither write nor sequence ACLs.
create function private.assign_attendance_v2_control_version()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  new.state_version := pg_catalog.nextval('private.attendance_v2_gate_version'::regclass);
  return new;
end;
$$;
create function private.assign_attendance_v2_grant_version()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  new.grant_version := pg_catalog.nextval('private.attendance_v2_gate_version'::regclass);
  return new;
end;
$$;

revoke all on function private.assign_attendance_v2_control_version(), private.assign_attendance_v2_grant_version()
  from public, anon, authenticated, service_role, mcp_import;

create trigger attendance_v2_office_controls_revision
  before insert or update on private.attendance_v2_office_controls
  for each row execute function private.assign_attendance_v2_control_version();
create trigger attendance_v2_self_read_grants_revision
  before insert or update on private.attendance_v2_self_read_grants
  for each row execute function private.assign_attendance_v2_grant_version();

alter table private.attendance_v2_office_controls enable row level security;
alter table private.attendance_v2_office_controls force row level security;
alter table private.attendance_v2_self_read_grants enable row level security;
alter table private.attendance_v2_self_read_grants force row level security;

revoke all on table private.attendance_v2_office_controls, private.attendance_v2_self_read_grants
  from public, anon, authenticated, service_role, mcp_import;
-- These private tables are not Data API endpoints. Invoker reads use column ACLs
-- and RLS even inside the one public RPC; no extra definer/bypass is introduced.
grant select (organization_id, mode, state_version)
  on private.attendance_v2_office_controls to authenticated;
grant select (organization_id, actor_id, staff_id, grant_version)
  on private.attendance_v2_self_read_grants to authenticated;

create policy attendance_v2_read_own_unrevoked_grant
on private.attendance_v2_self_read_grants for select to authenticated
using (
  actor_id = (select auth.uid())
  and (select auth.role()) = 'authenticated'
  and (select auth.jwt() ->> 'client_id') is null
  and (select private.is_session_active())
  and revoked_at is null
  and exists (
    select 1 from public.organizations o
    where o.id = attendance_v2_self_read_grants.organization_id and o.deleted_at is null
  )
  and exists (
    select 1 from public.organization_members m
    where m.id = attendance_v2_self_read_grants.membership_id
      and m.organization_id = attendance_v2_self_read_grants.organization_id
      and m.user_id = attendance_v2_self_read_grants.actor_id
  )
  and exists (
    select 1 from public.staffs s
    where s.id = attendance_v2_self_read_grants.staff_id
      and s.organization_id = attendance_v2_self_read_grants.organization_id
      and s.user_id = attendance_v2_self_read_grants.actor_id
      and s.deleted_at is null and s.archived_at is null
  )
);

create policy attendance_v2_read_own_office_control
on private.attendance_v2_office_controls for select to authenticated
using (
  exists (
    select 1 from private.attendance_v2_self_read_grants g
    where g.organization_id = attendance_v2_office_controls.organization_id
      and g.actor_id = (select auth.uid())
  )
);

-- One statement/snapshot for current actor, scope, membership, active staff,
-- grant and mode. The result is admission context only, not a V2 data row.
create function public.read_attendance_v2_self_context(p_organization_id uuid, p_projection text)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'organizationId', c.organization_id, 'actorId', g.actor_id, 'staffId', g.staff_id,
    'projection', p_projection, 'mode', c.mode,
    'modeVersion', c.state_version, 'grantVersion', g.grant_version
  )
  from private.attendance_v2_office_controls c
  join private.attendance_v2_self_read_grants g using (organization_id)
  where p_organization_id = c.organization_id
    and g.actor_id = (select auth.uid())
    and (select auth.role()) = 'authenticated'
    and (select auth.jwt() ->> 'client_id') is null
    and (select private.is_session_active())
    and (
      (c.mode = 'comparison' and p_projection = 'comparison')
      or (c.mode = 'formal' and p_projection in ('current','historical','comparison'))
      or (c.mode = 'normal-stop' and p_projection = 'historical')
    );
$$;

revoke all on function public.read_attendance_v2_self_context(uuid,text)
  from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.read_attendance_v2_self_context(uuid,text) to authenticated;
