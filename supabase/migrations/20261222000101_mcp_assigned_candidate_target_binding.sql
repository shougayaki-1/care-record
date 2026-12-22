-- #314: Private, unconnected evidence check. Do not call it from any existing
-- candidate RPC or use its result to authorize a write. The binding must come
-- from a server-owned confirmation, never the tool's request parameters.
create function private.check_mcp_assigned_candidate_target(
  p_organization_id uuid,
  p_client_id uuid,
  p_shift_id uuid,
  p_bound_actor_id uuid,
  p_bound_oauth_client_id uuid,
  p_bound_oauth_session_id uuid,
  p_bound_shift_snapshot bytea
) returns boolean
language plpgsql volatile security invoker
set search_path = ''
as $$
declare v_matches boolean;
begin
  if p_organization_id is null or p_client_id is null or p_shift_id is null
    or p_bound_actor_id is null or p_bound_oauth_client_id is null or p_bound_oauth_session_id is null
    or octet_length(p_bound_shift_snapshot) is distinct from 32
    or auth.uid() is distinct from p_bound_actor_id
    or auth.role() is distinct from 'mcp_import'
    or (auth.jwt()->>'client_id') is distinct from p_bound_oauth_client_id::text
    or (auth.jwt()->>'session_id') is distinct from p_bound_oauth_session_id::text
    or private.is_mcp_oauth_active() is distinct from true then
    return false;
  end if;

  -- Read the present target/permission context together. Existing shift-read
  -- access is necessary but not sufficient: candidate create must still be
  -- assigned and scoped to this same live client, independently of the shift.
  select exists(
    select 1
    from public.organizations o
    join public.clients c on c.organization_id = o.id and c.id = p_client_id
    join public.shifts s on s.organization_id = o.id and s.client_id = c.id and s.id = p_shift_id
    where o.id = p_organization_id and o.deleted_at is null
      and c.deleted_at is null and s.deleted_at is null and s.status = 'published'
      and s.end_at > s.start_at
      and private.is_org_member(o.id)
      and private.get_member_record_action_scope(o.id, p_bound_actor_id, 'create') = 'assigned'
      and private.can_record_action_for_client(o.id, c.id, 'create')
      and private.can_access_shift_row(s.id, o.id, c.id, s.deleted_at)
      and exists (select 1 from private.mcp_import_controls i where i.organization_id = o.id and i.enabled)
      and exists (select 1 from private.mcp_shift_read_controls r where r.organization_id = o.id and r.enabled)
      -- The existing snapshot includes shift and child staff/segment rows.
      and private.mcp_shift_change_snapshot(o.id, s.id) = p_bound_shift_snapshot
  ) into v_matches;

  return v_matches and private.is_mcp_oauth_active() is true;
end;
$$;

revoke all on function private.check_mcp_assigned_candidate_target(uuid, uuid, uuid, uuid, uuid, uuid, bytea)
  from public, anon, authenticated, service_role, mcp_import;
