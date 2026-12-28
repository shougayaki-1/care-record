-- #155 / #701. The internalWork.view scopes and the statistics grant
-- remain permissive. Require an active session for every SELECT route.
set local lock_timeout = '5s';

do $policy$
begin
  if not exists (
    select from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'internal_work_records'
      and policyname = 'Require active server session'
  ) then
    create policy "Require active server session" on public.internal_work_records
      as restrictive for select to authenticated
      using ((select private.is_session_active()));
  end if;

  -- Preserve a matching policy. Never silently replace a different guard.
  if not exists (
    select from pg_catalog.pg_policies p
    join pg_catalog.pg_policies reference using (schemaname, policyname)
    where p.schemaname = 'public' and p.tablename = 'internal_work_records'
      and p.policyname = 'Require active server session'
      and p.permissive = 'RESTRICTIVE' and p.cmd = 'SELECT'
      and p.roles = array['authenticated']::name[]
      and reference.tablename = 'reports' and p.qual = reference.qual
  ) then
    raise exception 'unexpected_internal_work_session_policy';
  end if;
end
$policy$;

-- Retain the existing write implementations, including ownership, edit scope,
-- revision ordering and discard semantics. Only the checked entry points below
-- can call them. The helpers no longer run with elevated permissions themselves.
alter function public.save_report_autosave_authorized(uuid,uuid,uuid,uuid,bigint,bigint,jsonb) set schema private;
alter function public.discard_report_autosave_authorized(uuid,uuid) set schema private;
alter function private.save_report_autosave_authorized(uuid,uuid,uuid,uuid,bigint,bigint,jsonb) security invoker;
alter function private.discard_report_autosave_authorized(uuid,uuid) security invoker;

create function public.save_report_autosave_authorized(
  p_organization_id uuid, p_client_id uuid, p_report_id uuid, p_draft_key uuid,
  p_base_content_revision bigint, p_autosave_revision bigint, p_payload jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if private.is_session_active() is not true then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  return private.save_report_autosave_authorized(
    p_organization_id, p_client_id, p_report_id, p_draft_key,
    p_base_content_revision, p_autosave_revision, p_payload
  );
end;
$$;

create function public.discard_report_autosave_authorized(p_organization_id uuid, p_draft_key uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if private.is_session_active() is not true then
    raise exception 'permission_denied' using errcode = '42501';
  end if;
  perform private.discard_report_autosave_authorized(p_organization_id, p_draft_key);
end;
$$;

-- Check the session before looking for a draft, including a missing key.
-- Keep the public response shape and the existing per-client edit check.
create or replace function public.load_report_autosave_authorized(p_organization_id uuid, p_draft_key uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  draft public.report_autosaves%rowtype;
begin
  if private.is_session_active() is not true then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  select a.* into draft
  from public.report_autosaves a
  where a.editor_user_id = auth.uid() and a.organization_id = p_organization_id
    and a.draft_key = p_draft_key and a.expires_at > now();
  if not found then
    return null;
  end if;
  if private.can_record_action_for_client(p_organization_id, draft.client_id, 'edit') is not true then
    raise exception 'permission_denied' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'client_id', draft.client_id, 'report_id', draft.report_id,
    'base_content_revision', draft.base_content_revision,
    'autosave_revision', draft.autosave_revision,
    'updated_at', draft.updated_at, 'payload', draft.payload
  );
end;
$$;

-- CREATE OR REPLACE preserves the read function's ACL. For the two new
-- entry points, remove default grants and retain only prior execution rights.
revoke all on function
  public.save_report_autosave_authorized(uuid,uuid,uuid,uuid,bigint,bigint,jsonb),
  public.discard_report_autosave_authorized(uuid,uuid)
from public, anon, authenticated, service_role, mcp_import;

do $grants$
declare
  signature text;
  caller text;
begin
  foreach signature in array array[
    'save_report_autosave_authorized(uuid,uuid,uuid,uuid,bigint,bigint,jsonb)',
    'discard_report_autosave_authorized(uuid,uuid)'
  ] loop
    foreach caller in array array['authenticated', 'service_role'] loop
      if has_function_privilege(caller, 'private.' || signature, 'EXECUTE') then
        execute format('grant execute on function public.%s to %I', signature, caller);
      end if;
    end loop;
  end loop;
end
$grants$;

revoke all on function
  private.save_report_autosave_authorized(uuid,uuid,uuid,uuid,bigint,bigint,jsonb),
  private.discard_report_autosave_authorized(uuid,uuid)
from public, anon, authenticated, service_role, mcp_import;

notify pgrst, 'reload schema';
