-- Authenticated current task discovery and two independent native decisions.
-- This never creates custody evidence, authority or payroll results.
create function private.attendance_v2_ordinary_rule_task_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_ordinary_rule_offers%rowtype; t timestamptz:=clock_timestamp();
 v_actor uuid:=auth.uid();v_stage text;v_review uuid;v_grant bigint;
 g private.attendance_v2_privilege_events%rowtype;v_worker_label text;v_office_label text;v_scope jsonb;
 v_worker_actor uuid;v_proposer_issuer uuid;v_confirmer_issuer uuid;v_actors uuid[];
begin
 if p_org is null or p_case is null or v_actor is null or auth.role() is distinct from 'authenticated'
 or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed'
 or not private.attendance_v2_privilege_session_at(t)
 or not exists(select 1 from public.profiles p where (p.id,p.last_organization_id)=(v_actor,p_org) and p.deleted_at is null)
 then return null;end if;
 select * into o from private.attendance_v2_ordinary_rule_offers q
 where (q.organization_id,q.offer_id)=(p_org,p_case) and t<q.expires_at
 and not exists(select 1 from private.attendance_v2_ordinary_rule_withdrawals w where w.offer_id=q.offer_id)
 and not exists(select 1 from private.attendance_v2_ordinary_rule_revisions r where r.offer_id=q.offer_id)
 and ((v_actor=q.proposer_actor and not exists(select 1 from private.attendance_v2_ordinary_rule_proposals p where p.offer_id=q.offer_id))
 or (v_actor=q.confirmer_actor and exists(select 1 from private.attendance_v2_ordinary_rule_proposals p where p.offer_id=q.offer_id and (p.actor_id,p.person_id)=(q.proposer_actor,q.proposer_person))));
 if not found then return null;end if;
 if p_write then
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for no key update;
 else
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for share;
 end if;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls c where (c.organization_id,c.mode,c.state_version)=(p_org,'formal',o.mode_version) for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null;end if;
 perform 1 from public.profiles p where (p.id,p.last_organization_id)=(v_actor,p_org) and p.deleted_at is null for share;
 if not found then return null;end if;
 -- All actual subjects and direct issuers can independently lose membership
 -- or be disabled without an employer revision. Pin their legacy rows too.
 select c.worker_actor_id into strict v_worker_actor
 from private.attendance_v2_worker_binding_case_applications a
 join private.attendance_v2_worker_binding_cases c on c.case_id=a.case_id where a.binding_version=o.binding_version;
 select i.holder_actor_id into strict v_proposer_issuer from private.attendance_v2_privilege_events g0
 join private.attendance_v2_privilege_events i on i.version=g0.basis_version where g0.version=o.proposer_grant and i.kind='responsible';
 select i.holder_actor_id into strict v_confirmer_issuer from private.attendance_v2_privilege_events g0
 join private.attendance_v2_privilege_events i on i.version=g0.basis_version where g0.version=o.confirmer_grant and i.kind='responsible';
 select array_agg(distinct x order by x) into v_actors from unnest(array[o.proposer_actor,o.confirmer_actor,v_worker_actor,v_proposer_issuer,v_confirmer_issuer]) x;
 if array_position(v_actors,null) is not null then return null;end if;
 perform 1 from auth.users u where u.id=any(v_actors) order by u.id for share;
 perform 1 from public.organizations z where z.id=p_org and z.deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id=any(v_actors) order by m.user_id for share;
 perform 1 from public.staffs s join private.attendance_v2_identity_revisions r on r.legacy_staff_id=s.id
 where (s.organization_id,r.organization_id,r.employer_id,r.kind)=(p_org,p_org,o.employer_id,'assignment')
 and s.user_id=any(v_actors) order by s.id for share of s;
 if exists(select 1 from unnest(v_actors) x where not private.attendance_v2_ordinary_active_member(p_org,x,clock_timestamp())) then return null;end if;
 t:=clock_timestamp();
 if not private.attendance_v2_ordinary_rule_offer_valid(o,t)
 or not exists(select 1 from private.attendance_v2_ordinary_rule_evidence_keys k where (k.offer_id,k.evidence_id,k.purpose)=(o.offer_id,o.source_basis_id,'basis'))
 or not exists(select 1 from private.attendance_v2_ordinary_rule_evidence_keys k where (k.offer_id,k.evidence_id,k.purpose)=(o.offer_id,o.document_ref,'document'))
 or exists(select 1 from private.attendance_v2_ordinary_rule_revisions r where r.offer_id=o.offer_id) then return null;end if;
 if v_actor=o.proposer_actor and not exists(select 1 from private.attendance_v2_ordinary_rule_proposals p where p.offer_id=o.offer_id)
 then v_stage:='propose';v_review:=o.propose_review_id;v_grant:=o.proposer_grant;
 elsif v_actor=o.confirmer_actor and exists(select 1 from private.attendance_v2_ordinary_rule_proposals p where p.offer_id=o.offer_id
 and (p.actor_id,p.person_id)=(o.proposer_actor,o.proposer_person) and p.recorded_at between o.recorded_at and t)
 then v_stage:='confirm';v_review:=o.confirm_review_id;v_grant:=o.confirmer_grant;
 else return null;end if;
 v_scope:=private.attendance_v2_privilege_read_candidate(p_org,o.employer_id,v_grant,o.binding_version,'attendance-rule-'||v_stage,'other',
   o.effective_from,o.effective_until,o.mode_version,(t at time zone 'Asia/Tokyo')::date);
 if v_scope is null then return null;end if;
 g:=private.attendance_v2_privilege_current_event(v_grant,t);
 v_worker_label:=private.attendance_v2_ordinary_staff_label(p_org,o.employer_id,o.worker_id,o.assignment_version,null,t,true);
 v_office_label:=private.attendance_v2_ordinary_office_label(p_org,o.employer_id,o.office_id,g.basis_version);
 if v_worker_label is null or v_office_label is null then return null;end if;
 t:=clock_timestamp();
 if not private.attendance_v2_ordinary_rule_offer_valid(o,t)
 or private.attendance_v2_privilege_read_candidate(p_org,o.employer_id,v_grant,o.binding_version,'attendance-rule-'||v_stage,'other',
  o.effective_from,o.effective_until,o.mode_version,(t at time zone 'Asia/Tokyo')::date) is distinct from v_scope
 or private.attendance_v2_ordinary_staff_label(p_org,o.employer_id,o.worker_id,o.assignment_version,null,t,false) is distinct from v_worker_label
 or private.attendance_v2_ordinary_office_label(p_org,o.employer_id,o.office_id,g.basis_version) is distinct from v_office_label
 or exists(select 1 from unnest(v_actors) x where not private.attendance_v2_ordinary_active_member(p_org,x,clock_timestamp()))
 or not private.attendance_v2_privilege_session_at(clock_timestamp()) then return null;end if;
 return jsonb_build_object('id',o.offer_id,'reviewId',v_review,'stage',v_stage,'workerLabel',v_worker_label,'officeLabel',v_office_label,
 'from',o.effective_from,'until',o.effective_until,'expiresAt',o.expires_at,'canReauthenticateWithPassword',coalesce(public.current_user_has_password(),false),
 'summary',o.resolved->'summary');
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;
create function public.read_attendance_v2_ordinary_rule_task(p_organization_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
 select private.attendance_v2_ordinary_rule_task_state(p_organization_id,p_case_id,false)
$$;
create function public.list_attendance_v2_ordinary_rule_tasks(p_organization_id uuid,p_after_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_at timestamptz:=pg_catalog.clock_timestamp();v_actor uuid:=auth.uid();v_after_expiry timestamptz;
 v_candidates uuid[];v_id uuid;v_card jsonb;v_cursor jsonb;v_tasks jsonb:='[]'::jsonb;v_next jsonb:='null'::jsonb;
 v_admitted uuid[]:='{}'::uuid[];v_more boolean:=false;
begin
 if p_organization_id is null or v_actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
 or pg_catalog.current_setting('transaction_isolation')<>'read committed' or not private.attendance_v2_privilege_session_at(v_at)
 or not exists(select 1 from public.profiles p where (p.id,p.last_organization_id)=(v_actor,p_organization_id) and p.deleted_at is null)
 then return null;end if;
 if p_after_id is not null then
  select c.expires_at into v_after_expiry from private.attendance_v2_ordinary_rule_offers c where (c.organization_id,c.offer_id)=(p_organization_id,p_after_id)
  and v_at<c.expires_at and not exists(select 1 from private.attendance_v2_ordinary_rule_withdrawals w where w.offer_id=c.offer_id)
  and not exists(select 1 from private.attendance_v2_ordinary_rule_revisions w where w.offer_id=c.offer_id)
  and ((v_actor=c.proposer_actor and not exists(select 1 from private.attendance_v2_ordinary_rule_proposals f where f.offer_id=c.offer_id))
   or (v_actor=c.confirmer_actor and exists(select 1 from private.attendance_v2_ordinary_rule_proposals f where f.offer_id=c.offer_id and (f.actor_id,f.person_id)=(c.proposer_actor,c.proposer_person))));
  if not found then return null;end if;
 end if;
 select coalesce(array_agg(q.offer_id order by q.expires_at,q.offer_id),'{}'::uuid[]) into v_candidates from (
 select c.offer_id,c.expires_at from private.attendance_v2_ordinary_rule_offers c where c.organization_id=p_organization_id and v_at<c.expires_at
 and (p_after_id is null or (c.expires_at,c.offer_id)>(v_after_expiry,p_after_id))
 and not exists(select 1 from private.attendance_v2_ordinary_rule_withdrawals w where w.offer_id=c.offer_id)
 and not exists(select 1 from private.attendance_v2_ordinary_rule_revisions w where w.offer_id=c.offer_id)
 and ((v_actor=c.proposer_actor and not exists(select 1 from private.attendance_v2_ordinary_rule_proposals f where f.offer_id=c.offer_id))
  or (v_actor=c.confirmer_actor and exists(select 1 from private.attendance_v2_ordinary_rule_proposals f where f.offer_id=c.offer_id and (f.actor_id,f.person_id)=(c.proposer_actor,c.proposer_person))))
 order by c.expires_at,c.offer_id limit 121) q;
 if cardinality(v_candidates)>120 then return null;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id in(
  select c.employer_id from private.attendance_v2_ordinary_rule_offers c where c.offer_id=any(v_candidates) or c.offer_id=p_after_id)
 order by e.employer_id for share;
 if p_after_id is not null then
  v_cursor:=private.attendance_v2_ordinary_rule_task_state(p_organization_id,p_after_id,false);if v_cursor is null then return null;end if;
 end if;
 foreach v_id in array v_candidates loop
  v_card:=private.attendance_v2_ordinary_rule_task_state(p_organization_id,v_id,false);
  if v_card is null then continue;end if;
  if cardinality(v_admitted)=20 then v_more:=true;exit;end if;
  v_admitted:=array_append(v_admitted,v_id);v_tasks:=v_tasks||jsonb_build_array(v_card-'reviewId');
 end loop;
 for v_i in 1..cardinality(v_admitted) loop
  if (private.attendance_v2_ordinary_rule_task_state(p_organization_id,v_admitted[v_i],false)-'reviewId') is distinct from v_tasks->(v_i-1) then return null;end if;
 end loop;
 if p_after_id is not null and private.attendance_v2_ordinary_rule_task_state(p_organization_id,p_after_id,false) is distinct from v_cursor then return null;end if;
 if v_more then
  if private.attendance_v2_ordinary_rule_task_state(p_organization_id,v_id,false) is null then return null;end if;
  v_next:=to_jsonb(v_admitted[20]);
 end if;
 if p_after_id is null and cardinality(v_admitted)=0 then return null;end if;
 if not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
 or not exists(select 1 from public.profiles p where (p.id,p.last_organization_id)=(v_actor,p_organization_id) and p.deleted_at is null)
 then return null;end if;
 return pg_catalog.jsonb_build_object('status','ready','tasks',v_tasks,'next',v_next);
exception when serialization_failure or deadlock_detected or data_exception then return null;
end $$;

create function private.attendance_v2_ordinary_rule_task_step(p_org uuid,p_case uuid,p_review uuid,p_token text,p_stage text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_ordinary_rule_offers%rowtype;s jsonb;t timestamptz;v_version bigint;v_grant bigint;v_scope jsonb;
 held constant jsonb:='{"status":"held"}'::jsonb;
begin
 s:=private.attendance_v2_ordinary_rule_task_state(p_org,p_case,true);
 if s is null or s->>'stage' is distinct from p_stage or (s->>'reviewId')::uuid is distinct from p_review
 or not coalesce((s->>'canReauthenticateWithPassword')::boolean,false)
 or not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_org,p_case,null,p_review,p_token)
 then return held;end if;
 if private.attendance_v2_ordinary_rule_task_state(p_org,p_case,true) is distinct from s then raise check_violation;end if;
 select * into strict o from private.attendance_v2_ordinary_rule_offers q where q.offer_id=p_case;
 t:=clock_timestamp();
 if not private.attendance_v2_ordinary_rule_offer_valid(o,t) then raise check_violation;end if;
 v_grant:=case when p_stage='propose' then o.proposer_grant else o.confirmer_grant end;
 v_scope:=private.attendance_v2_privilege_read_candidate(p_org,o.employer_id,v_grant,o.binding_version,'attendance-rule-'||p_stage,'other',
   o.effective_from,o.effective_until,o.mode_version,(t at time zone 'Asia/Tokyo')::date);
 if v_scope is null then raise check_violation;end if;
 if p_stage='propose' then
  insert into private.attendance_v2_ordinary_rule_proposals values(p_case,auth.uid(),o.proposer_person,t);
 elsif p_stage='confirm' then
  insert into private.attendance_v2_ordinary_rule_revisions(offer_id,previous_version,confirmed_by,confirmed_person,confirmed_at)
   values(p_case,o.previous_version,auth.uid(),o.confirmer_person,t) returning version into v_version;
 else raise check_violation;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.ordinary_rule.'||p_stage,'attendance_v2_ordinary_rule_offer',p_case::text,auth.jwt()->>'session_id',p_review::text,'success');
 t:=clock_timestamp();
 if not private.attendance_v2_ordinary_rule_offer_valid(o,t,p_stage='confirm')
 or private.attendance_v2_privilege_read_candidate(p_org,o.employer_id,v_grant,o.binding_version,'attendance-rule-'||p_stage,'other',
   o.effective_from,o.effective_until,o.mode_version,(t at time zone 'Asia/Tokyo')::date) is distinct from v_scope
 or not private.attendance_v2_privilege_session_at(t)
 or not exists(select 1 from public.profiles p where (p.id,p.last_organization_id)=(auth.uid(),p_org) and p.deleted_at is null)
 or (p_stage='confirm' and not exists(select 1 from private.attendance_v2_ordinary_rule_revisions r
 where (r.version,r.offer_id,r.confirmed_by,r.confirmed_person)=(v_version,p_case,auth.uid(),o.confirmer_person)))
 then raise check_violation;end if;
 return jsonb_build_object('status',case when p_stage='propose' then 'proposed' else 'confirmed' end);
exception when data_exception or no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return held;
end $$;
create function public.propose_attendance_v2_ordinary_rule(p_organization_id uuid,p_case_id uuid,p_review_id uuid,p_reauth_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
 select private.attendance_v2_ordinary_rule_task_step(p_organization_id,p_case_id,p_review_id,p_reauth_token,'propose')
$$;
create function public.confirm_attendance_v2_ordinary_rule(p_organization_id uuid,p_case_id uuid,p_review_id uuid,p_reauth_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
 select private.attendance_v2_ordinary_rule_task_step(p_organization_id,p_case_id,p_review_id,p_reauth_token,'confirm')
$$;
revoke all on function private.attendance_v2_ordinary_rule_task_state(uuid,uuid,boolean),
 private.attendance_v2_ordinary_rule_task_step(uuid,uuid,uuid,text,text)
 from public,anon,authenticated,service_role,mcp_import;
revoke all on function public.read_attendance_v2_ordinary_rule_task(uuid,uuid),
 public.list_attendance_v2_ordinary_rule_tasks(uuid,uuid),
 public.propose_attendance_v2_ordinary_rule(uuid,uuid,uuid,text),
 public.confirm_attendance_v2_ordinary_rule(uuid,uuid,uuid,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_ordinary_rule_task(uuid,uuid),
 public.list_attendance_v2_ordinary_rule_tasks(uuid,uuid),
 public.propose_attendance_v2_ordinary_rule(uuid,uuid,uuid,text),
 public.confirm_attendance_v2_ordinary_rule(uuid,uuid,uuid,text) to authenticated;
