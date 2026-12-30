-- Reviewed non-personal workplace rules (#287). Text is evidence, never
-- procedure names, selectors, identities or instructions to invoke tools.
-- Ordinary payroll selection and personal contract rates remain independent.
create table private.attendance_v2_rate_documents (
  resource_id uuid primary key, organization_id uuid not null references public.organizations,
  office_id uuid not null, document_id uuid not null, revision text not null,
  clause text not null, effective_on date not null, effective_until date not null,
  reviewed_text text not null, sample_hours integer not null check(sample_hours between 1 and 24),
  expected_head bigint not null check(expected_head>0), approved_by uuid not null references auth.users,
  approval_id uuid not null unique, recorded_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null, sequence_no bigint generated always as identity,
  unique(organization_id,office_id,document_id,revision,clause),
  check(revision ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$' and clause ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$'),
  check(length(reviewed_text)<=1000 and effective_on between date '0001-01-01' and date '9999-12-30'
    and effective_until>effective_on and effective_until<=date '9999-12-31'),
  check(isfinite(expires_at) and recorded_at<expires_at)
);
create table private.attendance_v2_rate_withdrawals (
  resource_id uuid primary key references private.attendance_v2_rate_documents,
  basis_id uuid not null unique, recorded_at timestamptz not null default clock_timestamp()
);
create table private.attendance_v2_rate_applications (
  resource_id uuid primary key references private.attendance_v2_rate_documents,
  actor_id uuid not null references auth.users, from_head bigint not null check(from_head>0),
  to_head bigint not null unique check(to_head>from_head), read_version bigint not null,
  configure_version bigint not null, recorded_at timestamptz not null default clock_timestamp()
);
alter table private.attendance_v2_rate_documents enable row level security;
alter table private.attendance_v2_rate_documents force row level security;
alter table private.attendance_v2_rate_withdrawals enable row level security;
alter table private.attendance_v2_rate_withdrawals force row level security;
alter table private.attendance_v2_rate_applications enable row level security;
alter table private.attendance_v2_rate_applications force row level security;
revoke all on private.attendance_v2_rate_documents,private.attendance_v2_rate_withdrawals,
 private.attendance_v2_rate_applications from public,anon,authenticated,service_role,mcp_import;
revoke all on sequence private.attendance_v2_rate_documents_sequence_no_seq from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_rate_documents before update or delete or truncate on private.attendance_v2_rate_documents
 for each statement execute function private.attendance_v2_privilege_immutable();
create trigger immutable_rate_withdrawals before update or delete or truncate on private.attendance_v2_rate_withdrawals
 for each statement execute function private.attendance_v2_privilege_immutable();
create trigger immutable_rate_applications before update or delete or truncate on private.attendance_v2_rate_applications
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_record_rate_activity()
returns trigger language plpgsql security invoker set search_path='' as $$
declare org uuid; act text;
begin
 if tg_table_name='attendance_v2_rate_documents' then
   org:=new.organization_id;
   -- Serialize a superseding rule with any decision in flight for this item.
   perform 1 from private.attendance_v2_setting_heads
    where (organization_id,axis,target_id,item_key)=(org,'workplace',new.office_id,'base-hourly-yen') for update;
   if not found or exists(select from private.attendance_v2_rate_documents where
    (organization_id,office_id,document_id,clause)=(org,new.office_id,new.document_id,new.clause)
    and sequence_no>=new.sequence_no) then raise check_violation;end if;
   act:='review';
 else
   select organization_id into strict org from private.attendance_v2_rate_documents
     where resource_id=new.resource_id for update;
   act:=case when tg_table_name='attendance_v2_rate_withdrawals' then 'withdraw' else 'apply' end;
 end if;
 new.recorded_at:=clock_timestamp();
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(org,auth.uid(),'attendance_v2.rate.'||act,'attendance_v2_rate_document',new.resource_id::text,'success');
 return new;
end$$;
revoke all on function private.attendance_v2_record_rate_activity() from public,anon,authenticated,service_role,mcp_import;
create trigger record_rate_document before insert on private.attendance_v2_rate_documents
 for each row execute function private.attendance_v2_record_rate_activity();
create trigger record_rate_withdrawal before insert on private.attendance_v2_rate_withdrawals
 for each row execute function private.attendance_v2_record_rate_activity();
create trigger record_rate_application before insert on private.attendance_v2_rate_applications
 for each row execute function private.attendance_v2_record_rate_activity();

-- Only an unambiguous reviewed clause in the supported unit is executable.
-- Unrecognised, mixed and incomplete statements result in a question.
create function private.attendance_v2_rate_yen(p_text text)
returns integer language sql immutable strict security invoker set search_path='' as $$
 select case when n[2]::integer between 1 and 1000000 then n[2]::integer end from
  regexp_match(btrim(p_text),'^(基本時給を|基本時給は|時給を|時給は)[[:space:]]*([1-9][0-9]{0,6})[[:space:]]*円(に変更する|に変更|とする|に改定する|に改定)?。?$') n
$$;
revoke all on function private.attendance_v2_rate_yen(text) from public,anon,authenticated,service_role,mcp_import;
-- A scalar, one-layer, complete setting only. Never infer that a missing
-- value was zero or replace siblings/fragments of a layered policy.
create function private.attendance_v2_rate_preview(d private.attendance_v2_rate_documents,p_mode bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare current_yen bigint; proposal integer; observed bigint;
begin
 select h.head_version,e.value_integer into strict observed,current_yen
 from private.attendance_v2_setting_heads h
 join private.attendance_v2_setting_versions v using(organization_id,axis,target_id,item_key,version)
 join private.attendance_v2_setting_entries e using(organization_id,axis,target_id,item_key,version)
 where (h.organization_id,h.axis,h.target_id,h.item_key,h.mode_version)=
       (d.organization_id,'workplace',d.office_id,'base-hourly-yen',p_mode)
   and (v.covered_from,v.covered_until,v.value_kind,v.allowed_layers,v.expected_candidates,v.expected_priorities,v.sealed)
       =(d.effective_on,d.effective_until,'integer',array['workplace'],1,0,true)
   and (e.layer,e.effective_from,e.effective_until,e.behavior)=('workplace',d.effective_on,d.effective_until,'set')
   and e.value_integer between 1 and 1000000 for share of h;
 if d.expires_at<=clock_timestamp() or d.recorded_at>clock_timestamp()
   or exists(select from private.attendance_v2_rate_withdrawals where resource_id=d.resource_id)
   or exists(select from private.attendance_v2_rate_applications where resource_id=d.resource_id)
   or exists(select from private.attendance_v2_rate_documents where
     (organization_id,office_id,document_id,clause)=(d.organization_id,d.office_id,d.document_id,d.clause)
     and sequence_no>d.sequence_no) then return null;end if;
 proposal:=private.attendance_v2_rate_yen(d.reviewed_text);
 return jsonb_build_object('status',case when proposal is null then 'clarify'
   when observed<>d.expected_head then 'reconfirm' else 'preview' end,
   'clause',d.clause,'documentRevision',d.revision,'settingsVersion',observed,
   'effectiveOn',d.effective_on,'currentYen',current_yen,'proposedYen',proposal,
   'trialYen',proposal*d.sample_hours);
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_rate_preview(private.attendance_v2_rate_documents,bigint)
 from public,anon,authenticated,service_role,mcp_import;
-- Narrower than the browser. Only current, direct, independently confirmed
-- office read grants are eligible, and #286 still checks personal opt-in.
create function private.attendance_v2_connector_rate(
 p_org uuid,p_actor uuid,p_resource uuid,p_mode bigint,p_grant bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_rate_documents%rowtype;
 g private.attendance_v2_privilege_events%rowtype; issuer private.attendance_v2_privilege_events%rowtype;
 v_time timestamptz; response jsonb;
begin
 if auth.role() is distinct from 'mcp_import' or p_actor is distinct from auth.uid()
   or private.is_mcp_oauth_active() is not true or current_setting('transaction_isolation')<>'read committed'
   then return null;end if;
 select * into strict d from private.attendance_v2_rate_documents
  where (organization_id,resource_id)=(p_org,p_resource) for share;
 perform 1 from private.attendance_v2_identity_employers h
   join private.attendance_v2_privilege_events e on e.employer_id=h.employer_id
   join private.attendance_v2_office_controls c on c.organization_id=e.organization_id
   join private.attendance_v2_privilege_bindings b on b.version=e.binding_version
   join private.attendance_v2_office_grant_sources s on s.case_id=e.decision_id
   join private.attendance_v2_office_grant_confirmations k on (k.case_id,k.source_id,k.source_version)=(s.case_id,s.source_id,s.version)
  where (e.version,e.organization_id,e.holder_actor_id,e.operation,e.kind,e.relation,c.mode,c.state_version)
    =(p_grant,p_org,p_actor,'read-office-settings','grant','office','formal',p_mode)
   and (b.organization_id,b.employer_id,b.office_id,b.binding_kind)=(p_org,h.employer_id,d.office_id,'office-settings')
   and b.valid_from<=d.effective_on and b.valid_until>=d.effective_until
   and e.scope_from<=d.effective_on and e.scope_until>=d.effective_until
  for share of h,c,s;
 if not found then return null;end if;
 response:=private.attendance_v2_rate_preview(d,p_mode);
 v_time:=clock_timestamp();
 g:=private.attendance_v2_privilege_current_event(p_grant,v_time);
 issuer:=private.attendance_v2_privilege_current_event(g.basis_version,v_time);
 if g.version is null or issuer.kind is distinct from 'responsible'
   or exists(select from private.attendance_v2_office_grant_source_withdrawals w
    join private.attendance_v2_office_grant_sources s using(source_id) where s.case_id=g.decision_id)
   or private.attendance_v2_privilege_binding_is_current(g.binding_version,v_time) is not true
   or private.attendance_v2_privilege_bootstrap_assignment(p_org,g.employer_id,g.holder_staff_id,p_actor,v_time,false) is null
   or private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,
     g.holder_person_id,g.holder_account_version,g.holder_authority_version,g.holder_incident_version,v_time) is not true
   or private.attendance_v2_privilege_actor_is_current(issuer.employer_id,issuer.holder_staff_id,issuer.holder_actor_id,
     issuer.holder_person_id,issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version,v_time) is not true
   or d.expires_at<=v_time then return null;end if;
 return response;
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_connector_rate(uuid,uuid,uuid,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;
-- Only a browser user can accept one or more reviewed changes. The client
-- supplies references and revision pins, never a rate, trial or target.
create function public.review_attendance_v2_rate_documents(
 p_org uuid,p_resources uuid[],p_heads bigint[],p_pins text[],p_action text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare d private.attendance_v2_rate_documents%rowtype; r jsonb; w jsonb; v jsonb;
 result jsonb:='[]'::jsonb; changed uuid[]:='{}'; mode bigint;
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
