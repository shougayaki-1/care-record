-- #855: authenticated Web-only selection of document-derived new questions.
-- Use the exact existing per-client save and its serialization lock; reject
-- outdated previews and never delete/relabel/re-ID an existing question.
create function public.append_client_form_candidate_authorized(
  p_org uuid, p_client uuid, p_expected jsonb, p_append jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_current jsonb; v_base jsonb; v_next jsonb;
  v_field jsonb; v_order bigint; v_clean text; v_key text; v_count integer;
  v_counts jsonb:='{}'::jsonb; v_tags text[]:=array[]::text[];
  -- ECMAScript trim whitespace, rather than collapsing or translating
  -- arbitrary spaces inside a label. Same cleaning as templateHelper.
  v_trim text:=chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(32)||chr(160)||chr(5760)
    ||chr(8192)||chr(8193)||chr(8194)||chr(8195)||chr(8196)||chr(8197)||chr(8198)||chr(8199)||chr(8200)||chr(8201)||chr(8202)
    ||chr(8232)||chr(8233)||chr(8239)||chr(8287)||chr(12288)||chr(65279);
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
  -- Protect readable export tags under the same transaction lock, including
  -- duplicate-label suffixes and legacy persisted _detail keys. Reject
  -- ambiguous existing maps instead of rewriting the old form.
  for v_field,v_order in select x.field,x.ord from jsonb_array_elements(v_next) with ordinality x(field,ord) loop
    if jsonb_typeof(v_field->'label') is distinct from 'string' then raise exception 'invalid_form_candidate' using errcode='22023'; end if;
    v_clean:=btrim(translate(v_field->>'label','{}[].●■▼《》【】',''),v_trim);
    if v_clean='' then v_clean:='項目'; end if;
    -- The historical JS key mapping uses a plain object; reject its
    -- prototype names rather than guessing their legacy output.
    if v_clean in ('__proto__','constructor','prototype','toString','valueOf','hasOwnProperty','isPrototypeOf','propertyIsEnumerable','toLocaleString','__defineGetter__','__defineSetter__','__lookupGetter__','__lookupSetter__')
       or v_field->>'id'='__proto__' then raise exception 'form_tag_conflict' using errcode='22023'; end if;
    v_count:=coalesce((v_counts->>v_clean)::integer,0)+1;
    v_counts:=jsonb_set(v_counts,array[v_clean],to_jsonb(v_count),true);
    v_key:=case when v_count=1 then v_clean else v_clean||'_'||v_count::text end;
    if v_key=any(v_tags) or (v_key||'_詳細')=any(v_tags)
      or (v_order>jsonb_array_length(v_base) and (
        v_count<>1 or v_key in ('service_time','travel_time','round_trip_distance_km','travel_cost_yen','travel_expenses','_helpers','date','service_date','start_at','end_at','client_id','staff_id','helper_id','client_name','helper_names','actual_staffs','actual_service_type_id','shift_id','segment_id','status','current_version')
      )) then raise exception 'form_tag_conflict' using errcode='22023'; end if;
    v_tags:=array_append(array_append(v_tags,v_key),v_key||'_詳細');
  end loop;
  perform public.upsert_client_form_authorized(p_org,p_client,v_next);
  if private.is_session_active_at_write() is distinct from true or not private.has_management_permission(p_org,auth.uid(),'clients') then
    raise exception 'permission_denied' using errcode='42501';
  end if;
  -- Keep the existing form_update event in the same transaction as the
  -- formal save. Audit chain/append-only protection belongs to audit_events;
  -- never record document text, question labels, values or the full schema.
  insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome,details)
    values(p_org,auth.uid(),auth.jwt()->>'session_id','client.form_update','client',p_client::text,'success',
      jsonb_build_object('itemCount',jsonb_array_length(v_next),'source','document_candidate'));
  return v_next;
end $$;
revoke all on function public.append_client_form_candidate_authorized(uuid,uuid,jsonb,jsonb) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.append_client_form_candidate_authorized(uuid,uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
