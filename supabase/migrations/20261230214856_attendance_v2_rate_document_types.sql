-- #287. Keep the list of updated source documents strongly typed.
create or replace function public.review_attendance_v2_rate_documents(
 p_org uuid,p_resources uuid[],p_heads bigint[],p_pins text[],p_action text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare d private.attendance_v2_rate_documents%rowtype; r jsonb; w jsonb; v jsonb;
 result jsonb:='[]'::jsonb; changed uuid[]:=array[]::uuid[]; mode bigint;
 src private.attendance_v2_setting_versions%rowtype; fresh bigint; submitted bigint; i integer; pin text;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt() ? 'client_id'
   or current_setting('transaction_isolation')<>'read committed' or private.is_session_active() is not true
   or p_action is null or p_action not in ('list','apply') or p_resources is null or p_heads is null or p_pins is null
   or (p_action='list' and (cardinality(p_resources)<>0 or cardinality(p_heads)<>0 or cardinality(p_pins)<>0))
   or (p_action='apply' and (cardinality(p_resources) not between 1 and 20
    or cardinality(p_heads)<>cardinality(p_resources) or cardinality(p_pins)<>cardinality(p_resources) or array_ndims(p_pins)<>1 or array_lower(p_pins,1)<>1 or array_ndims(p_resources)<>1 or array_ndims(p_heads)<>1
    or array_lower(p_resources,1)<>1 or array_lower(p_heads,1)<>1 or array_position(p_heads,null) is not null
    or (select count(distinct id) from unnest(p_resources) id)<>cardinality(p_resources)))
   then return null;end if;
 select state_version into strict mode from private.attendance_v2_office_controls
   where organization_id=p_org and attendance_v2_office_controls.mode='formal' for share;
 perform 1 from public.profiles where id=auth.uid() and deleted_at is null and last_organization_id=p_org for share;
 if not found then return null;end if;
 for d in select doc.* from private.attendance_v2_rate_documents doc
   where doc.organization_id=p_org and (p_action='list' or doc.resource_id=any(p_resources))
     and doc.expires_at>clock_timestamp()
     and exists(select 1 from private.attendance_v2_privilege_events e
       join private.attendance_v2_privilege_bindings b on b.version=e.binding_version
       where (e.organization_id,e.holder_actor_id,e.operation,b.office_id)=(p_org,auth.uid(),'read-office-settings',doc.office_id))
   order by doc.office_id,doc.resource_id for share of doc
 loop
   r:=private.authorize_attendance_v2_office_settings_current(p_org,d.office_id,'read-office-settings',
     d.effective_on,d.effective_until);
   if r is null then continue;end if;
   if p_action='apply' then
     perform 1 from private.attendance_v2_setting_heads
       where (organization_id,axis,target_id,item_key)=(p_org,'workplace',d.office_id,'base-hourly-yen') for update;
     if not found then raise no_data_found;end if;
   end if;
   v:=private.attendance_v2_rate_preview(d,mode);
   if v is null then continue;end if;
   w:=private.authorize_attendance_v2_office_settings_current(p_org,d.office_id,'configure-office-settings',
     d.effective_on,d.effective_until);
   if w->>'employerId' is distinct from r->>'employerId' or d.approved_by=auth.uid()
      or exists(select from private.attendance_v2_identity_revisions a
       join private.attendance_v2_identity_staff s on (s.employer_id,s.staff_id)=(a.employer_id,a.staff_id)
       join private.attendance_v2_privilege_events e on (e.employer_id,e.holder_person_id)=(s.employer_id,s.person_id)
       where e.version=(w->>'grantVersion')::bigint and a.kind='account' and a.actor_id=d.approved_by)
     then w:=null;end if;
   pin:=private.attendance_v2_month_close_hash(jsonb_build_array(
     auth.jwt()->>'session_id',r,w,d.resource_id,d.approval_id,v));
   if p_action='list' then
     result:=result||jsonb_build_array(v||jsonb_build_object('resource',d.resource_id,'document',d.document_id,
       'office',d.office_id,'sampleHours',d.sample_hours,'until',d.effective_until,
       'pin',pin,'canApply',w is not null and v->>'status'='preview' and v->'proposedYen'<>v->'currentYen'));
     continue;
   end if;
   i:=array_position(p_resources,d.resource_id);
   if w is null or pin is distinct from p_pins[i] or v->>'status'<>'preview' or v->'proposedYen'=v->'currentYen'
     or (v->>'settingsVersion')::bigint is distinct from p_heads[i]
     or d.office_id=any(changed) then raise no_data_found;end if;
   select vs.* into strict src from private.attendance_v2_setting_versions vs
     join private.attendance_v2_setting_heads h using(organization_id,axis,target_id,item_key,version)
     where h.organization_id=p_org and h.axis='workplace' and h.target_id=d.office_id
       and h.item_key='base-hourly-yen' and h.head_version=p_heads[i];
   insert into private.attendance_v2_setting_versions(organization_id,axis,target_id,item_key,covered_from,covered_until,
     rule_version,context_version,value_kind,allowed_layers,expected_candidates,expected_priorities)
   values(p_org,src.axis,src.target_id,src.item_key,src.covered_from,src.covered_until,
     d.resource_id,src.context_version,'integer',src.allowed_layers,1,0) returning version into strict fresh;
   insert into private.attendance_v2_setting_entries(organization_id,axis,target_id,item_key,version,revision_id,
     layer,source_id,effective_from,effective_until,behavior,value_integer)
   values(p_org,src.axis,src.target_id,src.item_key,fresh,d.resource_id,'workplace',d.document_id,
     src.covered_from,src.covered_until,'set',(v->>'proposedYen')::bigint);
   update private.attendance_v2_setting_versions set sealed=true where organization_id=p_org and axis=src.axis
     and target_id=src.target_id and item_key=src.item_key and version=fresh and not sealed;
   if not found then raise no_data_found;end if;
   update private.attendance_v2_setting_heads set version=fresh
     where organization_id=p_org and axis=src.axis and target_id=src.target_id and item_key=src.item_key
       and head_version=p_heads[i] and mode_version=mode returning head_version into strict submitted;
   if private.authorize_attendance_v2_office_settings_current(p_org,d.office_id,'read-office-settings',
     d.effective_on,d.effective_until) is distinct from r
    or private.authorize_attendance_v2_office_settings_current(p_org,d.office_id,'configure-office-settings',
     d.effective_on,d.effective_until) is distinct from w
    or d.expires_at<=clock_timestamp() then raise no_data_found;end if;
   insert into private.attendance_v2_rate_applications(resource_id,actor_id,from_head,to_head,read_version,configure_version)
    values(d.resource_id,auth.uid(),p_heads[i],submitted,(r->>'grantVersion')::bigint,(w->>'grantVersion')::bigint);
   changed:=array_append(changed,d.office_id);
 end loop;
 if private.is_session_active() is not true then raise no_data_found;end if;
 if p_action='list' then return result;end if;
 if cardinality(changed)<>cardinality(p_resources) then raise no_data_found;end if;
 return jsonb_build_object('state','applied','count',cardinality(changed));
exception when no_data_found or too_many_rows or unique_violation or check_violation or data_exception then
 -- The exception block rolls the entire batch back, including any receipts.
 return null;
end$$;
revoke all on function public.review_attendance_v2_rate_documents(uuid,uuid[],bigint[],text[],text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.review_attendance_v2_rate_documents(uuid,uuid[],bigint[],text[],text) to authenticated;
