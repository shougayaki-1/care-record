-- #510. Core read_candidate still rejects all self decisions. Only the
-- independent, single-item additional approval step can use this proof.
create function private.attendance_v2_self_approval_policy(
 p_org uuid,p_employer uuid,p_worker uuid,p_binding bigint,p_grant bigint,p_exception bigint,
 p_day date,p_mode bigint,p_source_time timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 g private.attendance_v2_privilege_events%rowtype;
 x private.attendance_v2_privilege_events%rowtype;
 r private.attendance_v2_privilege_events%rowtype;
 b private.attendance_v2_privilege_bindings%rowtype;
 t timestamptz;
begin
 if current_setting('transaction_isolation')<>'read committed'
   or auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or p_day is null or not isfinite(p_day) or p_source_time is null or not isfinite(p_source_time) then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for no key update;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls
 where (organization_id,mode,state_version)=(p_org,'formal',p_mode) for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null;end if;
 select * into b from private.attendance_v2_privilege_bindings where version=p_binding
   and (organization_id,employer_id,staff_id,binding_kind)=(p_org,p_employer,p_worker,'worker')
   and p_day>=valid_from and p_day<valid_until;
 if not found then return null;end if;
 select * into g from private.attendance_v2_privilege_events where version=p_grant;
 select * into r from private.attendance_v2_privilege_events where version=g.basis_version;
 perform 1 from auth.users u join public.organization_members m on m.user_id=u.id
  join public.organizations o on o.id=m.organization_id where m.organization_id=p_org
  and u.id in(auth.uid(),r.holder_actor_id) order by u.id for share of u,m,o;
 t:=clock_timestamp();
 g:=private.attendance_v2_privilege_current_event(p_grant,t);
 x:=private.attendance_v2_privilege_current_event(p_exception,t);
 r:=private.attendance_v2_privilege_current_event(g.basis_version,t);
 if g.version is null or x.version is null or r.version is null
   or (g.kind,g.organization_id,g.employer_id,g.holder_actor_id,g.holder_staff_id,g.operation,g.relation,
       g.binding_version,g.mode_version,g.subject_person_id) is distinct from
      ('grant'::text,p_org,p_employer,auth.uid(),p_worker,'attendance-approve'::text,'own'::text,p_binding,p_mode,g.holder_person_id)
   or (x.kind,x.organization_id,x.employer_id,x.holder_actor_id,x.holder_staff_id,x.holder_person_id,
       x.holder_account_version,x.holder_authority_version,x.holder_incident_version,x.subject_person_id,
       x.operation,x.relation,x.binding_version,x.mode_version,x.basis_version) is distinct from
      ('exception'::text,p_org,p_employer,g.holder_actor_id,g.holder_staff_id,g.holder_person_id,
       g.holder_account_version,g.holder_authority_version,g.holder_incident_version,g.subject_person_id,
       g.operation,g.relation,g.binding_version,g.mode_version,g.basis_version)
   or (r.kind,r.organization_id,r.employer_id,r.holder_person_id,r.holder_person_id)
       is distinct from ('responsible'::text,p_org,p_employer,g.issued_by_person_id,x.issued_by_person_id)
   or r.holder_person_id=g.holder_person_id or p_day<greatest(g.scope_from,x.scope_from)
   or p_day>=least(g.scope_until,x.scope_until) or greatest(g.recorded_at,x.recorded_at)>=p_source_time
   or p_source_time>t or p_day>(t at time zone 'Asia/Tokyo')::date
   or not exists(select 1 from private.attendance_v2_privilege_decisions d where d.decision_id=x.decision_id
      and d.action='exception' and d.available_at<p_source_time and d.actor_person_id=r.holder_person_id
      and d.independent_source_id is not null and length(btrim(d.reason))>0)
   or not exists(select 1 from private.attendance_v2_identity_staff s
      where (s.employer_id,s.staff_id,s.person_id)=(p_employer,p_worker,g.holder_person_id))
   or exists(select 1 from private.attendance_v2_identity_incident_state(p_employer,p_worker,p_day,p_day+1,t) i where i.blocked)
   or not private.attendance_v2_privilege_binding_is_current(p_binding,t)
   or not private.attendance_v2_ordinary_active_member(p_org,g.holder_actor_id,t)
   or not private.attendance_v2_ordinary_active_member(p_org,r.holder_actor_id,t)
   or not private.attendance_v2_privilege_actor_is_current(p_employer,p_worker,g.holder_actor_id,g.holder_person_id,
     g.holder_account_version,g.holder_authority_version,g.holder_incident_version,t)
   or not private.attendance_v2_privilege_actor_is_current(p_employer,r.holder_staff_id,r.holder_actor_id,r.holder_person_id,
     r.holder_account_version,r.holder_authority_version,r.holder_incident_version,t)
   or private.attendance_v2_manual_initial_session_at(clock_timestamp()) is not true then return null;end if;
 -- The reason and exact scope live on the immutable decision; no free text in the general audit log.
 return jsonb_build_object('grantVersion',g.version,'exceptionVersion',x.version,'reasonDecisionId',x.decision_id,
   'issuerVersion',r.version,'personId',g.holder_person_id,'bindingVersion',b.version,'operation',g.operation,
   'from',greatest(g.scope_from,x.scope_from),'until',least(g.scope_until,x.scope_until));
end $$;
revoke all on function private.attendance_v2_self_approval_policy(uuid,uuid,uuid,bigint,bigint,bigint,date,bigint,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;
