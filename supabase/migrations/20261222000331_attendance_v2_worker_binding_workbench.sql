-- Independently bound review / apply; one browser password proof per stage.
create function private.attendance_v2_worker_binding_case_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_worker_binding_cases%rowtype; t timestamptz; v_actor uuid:=auth.uid(); v_stage text; v_label text; v_office_label text;
begin
 t:=pg_catalog.clock_timestamp();
 if p_org is null or p_case is null or v_actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
 or pg_catalog.current_setting('transaction_isolation')<>'read committed' or not private.attendance_v2_privilege_session_at(t)
 then return null;end if;
 -- Before locking an employer, admit only this actor's own live task.
 select * into c from private.attendance_v2_worker_binding_cases q where (q.organization_id,q.case_id)=(p_org,p_case)
 and v_actor in(q.issuer_actor_id,q.reviewer_actor_id) and t<q.expires_at
 and not exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.case_id=q.case_id)
 and not exists(select 1 from private.attendance_v2_worker_binding_case_applications w where w.case_id=q.case_id);
 if not found then return null;end if;
 if p_write then
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
 else
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
 end if;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls q where (q.organization_id,q.state_version)=(p_org,c.mode_version)
 and (q.mode='formal' or c.action='revoke') for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null;end if;
 perform 1 from public.profiles p where p.id=v_actor and p.last_organization_id=p_org and p.deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from auth.users u where u.id in(c.issuer_actor_id,c.reviewer_actor_id,c.worker_actor_id) order by u.id for share;
 perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id in(c.issuer_actor_id,c.reviewer_actor_id,c.worker_actor_id)
  order by m.user_id for share;
 perform private.attendance_v2_ordinary_reviewer_pin(p_org,c.employer_id,pg_catalog.clock_timestamp(),true);
 t:=pg_catalog.clock_timestamp();
 if not private.attendance_v2_privilege_session_at(t) or not private.attendance_v2_worker_binding_case_valid(c,t)
 or exists(select 1 from private.attendance_v2_worker_binding_case_applications a where a.case_id=c.case_id)
 then return null;end if;
 if v_actor=c.reviewer_actor_id and not exists(select 1 from private.attendance_v2_worker_binding_case_confirmations f where f.case_id=c.case_id)
 then v_stage:='review';
 elsif v_actor=c.issuer_actor_id and exists(select 1 from private.attendance_v2_worker_binding_case_confirmations f
  where f.case_id=c.case_id and f.actor_id=c.reviewer_actor_id and f.confirmed_at between c.recorded_at and t)
 then v_stage:='apply';else return null;end if;
 perform 1 from private.attendance_v2_identity_revisions a join public.staffs q
 on (q.id,q.organization_id)=(a.legacy_staff_id,c.organization_id) where a.version=c.assignment_version for share of q;
 if not found then return null;end if;
 -- For a revoke, the approved target label is obtained from the exact
 -- historical assignment. Do not expose account IDs or custody documents.
 if c.action='revoke' then
  select s.name into strict v_label from private.attendance_v2_identity_revisions a join public.staffs s
   on (s.id,s.organization_id)=(a.legacy_staff_id,c.organization_id) where a.version=c.assignment_version;
 else
  v_label:=private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.worker_id,c.assignment_version,c.worker_actor_id,t,false);
 end if;
 v_office_label:=private.attendance_v2_ordinary_office_label(p_org,c.employer_id,c.office_id,c.issuer_version);
 if v_office_label is null or v_label is null or v_label<>btrim(v_label) or length(v_label) not between 1 and 120 or v_label~'[[:cntrl:]]'
 or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
 or not private.attendance_v2_worker_binding_case_valid(c,pg_catalog.clock_timestamp())
 or private.attendance_v2_ordinary_office_label(p_org,c.employer_id,c.office_id,c.issuer_version) is distinct from v_office_label
 then return null;end if;
 return pg_catalog.jsonb_build_object('status','ready','caseId',c.case_id,'reviewId',case when v_stage='review' then c.review_id else c.case_id end,'stage',v_stage,'action',c.action,
  'workerLabel',v_label,'officeLabel',v_office_label,
  'from',c.valid_from,'until',c.valid_until,'expiresAt',c.expires_at,'canReauthenticateWithPassword',coalesce(public.current_user_has_password(),false));
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

create function public.read_attendance_v2_worker_binding_case(p_organization_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
 select private.attendance_v2_worker_binding_case_state(p_organization_id,p_case_id,false)
$$;

-- Pagination cursor only from live authorized role/stage; no raw count or
-- unauthorized employer lock. Twenty-one verified tasks witness continuation.
create function public.list_attendance_v2_worker_binding_tasks(p_organization_id uuid,p_after_id uuid default null)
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
  select c.expires_at into v_after_expiry from private.attendance_v2_worker_binding_cases c where (c.organization_id,c.case_id)=(p_organization_id,p_after_id)
  and v_at<c.expires_at and not exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.case_id=c.case_id)
  and not exists(select 1 from private.attendance_v2_worker_binding_case_applications w where w.case_id=c.case_id)
  and ((v_actor=c.reviewer_actor_id and not exists(select 1 from private.attendance_v2_worker_binding_case_confirmations f where f.case_id=c.case_id))
   or (v_actor=c.issuer_actor_id and exists(select 1 from private.attendance_v2_worker_binding_case_confirmations f where f.case_id=c.case_id and f.actor_id=c.reviewer_actor_id)));
  if not found then return null;end if;
 end if;
 select coalesce(array_agg(q.case_id order by q.expires_at,q.case_id),'{}'::uuid[]) into v_candidates from (
 select c.case_id,c.expires_at from private.attendance_v2_worker_binding_cases c where c.organization_id=p_organization_id and v_at<c.expires_at
 and (p_after_id is null or (c.expires_at,c.case_id)>(v_after_expiry,p_after_id))
 and not exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.case_id=c.case_id)
 and not exists(select 1 from private.attendance_v2_worker_binding_case_applications w where w.case_id=c.case_id)
 and ((v_actor=c.reviewer_actor_id and not exists(select 1 from private.attendance_v2_worker_binding_case_confirmations f where f.case_id=c.case_id))
  or (v_actor=c.issuer_actor_id and exists(select 1 from private.attendance_v2_worker_binding_case_confirmations f where f.case_id=c.case_id and f.actor_id=c.reviewer_actor_id)))
 order by c.expires_at,c.case_id limit 121) q;
 if cardinality(v_candidates)>120 then return null;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id in(
  select c.employer_id from private.attendance_v2_worker_binding_cases c where c.case_id=any(v_candidates) or c.case_id=p_after_id)
 order by e.employer_id for share;
 if p_after_id is not null then
  v_cursor:=private.attendance_v2_worker_binding_case_state(p_organization_id,p_after_id,false);if v_cursor is null then return null;end if;
 end if;
 foreach v_id in array v_candidates loop
  v_card:=private.attendance_v2_worker_binding_case_state(p_organization_id,v_id,false);
  if v_card is null then continue;end if;
  if cardinality(v_admitted)=20 then v_more:=true;exit;end if;
  v_admitted:=array_append(v_admitted,v_id);v_tasks:=v_tasks||jsonb_build_array(v_card-'reviewId');
 end loop;
 for v_i in 1..cardinality(v_admitted) loop
  if (private.attendance_v2_worker_binding_case_state(p_organization_id,v_admitted[v_i],false)-'reviewId') is distinct from v_tasks->(v_i-1) then return null;end if;
 end loop;
 if p_after_id is not null and private.attendance_v2_worker_binding_case_state(p_organization_id,p_after_id,false) is distinct from v_cursor then return null;end if;
 if v_more then
  if private.attendance_v2_worker_binding_case_state(p_organization_id,v_id,false) is null then return null;end if;
  v_next:=to_jsonb(v_admitted[20]);
 end if;
 if p_after_id is null and cardinality(v_admitted)=0 then return null;end if;
 if not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
 or not exists(select 1 from public.profiles p where (p.id,p.last_organization_id)=(v_actor,p_organization_id) and p.deleted_at is null)
 then return null;end if;
 return pg_catalog.jsonb_build_object('status','ready','tasks',v_tasks,'next',v_next);
exception when serialization_failure or deadlock_detected or data_exception then return null;
end $$;

create function private.attendance_v2_worker_binding_case_step(p_org uuid,p_case uuid,p_review uuid,p_token text,p_stage text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_worker_binding_cases%rowtype; s jsonb; t timestamptz; v_binding bigint; v_issuer private.attendance_v2_privilege_events%rowtype;
 held constant jsonb:='{"status":"held"}'::jsonb;
begin
 s:=private.attendance_v2_worker_binding_case_state(p_org,p_case,true);
 if s is null or s->>'stage' is distinct from p_stage or (s->>'reviewId')::uuid is distinct from p_review
 or not coalesce((s->>'canReauthenticateWithPassword')::boolean,false)
 or not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_org,p_case,null,p_review,p_token)
 then return held;end if;
 if private.attendance_v2_worker_binding_case_state(p_org,p_case,true) is distinct from s then raise check_violation;end if;
 select * into strict c from private.attendance_v2_worker_binding_cases q where q.case_id=p_case;
 t:=pg_catalog.clock_timestamp();
 if not private.attendance_v2_worker_binding_case_valid(c,t) then raise check_violation;end if;
 if p_stage='review' then
  insert into private.attendance_v2_worker_binding_case_confirmations values(p_case,auth.uid(),t);
 else
  insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,staff_id,
   assignment_version,employment_version,scope_basis_id,valid_from,valid_until,active,replaces_version)
  values(c.binding_id,c.organization_id,c.employer_id,c.office_id,'worker',c.worker_id,c.assignment_version,c.employment_version,
   c.source_basis_id,c.valid_from,c.valid_until,c.action='issue',c.prior_binding) returning version into v_binding;
  insert into private.attendance_v2_worker_binding_case_applications values(p_case,v_binding,auth.uid(),t);
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(p_org,auth.uid(),'attendance_v2.worker_binding.'||p_stage,'attendance_v2_worker_binding_case',p_case::text,
 auth.jwt()->>'session_id',p_review::text,'success',pg_catalog.jsonb_build_object('action',c.action));
 t:=pg_catalog.clock_timestamp();
 v_issuer:=private.attendance_v2_office_grant_issuer(c.organization_id,c.office_id,c.issuer_actor_id,t);
 if t>=c.expires_at or (t at time zone 'Asia/Tokyo')::date<>(c.recorded_at at time zone 'Asia/Tokyo')::date
 or not private.attendance_v2_privilege_session_at(t)
 or not exists(select 1 from public.profiles p where (p.id,p.last_organization_id)=(auth.uid(),p_org) and p.deleted_at is null)
 or (v_issuer.version,v_issuer.holder_person_id) is distinct from(c.issuer_version,c.issuer_person_id)
 or private.attendance_v2_ordinary_reviewer_pin(c.organization_id,c.employer_id,t,false) is distinct from c.reviewer_pin
 or not exists(select 1 from private.attendance_v2_office_controls m where (m.organization_id,m.state_version)=(p_org,c.mode_version)
 and (m.mode='formal' or c.action='revoke'))
 or (p_stage='review' and not private.attendance_v2_worker_binding_case_valid(c,t))
 or (p_stage='apply' and c.action='issue' and not private.attendance_v2_independent_worker_binding_current(v_binding,t))
 or (p_stage='apply' and c.action='revoke' and private.attendance_v2_privilege_binding_is_current(c.prior_binding,t))
 then raise check_violation;end if;
 return pg_catalog.jsonb_build_object('status',case when p_stage='review' then 'confirmed' else 'applied' end);
exception when data_exception or no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return held;
end $$;

-- Reserved protected basis cannot become a binding without exact confirmed
-- application in the same transaction. Existing legacy basis rows unchanged.
create function private.attendance_v2_worker_binding_reserved_basis_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_worker_binding_cases%rowtype;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.scope_basis_id::text,330331));
 select * into c from private.attendance_v2_worker_binding_cases q where q.source_basis_id=new.scope_basis_id;
 if not found then
  if exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.basis_id=new.scope_basis_id) then raise check_violation;end if;
  return new;
 end if;
 if (new.binding_id,new.organization_id,new.employer_id,new.office_id,new.binding_kind,new.staff_id,new.assignment_version,new.employment_version,
  new.payroll_version,new.valid_from,new.valid_until,new.active,new.replaces_version)
 is distinct from(c.binding_id,c.organization_id,c.employer_id,c.office_id,'worker',c.worker_id,c.assignment_version,c.employment_version,
  null::bigint,c.valid_from,c.valid_until,c.action='issue',c.prior_binding)
 or exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.case_id=c.case_id)
 or not exists(select 1 from private.attendance_v2_worker_binding_case_confirmations f where f.case_id=c.case_id and f.actor_id=c.reviewer_actor_id)
 then raise check_violation;end if;
 return new;
end $$;
create trigger attendance_v2_worker_binding_reserved_basis before insert on private.attendance_v2_privilege_bindings
for each row execute function private.attendance_v2_worker_binding_reserved_basis_guard();
create function private.attendance_v2_worker_binding_reserved_link_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_worker_binding_cases%rowtype;
begin
 select * into c from private.attendance_v2_worker_binding_cases q where q.source_basis_id=new.scope_basis_id;
 if not found then return new;end if;
 if not exists(select 1 from private.attendance_v2_worker_binding_case_applications a join private.attendance_v2_worker_binding_case_confirmations f
 on f.case_id=a.case_id where (a.case_id,a.binding_version,a.actor_id,f.actor_id)=(c.case_id,new.version,c.issuer_actor_id,c.reviewer_actor_id)
 and c.recorded_at<=f.confirmed_at and f.confirmed_at<=a.recorded_at and a.recorded_at<c.expires_at)
 then raise check_violation;end if;return new;
end $$;
create constraint trigger attendance_v2_worker_binding_reserved_link after insert on private.attendance_v2_privilege_bindings
 deferrable initially deferred for each row execute function private.attendance_v2_worker_binding_reserved_link_guard();

create function public.confirm_attendance_v2_worker_binding_case(p_organization_id uuid,p_case_id uuid,p_review_id uuid,p_reauth_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
 select private.attendance_v2_worker_binding_case_step(p_organization_id,p_case_id,p_review_id,p_reauth_token,'review')
$$;
create function public.apply_attendance_v2_worker_binding_case(p_organization_id uuid,p_case_id uuid,p_review_id uuid,p_reauth_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
 select private.attendance_v2_worker_binding_case_step(p_organization_id,p_case_id,p_review_id,p_reauth_token,'apply')
$$;
revoke all on function private.attendance_v2_worker_binding_case_state(uuid,uuid,boolean),
 private.attendance_v2_worker_binding_case_step(uuid,uuid,uuid,text,text),
 private.attendance_v2_worker_binding_reserved_basis_guard(),private.attendance_v2_worker_binding_reserved_link_guard(),
 public.read_attendance_v2_worker_binding_case(uuid,uuid),public.list_attendance_v2_worker_binding_tasks(uuid,uuid),
 public.confirm_attendance_v2_worker_binding_case(uuid,uuid,uuid,text),public.apply_attendance_v2_worker_binding_case(uuid,uuid,uuid,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_worker_binding_case(uuid,uuid),public.list_attendance_v2_worker_binding_tasks(uuid,uuid),
 public.confirm_attendance_v2_worker_binding_case(uuid,uuid,uuid,text),public.apply_attendance_v2_worker_binding_case(uuid,uuid,uuid,text) to authenticated;
