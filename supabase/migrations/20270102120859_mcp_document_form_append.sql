-- #855: authenticated Web-only selection of document-derived new questions.
-- Use the exact existing per-client save and its serialization lock; reject
-- outdated previews and never delete/relabel/re-ID an existing question.
create function public.append_client_form_candidate_authorized(
  p_org uuid, p_client uuid, p_expected jsonb, p_append jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_current jsonb; v_base jsonb; v_next jsonb;
begin
  if private.is_session_active_at_write() is distinct from true or not private.is_org_member(p_org)
    or not private.has_management_permission(p_org,auth.uid(),'clients') then
    raise exception 'permission_denied' using errcode='42501';
  end if;
  if not exists(select 1 from public.clients where id=p_client and organization_id=p_org and deleted_at is null) then
    raise exception 'permission_denied' using errcode='42501';
  end if;
  if jsonb_typeof(p_append) is distinct from 'array' or jsonb_array_length(p_append) not between 1 and 100 then
    raise exception 'invalid_form_candidate' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client::text,0));
  select (select schema from public.form_templates where client_id=p_client) into v_current;
  if v_current is distinct from nullif(p_expected,'null'::jsonb) then
    raise exception 'form_changed' using errcode='CR409';
  end if;
  v_base := coalesce(v_current,private.mcp_record_edit_default_schema());
  if jsonb_typeof(v_base) is distinct from 'array' then
    raise exception 'invalid_form_candidate' using errcode='22023';
  end if;
  v_next:=v_base||p_append;
  if jsonb_array_length(v_next)>200 or octet_length(v_next::text)>1000000
    or exists(select 1 from jsonb_array_elements(p_append) f where jsonb_typeof(f) is distinct from 'object'
      or coalesce(f->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(f->'label') is distinct from 'string' or btrim(f->>'label')=''
      or char_length(f->>'label')>200
      or coalesce(f->>'type','') not in ('text','number','checkbox','time','select','section','multicheckbox')
      or jsonb_typeof(f->'required') is distinct from 'boolean')
    or (select count(distinct f->>'id') from jsonb_array_elements(v_next) f)<>jsonb_array_length(v_next) then
    raise exception 'invalid_form_candidate' using errcode='22023';
  end if;
  perform public.upsert_client_form_authorized(p_org,p_client,v_next);
  if private.is_session_active_at_write() is distinct from true or not private.has_management_permission(p_org,auth.uid(),'clients') then
    raise exception 'permission_denied' using errcode='42501';
  end if;
  return v_next;
end $$;
revoke all on function public.append_client_form_candidate_authorized(uuid,uuid,jsonb,jsonb) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.append_client_form_candidate_authorized(uuid,uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
