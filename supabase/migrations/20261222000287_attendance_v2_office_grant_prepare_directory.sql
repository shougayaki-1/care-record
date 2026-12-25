-- #510: read-only discovery for the existing #210 grant preparation RPC.
-- No authority, approval, protected source or new grant is generated here.
create function private.attendance_v2_office_grant_prepare_scope(p_org uuid,p_office uuid,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype;b private.attendance_v2_privilege_bindings%rowtype;
 r jsonb; v_label text; v_from date; v_until date;v_mode bigint;
begin
 g:=private.attendance_v2_office_grant_issuer(p_org,p_office,auth.uid(),p_at);
 select q.state_version into v_mode from private.attendance_v2_office_controls q where q.organization_id=p_org and q.mode='formal';
 if g.version is null or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),p_at)
  or v_mode is null
  or private.attendance_v2_privilege_bootstrap_assignment(p_org,g.employer_id,g.holder_staff_id,auth.uid(),p_at,false) is null then return null;end if;
 r:=private.attendance_v2_office_grant_reviewer(p_org,g.employer_id,p_at);
 if r is null or r->>'actorId'=auth.uid()::text or r->'identity'->>'personId'=g.holder_person_id::text
  or not private.attendance_v2_ordinary_active_member(p_org,(r->>'actorId')::uuid,p_at)
  or private.attendance_v2_privilege_bootstrap_assignment(p_org,g.employer_id,(r->>'staffId')::uuid,(r->>'actorId')::uuid,p_at,false) is null
 then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings q where q.version=g.binding_version;
 v_label:=private.attendance_v2_ordinary_office_label(p_org,g.employer_id,p_office,g.version);
 v_from:=greatest((p_at at time zone 'Asia/Tokyo')::date,b.valid_from,g.valid_from);
 v_until:=least(b.valid_until,g.valid_until);
 if v_label is null or v_from>=v_until or not pg_catalog.isfinite(v_from) or not pg_catalog.isfinite(v_until) then return null;end if;
 return pg_catalog.jsonb_build_object('officeId',p_office,'officeLabel',v_label,'issuerVersion',g.version,'bindingVersion',b.version,
  'modeVersion',v_mode,'employer',g.employer_id,'issuerPerson',g.holder_person_id,'reviewer',r,'minFrom',v_from,'maxUntil',v_until);
exception when data_exception or no_data_found then return null;
end $$;

-- Only current canonical worker/account/assignment in the designated
-- employer and selected workspace. Do not resolve duplicate labels by name.
create function private.attendance_v2_office_grant_prepare_target(p_org uuid,p_scope jsonb,p_staff uuid,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_actor uuid;v_n bigint;v_employer uuid:=(p_scope->>'employer')::uuid;
 v_pin jsonb;v_assignment bigint;v_label text;
begin
 if p_scope is null or p_staff is null then return null;end if;
 select count(*),(array_agg(r.actor_id))[1] into v_n,v_actor
 from private.attendance_v2_identity_live_revisions(v_employer,p_staff,p_at) r where r.kind='account'
  and r.effective_from<=(p_at at time zone 'Asia/Tokyo')::date and (r.effective_until is null or r.effective_until>(p_at at time zone 'Asia/Tokyo')::date);
 if v_n<>1 or v_actor is null or v_actor=auth.uid() or v_actor::text=p_scope->'reviewer'->>'actorId'
  or not private.attendance_v2_ordinary_active_member(p_org,v_actor,p_at) then return null;end if;
 v_pin:=private.resolve_attendance_v2_identity_person_at(v_employer,p_staff,v_actor,p_at);
 if v_pin is null or v_pin->>'personId' in (p_scope->>'issuerPerson',p_scope->'reviewer'->'identity'->>'personId') then return null;end if;
 v_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org,v_employer,p_staff,v_actor,p_at,false);
 if v_assignment is null then return null;end if;
 v_label:=private.attendance_v2_ordinary_staff_label(p_org,v_employer,p_staff,v_assignment,v_actor,p_at,false);
 if v_label is null then return null;end if;
 return pg_catalog.jsonb_build_object('staffId',p_staff,'actorId',v_actor,'label',v_label,
  'assignmentVersion',v_assignment,'accountVersion',v_pin->'accountVersion',
  'authorityVersion',v_pin->'actorAuthorityVersion','incidentVersion',v_pin->'incidentVersion');
end $$;

create function public.read_attendance_v2_office_grant_prepare_directory(
 p_organization_id uuid,p_office_id uuid default null,p_after_staff uuid default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_at timestamptz;v_day date;v_actor uuid:=auth.uid();v_row record;v_scope jsonb;v_current jsonb;
 v_offices jsonb:='[]'::jsonb;v_candidates uuid[];v_staff uuid;v_target jsonb;v_cursor jsonb;v_witness jsonb;v_targets jsonb:='[]'::jsonb;
 v_next jsonb:='null'::jsonb;v_more boolean:=false;v_raw_offices integer:=0;
begin
 if p_organization_id is null or v_actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or pg_catalog.current_setting('transaction_isolation')<>'read committed' or (p_office_id is null and p_after_staff is not null) then return null;end if;
 v_at:=pg_catalog.clock_timestamp();v_day:=(v_at at time zone 'Asia/Tokyo')::date;
 if not private.attendance_v2_manual_initial_session_at(v_at)
  or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id and p.deleted_at is null) then return null;end if;
 if p_office_id is null then
  -- Only offices of the actual currently designated user. No arbitrary
  -- employer ID, membership role inference or browsing of tenants/staff.
  for v_row in
   select distinct b.office_id,b.employer_id from private.attendance_v2_privilege_events g
   join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
   where (g.organization_id,g.holder_actor_id,g.kind,b.binding_kind)=(p_organization_id,v_actor,'responsible','office-settings')
    and (b.organization_id,b.employer_id)=(g.organization_id,g.employer_id)
    and (private.attendance_v2_privilege_current_event(g.version,v_at)).version=g.version
   order by b.employer_id,b.office_id limit 17
  loop
   v_raw_offices:=v_raw_offices+1;if v_raw_offices>16 then return null;end if;
   v_scope:=private.attendance_v2_office_grant_prepare_scope(p_organization_id,v_row.office_id,pg_catalog.clock_timestamp());
   if v_scope is null or v_scope->>'employer' is distinct from v_row.employer_id::text then continue;end if;
   perform 1 from private.attendance_v2_identity_employers e where e.employer_id=v_row.employer_id for share;
   if not found or private.attendance_v2_office_grant_prepare_scope(p_organization_id,v_row.office_id,pg_catalog.clock_timestamp()) is distinct from v_scope then return null;end if;
   v_offices:=v_offices||pg_catalog.jsonb_build_array(v_scope);
  end loop;
  if v_offices='[]' then return null;end if;
  -- All returned scopes still current; only office label/ID, version and
  -- date bounds leave the private authority resolver.
  for v_scope in select x from pg_catalog.jsonb_array_elements(v_offices) x loop
   if private.attendance_v2_office_grant_prepare_scope(p_organization_id,(v_scope->>'officeId')::uuid,pg_catalog.clock_timestamp()) is distinct from v_scope then return null;end if;
  end loop;
  v_at:=pg_catalog.clock_timestamp();
  if (v_at at time zone 'Asia/Tokyo')::date<>v_day or not private.attendance_v2_manual_initial_session_at(v_at)
   or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id and p.deleted_at is null) then return null;end if;
  select pg_catalog.jsonb_agg(x-'employer'-'issuerPerson'-'reviewer' order by x->>'officeId') into v_offices from pg_catalog.jsonb_array_elements(v_offices) x;
  return pg_catalog.jsonb_build_object('status','offices','offices',v_offices);
 end if;
 -- Check a guessed office before locking. A cursor never selects an employer.
 v_scope:=private.attendance_v2_office_grant_prepare_scope(p_organization_id,p_office_id,v_at);
 if v_scope is null then return null;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=(v_scope->>'employer')::uuid for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null;end if;
 perform 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id and p.deleted_at is null for share;
 if not found then return null;end if;
 v_at:=pg_catalog.clock_timestamp();
 if private.attendance_v2_office_grant_prepare_scope(p_organization_id,p_office_id,v_at) is distinct from v_scope then return null;end if;
 if p_after_staff is not null then
  v_cursor:=private.attendance_v2_office_grant_prepare_target(p_organization_id,v_scope,p_after_staff,v_at);
  if v_cursor is null then return null;end if;
 end if;
 select pg_catalog.array_agg(q.staff_id order by q.staff_id) into v_candidates from (
  select distinct a.staff_id from private.attendance_v2_identity_revisions a
  join public.staffs s on (s.organization_id,s.id)=(p_organization_id,a.legacy_staff_id) and s.deleted_at is null and s.archived_at is null
  join private.attendance_v2_identity_staff i on (i.employer_id,i.staff_id)=(a.employer_id,a.staff_id)
  where (a.kind,a.state,a.organization_id,a.employer_id)=('assignment','approved',p_organization_id,(v_scope->>'employer')::uuid)
   and a.approved_at<=v_at and a.effective_from<=v_day and (a.effective_until is null or a.effective_until>v_day)
   and i.person_id::text not in (v_scope->>'issuerPerson',v_scope->'reviewer'->'identity'->>'personId')
   and s.user_id is not null and s.user_id<>v_actor and s.user_id::text<>v_scope->'reviewer'->>'actorId'
   and (p_after_staff is null or a.staff_id>p_after_staff)
   and not exists(select 1 from private.attendance_v2_identity_revisions q where q.replaces_version=a.version and q.approved_at<=v_at)
  order by a.staff_id limit 121
 ) q;
 foreach v_staff in array coalesce(v_candidates,'{}'::uuid[]) loop
  v_target:=private.attendance_v2_office_grant_prepare_target(p_organization_id,v_scope,v_staff,pg_catalog.clock_timestamp());
  if v_target is null then continue;end if;
  if pg_catalog.jsonb_array_length(v_targets)=20 then v_more:=true;v_witness:=v_target;exit;end if;
  v_targets:=v_targets||pg_catalog.jsonb_build_array(v_target);
 end loop;
 if not v_more and pg_catalog.cardinality(v_candidates)=121 then return null;end if;
 if v_more then
  v_next:=v_targets->19->'staffId';
  if private.attendance_v2_office_grant_prepare_target(p_organization_id,v_scope,(v_witness->>'staffId')::uuid,pg_catalog.clock_timestamp()) is distinct from v_witness then return null;end if;
 end if;
 for v_target in select x from pg_catalog.jsonb_array_elements(v_targets) x loop
  if private.attendance_v2_office_grant_prepare_target(p_organization_id,v_scope,(v_target->>'staffId')::uuid,pg_catalog.clock_timestamp()) is distinct from v_target then return null;end if;
 end loop;
 if p_after_staff is not null and private.attendance_v2_office_grant_prepare_target(p_organization_id,v_scope,p_after_staff,pg_catalog.clock_timestamp()) is distinct from v_cursor then return null;end if;
 v_at:=pg_catalog.clock_timestamp();
 v_current:=private.attendance_v2_office_grant_prepare_scope(p_organization_id,p_office_id,v_at);
 if v_current is distinct from v_scope or (v_at at time zone 'Asia/Tokyo')::date<>v_day
  or not private.attendance_v2_manual_initial_session_at(v_at)
  or not exists(select 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_organization_id and p.deleted_at is null) then return null;end if;
 return pg_catalog.jsonb_build_object('status','ready','office',v_scope-'employer'-'issuerPerson'-'reviewer','targets',v_targets,'next',v_next);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.attendance_v2_office_grant_prepare_scope(uuid,uuid,timestamptz),
 private.attendance_v2_office_grant_prepare_target(uuid,jsonb,uuid,timestamptz),
 public.read_attendance_v2_office_grant_prepare_directory(uuid,uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_office_grant_prepare_directory(uuid,uuid,uuid) to authenticated;

-- The UI's selected versions are advisory, checked again under the same
-- employer lock and after the unchanged #210 native prepare writer. This
-- writes only a proposed case; a protected original and two real reauths
-- remain mandatory before grant effect.
create function public.prepare_attendance_v2_office_grant_from_directory(
 p_organization_id uuid,p_office_id uuid,p_target_actor uuid,p_target_staff uuid,
 p_expected_issuer bigint,p_expected_binding bigint,p_expected_mode bigint,p_expected_account bigint,
 p_expected_assignment bigint,p_expected_authority bigint,p_permission text,p_valid_from date,p_valid_until date,
 p_reason text,p_expected_incident bigint default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_scope jsonb;v_target jsonb;v_reply jsonb;v_at timestamptz;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed' or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
  or p_permission is null or p_permission not in ('read-office-settings','configure-office-settings')
 then return '{"status":"denied"}'::jsonb;end if;
 v_scope:=private.attendance_v2_office_grant_prepare_scope(p_organization_id,p_office_id,pg_catalog.clock_timestamp());
 if v_scope is null or ((v_scope->>'issuerVersion')::bigint,(v_scope->>'bindingVersion')::bigint,(v_scope->>'modeVersion')::bigint)
  is distinct from (p_expected_issuer,p_expected_binding,p_expected_mode) then return '{"status":"held"}'::jsonb;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=(v_scope->>'employer')::uuid for no key update;
 if not found or not private.attendance_v2_privilege_lock_session() then return '{"status":"held"}'::jsonb;end if;
 perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_organization_id and p.deleted_at is null for share;
 if not found then return '{"status":"denied"}'::jsonb;end if;
 v_at:=pg_catalog.clock_timestamp();
 if private.attendance_v2_office_grant_prepare_scope(p_organization_id,p_office_id,v_at) is distinct from v_scope then return '{"status":"held"}'::jsonb;end if;
 v_target:=private.attendance_v2_office_grant_prepare_target(p_organization_id,v_scope,p_target_staff,v_at);
 if v_target is null or ((v_target->>'actorId')::uuid,(v_target->>'accountVersion')::bigint,(v_target->>'assignmentVersion')::bigint,
   (v_target->>'authorityVersion')::bigint,(v_target->>'incidentVersion')::bigint)
   is distinct from (p_target_actor,p_expected_account,p_expected_assignment,p_expected_authority,p_expected_incident)
  or p_valid_from is null or p_valid_until is null or p_valid_from<(v_scope->>'minFrom')::date or p_valid_until>(v_scope->>'maxUntil')::date
 then return '{"status":"held"}'::jsonb;end if;
 v_reply:=public.prepare_attendance_v2_office_settings_grant(p_organization_id,p_office_id,p_permission,'issue',
   p_target_actor,p_target_staff,null,p_valid_from,p_valid_until,p_reason);
 if v_reply->>'status' is distinct from 'prepared' then return v_reply;end if;
 v_at:=pg_catalog.clock_timestamp();
 if not private.attendance_v2_privilege_session_at(v_at)
  or private.attendance_v2_office_grant_prepare_scope(p_organization_id,p_office_id,v_at) is distinct from v_scope
  or private.attendance_v2_office_grant_prepare_target(p_organization_id,v_scope,p_target_staff,v_at) is distinct from v_target
 then raise check_violation;end if;
 return v_reply;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end $$;
revoke all on function public.prepare_attendance_v2_office_grant_from_directory(uuid,uuid,uuid,uuid,bigint,bigint,bigint,bigint,bigint,bigint,text,date,date,text,bigint)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.prepare_attendance_v2_office_grant_from_directory(uuid,uuid,uuid,uuid,bigint,bigint,bigint,bigint,bigint,bigint,text,date,date,text,bigint) to authenticated;
