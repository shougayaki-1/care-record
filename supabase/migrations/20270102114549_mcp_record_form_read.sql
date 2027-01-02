-- #852: read only the selected client's ordinary record form. This does not
-- grant any report creation/edit/submit operation or alter the Web form.
create function public.get_mcp_record_form(p_org uuid, p_client uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_result jsonb;
begin
  perform private.assert_mcp_record_read(p_org);
  -- In addition to the existing external AI read consent, require the normal
  -- record view and create permissions for precisely the selected client.
  select jsonb_build_object('client_id', c.id, 'schema', (select f.schema from public.form_templates f where f.client_id=c.id))
    into v_result
    from public.clients c
    where c.id=p_client and c.organization_id=p_org and c.deleted_at is null
      and private.can_access_client(c.id)
      and private.can_record_action_for_client(p_org,c.id,'view')
      and private.can_record_action_for_client(p_org,c.id,'create');
  if v_result is null or not private.is_mcp_oauth_active() then
    raise exception 'mcp_record_form_unavailable' using errcode='42501';
  end if;
  if v_result->'schema' <> 'null'::jsonb and (
     jsonb_typeof(v_result->'schema') <> 'array' or octet_length((v_result->'schema')::text) > 1000000
  ) then raise exception 'mcp_record_form_unavailable' using errcode='42501'; end if;
  insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome,details)
    values(p_org,auth.uid(),auth.jwt()->>'session_id','form_template.view','client',p_client::text,'success',jsonb_build_object('source','mcp_record_form'));
  return v_result;
end $$;
revoke all on function public.get_mcp_record_form(uuid,uuid) from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.get_mcp_record_form(uuid,uuid) to mcp_import;
notify pgrst, 'reload schema';
