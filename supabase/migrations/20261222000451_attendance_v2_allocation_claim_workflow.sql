-- #303 protected claimant Web/Supabase boundary. Same immutable current
-- source at submission, independent decision and later readback.
create function private.attendance_v2_allocation_claim_open(o private.attendance_v2_allocation_claim_offers)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(o.offer_id is not null
  and not exists(select 1 from private.attendance_v2_allocation_claim_offers n where n.previous_id=o.offer_id)
  and not exists(select 1 from private.attendance_v2_allocation_claim_withdrawals w where w.offer_id=o.offer_id)
  and (select count(*) from private.attendance_v2_allocation_claim_materials m where m.offer_id=o.offer_id and
   (m.evidence_id,m.purpose) in ((o.source_id,'source'),(o.policy_basis_id,'policy'),(o.independent_basis_id,'independent')))=3,false)
$$;

-- Metadata authorization before any employer lock. Historical receipts are
-- independent of their original actor's later expiry; current view/confirm
-- rights still have to be proved and old source versions are never current.
create function private.attendance_v2_allocation_claim_actor_state(o private.attendance_v2_allocation_claim_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare actor uuid:=auth.uid();s private.attendance_v2_allocation_claim_submissions%rowtype;
 r private.attendance_v2_allocation_claim_reviews%rowtype;g private.attendance_v2_privilege_events%rowtype;
 sg private.attendance_v2_privilege_events%rowtype;cg private.attendance_v2_privilege_events%rowtype;
 op text;phase text;pin bigint;cnt bigint;action_ref uuid;deadline timestamptz;
begin
 if actor is null or private.attendance_v2_allocation_claim_open(o) is distinct from true then return null;end if;
 select x.* into s from private.attendance_v2_allocation_claim_submissions x where x.offer_id=o.offer_id;
 select x.* into r from private.attendance_v2_allocation_claim_reviews x where x.offer_id=o.offer_id;
 if s.offer_id is not null and ((s.actor_id,s.person_id,s.grant_version) is distinct from (o.subject_actor_id,o.subject_person_id,o.submit_grant)
   or private.attendance_v2_allocation_operand(o.valuation_unit,s.operand) is distinct from true
   or s.submitted_at<o.recorded_at or s.submitted_at>=o.submit_until or s.submitted_at>p_at) then return null;end if;
 if r.offer_id is not null and ((r.actor_id,r.person_id,r.grant_version) is distinct from (o.confirmer_actor_id,o.confirmer_person_id,o.confirm_grant)
   or (r.actor_id=s.actor_id or r.person_id=s.person_id) or r.recorded_at<s.submitted_at or r.recorded_at>p_at) then return null;end if;
 if actor=o.subject_actor_id then
   op:='payroll-allocation-view-own';
   phase:=case when r.offer_id is not null then r.decision when s.offer_id is not null then 'pending' else 'submit' end;
 elsif actor=o.confirmer_actor_id and s.offer_id is not null and r.offer_id is null then
   op:='payroll-allocation-confirm';pin:=o.confirm_grant;phase:='confirm';
 elsif r.decision='confirmed' then
   op:='payroll-allocation-read';phase:='confirmed';
 else return null;end if;
 if pin is null then
   select count(*),min(e.version) into cnt,pin from private.attendance_v2_privilege_events e
   where (e.organization_id,e.employer_id,e.binding_version,e.holder_actor_id,e.operation,e.kind)=
    (o.organization_id,o.employer_id,o.worker_binding,actor,op,'grant')
    and e.scope_from<=o.work_date and e.scope_until>o.work_date
    and (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version;
   if cnt<>1 then return null;end if;
 end if;
 g:=private.attendance_v2_allocation_claim_grant(o,op,pin,p_at);
 if g.version is null or g.holder_actor_id is distinct from actor then return null;end if;
 if phase in ('submit','confirm') then
   sg:=private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-submit-own',o.submit_grant,p_at);
   cg:=private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-confirm',o.confirm_grant,p_at);
   if sg.version is null or cg.version is null or (sg.holder_actor_id,sg.holder_person_id,cg.holder_actor_id,cg.holder_person_id)
     is distinct from (o.subject_actor_id,o.subject_person_id,o.confirmer_actor_id,o.confirmer_person_id)
     or (phase='submit' and (p_at>=o.submit_until or sg.version=g.version)) then return null;end if;
   action_ref:=case when phase='submit' then o.submit_ref else o.confirm_ref end;
 end if;
 -- Live access never crosses midnight without a fresh authorization read.
 deadline:=least(g.valid_until,(p_at at time zone 'Asia/Tokyo')::date+1)::timestamp at time zone 'Asia/Tokyo';
 if phase in ('submit','confirm') then
  deadline:=least(deadline,least(sg.valid_until,cg.valid_until)::timestamp at time zone 'Asia/Tokyo');
  if phase='submit' then deadline:=least(deadline,o.submit_until);end if;
 end if;
 if deadline<=p_at then return null;end if;
 return pg_catalog.jsonb_build_object('stage',phase,'operation',op,'grantVersion',g.version,'actionId',action_ref,
   'submitGrant',sg.version,'confirmGrant',cg.version,'operand',s.operand,'expiresAt',deadline);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end$$;

create function private.attendance_v2_allocation_claim_browser_proof(o private.attendance_v2_allocation_claim_offers,
 st jsonb,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype;ig private.attendance_v2_privilege_events%rowtype;
 submit_role private.attendance_v2_privilege_events%rowtype;submit_issuer private.attendance_v2_privilege_events%rowtype;
 confirm_role private.attendance_v2_privilege_events%rowtype;confirm_issuer private.attendance_v2_privilege_events%rowtype;
 rel text;proof jsonb;submit_proof jsonb;expected int;locked int;today date:=(p_at at time zone 'Asia/Tokyo')::date;
begin
 if st is null or private.attendance_v2_privilege_session_at(p_at) is distinct from true
  or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=o.organization_id and p.deleted_at is null) then return null;end if;
 rel:=case when st->>'operation'='payroll-allocation-view-own' then 'own' else 'other' end;
 g:=private.attendance_v2_allocation_claim_grant(o,st->>'operation',(st->>'grantVersion')::bigint,p_at);
 if g.version is null or g.holder_actor_id is distinct from auth.uid() then return null;end if;
 ig:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
 if ig.version is null or ig.kind is distinct from 'responsible' then return null;end if;
 if st->>'stage' in ('submit','confirm') then
  submit_role:=private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-submit-own',o.submit_grant,p_at);
  confirm_role:=private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-confirm',o.confirm_grant,p_at);
  if submit_role.version is null or confirm_role.version is null or
   (submit_role.holder_actor_id,submit_role.holder_person_id,confirm_role.holder_actor_id,confirm_role.holder_person_id)
   is distinct from (o.subject_actor_id,o.subject_person_id,o.confirmer_actor_id,o.confirmer_person_id) then return null;end if;
  submit_issuer:=private.attendance_v2_privilege_current_event(submit_role.basis_version,p_at);
  confirm_issuer:=private.attendance_v2_privilege_current_event(confirm_role.basis_version,p_at);
  if submit_issuer.version is null or submit_issuer.kind is distinct from 'responsible'
   or confirm_issuer.version is null or confirm_issuer.kind is distinct from 'responsible' then return null;end if;
 end if;
 -- Include both independent action actors and their respective issuers during a write.
 select count(distinct q.actor)::integer into expected from unnest(array[auth.uid(),o.subject_actor_id,ig.holder_actor_id,
   submit_role.holder_actor_id,submit_issuer.holder_actor_id,confirm_role.holder_actor_id,confirm_issuer.holder_actor_id]) q(actor);
 perform 1 from auth.users u where u.id in(auth.uid(),o.subject_actor_id,ig.holder_actor_id,
   submit_role.holder_actor_id,submit_issuer.holder_actor_id,confirm_role.holder_actor_id,confirm_issuer.holder_actor_id)
  and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at) order by u.id for share;
 get diagnostics locked=row_count;if locked<>expected then return null;end if;
 perform 1 from public.organization_members m where m.organization_id=o.organization_id
  and m.user_id in(auth.uid(),o.subject_actor_id,ig.holder_actor_id,submit_role.holder_actor_id,submit_issuer.holder_actor_id,
   confirm_role.holder_actor_id,confirm_issuer.holder_actor_id) order by m.user_id for share;
 get diagnostics locked=row_count;if locked<>expected then return null;end if;
 proof:=private.attendance_v2_privilege_read_candidate(o.organization_id,o.employer_id,g.version,o.worker_binding,
   st->>'operation',rel,o.work_date,o.work_date+1,o.mode_version,today);
 if proof is null or proof->'designationVersion' is distinct from to_jsonb(ig.version) then return null;end if;
 if st->>'stage'='submit' then
  submit_proof:=private.attendance_v2_privilege_read_candidate(o.organization_id,o.employer_id,submit_role.version,o.worker_binding,
    'payroll-allocation-submit-own','own',o.work_date,o.work_date+1,o.mode_version,today);
  if submit_proof is null or submit_proof->'designationVersion' is distinct from to_jsonb(submit_issuer.version) then return null;end if;
 end if;
 return pg_catalog.jsonb_build_object('view',proof,'submit',submit_proof,
   'submitIssuer',submit_issuer.version,'confirmIssuer',confirm_issuer.version);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end$$;

create function private.attendance_v2_allocation_claim_case(p_org uuid,p_offer uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare actor uuid:=auth.uid();o private.attendance_v2_allocation_claim_offers%rowtype;
 st jsonb;basis jsonb;proof jsonb;label text;t timestamptz;phase text;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or actor is null or auth.role() is distinct from 'authenticated'
   or auth.jwt()->>'client_id' is not null or private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) is distinct from true
   or not exists(select 1 from public.profiles p where p.id=actor and p.last_organization_id=p_org and p.deleted_at is null) then return null;end if;
 select x.* into o from private.attendance_v2_allocation_claim_offers x where (x.organization_id,x.offer_id)=(p_org,p_offer);
 if not found then return null;end if;
 st:=private.attendance_v2_allocation_claim_actor_state(o,pg_catalog.clock_timestamp());
 if st is null or (p_write and st->>'stage' not in ('submit','confirm')) then return null;end if;
 if p_write then perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for no key update;
 else perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for share;end if;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls x where (x.organization_id,x.state_version,x.mode)=(p_org,o.mode_version,'formal') for share;
 if not found or private.attendance_v2_privilege_lock_session() is distinct from true then return null;end if;
 perform 1 from public.profiles p where p.id=actor and p.last_organization_id=p_org and p.deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from public.organizations p where p.id=p_org and p.deleted_at is null for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if private.attendance_v2_allocation_claim_actor_state(o,t) is distinct from st then return null;end if;
 proof:=private.attendance_v2_allocation_claim_browser_proof(o,st,t);
 if proof is null then return null;end if;
 basis:=private.attendance_v2_allocation_claim_basis(o,pg_catalog.clock_timestamp());
 if basis is null or private.attendance_v2_month_close_hash(basis) is distinct from o.basis_pin then return null;end if;
 label:=private.attendance_v2_ordinary_staff_label(p_org,o.employer_id,o.worker_id,o.assignment_version,o.subject_actor_id,pg_catalog.clock_timestamp(),true);
 if label is null then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if private.attendance_v2_allocation_claim_basis(o,t) is distinct from basis
   or private.attendance_v2_allocation_claim_actor_state(o,pg_catalog.clock_timestamp()) is distinct from st
   or private.attendance_v2_ordinary_staff_label(p_org,o.employer_id,o.worker_id,o.assignment_version,o.subject_actor_id,pg_catalog.clock_timestamp(),false) is distinct from label
   or private.attendance_v2_allocation_claim_browser_proof(o,st,pg_catalog.clock_timestamp()) is distinct from proof
   or (st->>'expiresAt')::timestamptz<=pg_catalog.clock_timestamp() then return null;end if;
 phase:=st->>'stage';
 -- No raw report/occurrence/source/master/policy IDs, wages or receipt images.
 -- Only the pin-checked label, work day, classification and the worker operand.
 return pg_catalog.jsonb_build_object('status','ready','caseId',o.offer_id,'stage',phase,'workerLabel',label,'workDate',o.work_date,
   'periodFrom',o.period_from,'periodUntil',o.period_until,'itemLabel',o.item_label,'kind',o.item_kind,'unit',o.valuation_unit,
   'operand',st->'operand','replacesPrior',o.previous_id is not null,'expiresAt',st->'expiresAt','actionId',st->'actionId',
   'canReauthenticateWithPassword',phase in ('submit','confirm') and public.current_user_has_password());
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

create function public.read_attendance_v2_allocation_claim(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb;
begin
 v:=private.attendance_v2_allocation_claim_case(p_organization_id,p_case_id,false);
 return coalesce(v,'{"status":"denied"}'::jsonb);
end$$;

-- Read-only, purpose-scoped inbox with bounded continuation. Start from a
-- live authorized cursor, not a guessed raw ID. Do not return totals or any
-- metadata of denied/expired/stale cases; proposal values appear in detail only.
create function public.list_attendance_v2_allocation_claims(p_organization_id uuid,p_after uuid default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid();t timestamptz:=pg_catalog.clock_timestamp();o private.attendance_v2_allocation_claim_offers%rowtype;
 ids uuid[]:=array[]::uuid[];candidate_count integer:=0;overflow boolean:=false;selected_id uuid;v jsonb;card jsonb;cards jsonb:='[]'::jsonb;next_cursor uuid;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or actor is null or auth.role() is distinct from 'authenticated'
  or auth.jwt()->>'client_id' is not null or private.attendance_v2_privilege_session_at(t) is distinct from true
  or not exists(select 1 from public.profiles p where p.id=actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
 then return '{"status":"denied"}'::jsonb;end if;
 if p_after is not null then
  select x.* into o from private.attendance_v2_allocation_claim_offers x where (x.organization_id,x.offer_id)=(p_organization_id,p_after);
  if o.offer_id is null or private.attendance_v2_allocation_claim_actor_state(o,t) is null then return '{"status":"denied"}'::jsonb;end if;
 end if;
 for o in select x.* from private.attendance_v2_allocation_claim_offers x
   where x.organization_id=p_organization_id and (p_after is null or x.offer_id>p_after)
    and not exists(select 1 from private.attendance_v2_allocation_claim_offers n where n.previous_id=x.offer_id)
    and not exists(select 1 from private.attendance_v2_allocation_claim_withdrawals w where w.offer_id=x.offer_id)
    and exists(select 1 from private.attendance_v2_privilege_events g where
      (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.mode_version)=(x.organization_id,x.employer_id,x.worker_binding,actor,'grant',x.mode_version)
      and g.scope_from<=x.work_date and g.scope_until>x.work_date
      and (private.attendance_v2_privilege_current_event(g.version,t)).version=g.version
      and ((g.operation='payroll-allocation-view-own' and g.relation='own' and actor=x.subject_actor_id)
       or (g.operation='payroll-allocation-confirm' and g.relation='other' and actor=x.confirmer_actor_id and g.version=x.confirm_grant
         and exists(select 1 from private.attendance_v2_allocation_claim_submissions q where q.offer_id=x.offer_id)
         and not exists(select 1 from private.attendance_v2_allocation_claim_reviews q where q.offer_id=x.offer_id))
       or (g.operation='payroll-allocation-read' and g.relation='other' and exists(select 1 from private.attendance_v2_allocation_claim_reviews q where q.offer_id=x.offer_id and q.decision='confirmed'))))
   order by x.offer_id limit 101 loop
  candidate_count:=candidate_count+1;
  if candidate_count>100 then overflow:=true;exit;end if;
  if private.attendance_v2_allocation_claim_actor_state(o,t) is not null then ids:=array_append(ids,o.offer_id);end if;
 end loop;
 -- Deterministic employer lock order even when multiple subjects are in queue.
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id in
  (select x.employer_id from private.attendance_v2_allocation_claim_offers x where x.offer_id=any(ids)
    or (p_after is not null and x.offer_id=p_after)) order by e.employer_id for share;
 if p_after is not null and private.attendance_v2_allocation_claim_case(p_organization_id,p_after,false) is null then return '{"status":"denied"}'::jsonb;end if;
 foreach selected_id in array ids loop
  v:=private.attendance_v2_allocation_claim_case(p_organization_id,selected_id,false);
  if v is null then continue;end if;
  if jsonb_array_length(cards)=20 then next_cursor:=(cards->19->>'caseId')::uuid;exit;end if;
  cards:=cards||pg_catalog.jsonb_build_array(v-'status'-'operand'-'actionId'-'canReauthenticateWithPassword');
 end loop;
 for card in select value from jsonb_array_elements(cards) loop
  v:=private.attendance_v2_allocation_claim_case(p_organization_id,(card->>'caseId')::uuid,false);
  if v is null or (v-'status'-'operand'-'actionId'-'canReauthenticateWithPassword') is distinct from card then return '{"status":"denied"}'::jsonb;end if;
 end loop;
 if next_cursor is not null and private.attendance_v2_allocation_claim_case(p_organization_id,selected_id,false) is null then return '{"status":"denied"}'::jsonb;end if;
 if (overflow and next_cursor is null) or cards='[]'::jsonb or private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) is distinct from true
  or not exists(select 1 from public.profiles p where p.id=actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
  or exists(select 1 from jsonb_array_elements(cards) c(v) where (c.v->>'expiresAt')::timestamptz<=pg_catalog.clock_timestamp())
 then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','tasks',cards,'nextCursor',next_cursor);
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end$$;

-- Reauthentication is bound to the exact protected stage and case. Browser
-- form cannot select organization/worker/source/item or derive a payable
-- amount. The submitter chooses the measured operand; confirmation signs the
-- immutable exact submitted operand after checking the original separately.
create function public.act_attendance_v2_allocation_claim(p_organization_id uuid,p_case_id uuid,p_action_id uuid,
 p_stage text,p_operand text,p_decision text,p_reauth_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_allocation_claim_offers%rowtype;st jsonb;view0 jsonb;basis jsonb;proof jsonb;
 actor uuid:=auth.uid();t timestamptz;event_action text;g private.attendance_v2_privilege_events%rowtype;
begin
 if p_stage is null or p_stage not in ('submit','confirm') or p_action_id is null
   or (p_stage='submit' and (p_operand is null or p_decision is not null))
   or (p_stage='confirm' and (p_operand is not null or p_decision is null or p_decision not in ('confirmed','returned')))
 then return '{"status":"held"}'::jsonb;end if;
 view0:=private.attendance_v2_allocation_claim_case(p_organization_id,p_case_id,true);
 if view0 is null or (view0->>'stage',view0->>'actionId') is distinct from (p_stage,p_action_id::text)
   or view0->'canReauthenticateWithPassword' is distinct from 'true'::jsonb then return '{"status":"held"}'::jsonb;end if;
 select * into strict o from private.attendance_v2_allocation_claim_offers x where (x.organization_id,x.offer_id)=(p_organization_id,p_case_id);
 if p_stage='submit' and private.attendance_v2_allocation_operand(o.valuation_unit,p_operand) is distinct from true then return '{"status":"held"}'::jsonb;end if;
 if private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,p_case_id,null,p_action_id,p_reauth_token) is distinct from true
 then return '{"status":"held"}'::jsonb;end if;
 if private.attendance_v2_allocation_claim_case(p_organization_id,p_case_id,true) is distinct from view0 then raise check_violation;end if;
 t:=pg_catalog.clock_timestamp();
 st:=private.attendance_v2_allocation_claim_actor_state(o,t);
 basis:=private.attendance_v2_allocation_claim_basis(o,t);
 proof:=private.attendance_v2_allocation_claim_browser_proof(o,st,t);
 if st is null or st->>'stage' is distinct from p_stage or st->>'actionId' is distinct from p_action_id::text
   or basis is null or private.attendance_v2_month_close_hash(basis) is distinct from o.basis_pin or proof is null
 then raise check_violation;end if;
 if p_stage='submit' then
  g:=private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-submit-own',o.submit_grant,t);
  if g.version is null or g.holder_actor_id is distinct from actor then raise check_violation;end if;
  insert into private.attendance_v2_allocation_claim_submissions values(o.offer_id,actor,o.subject_person_id,o.submit_grant,p_operand,t);
  event_action:='submitted';
 else
  g:=private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-confirm',o.confirm_grant,t);
  if g.version is null or (g.holder_actor_id,g.holder_person_id) is distinct from (actor,o.confirmer_person_id)
     or actor=o.subject_actor_id or g.holder_person_id=o.subject_person_id then raise check_violation;end if;
  insert into private.attendance_v2_allocation_claim_reviews values(o.offer_id,actor,o.confirmer_person_id,o.confirm_grant,p_decision,t);
  event_action:=p_decision;
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(o.organization_id,actor,'attendance_v2.allocation-claim.'||event_action,'attendance_v2_allocation_claim',o.offer_id::text,
  auth.jwt()->>'session_id',p_action_id::text,'success',pg_catalog.jsonb_build_object('verificationOnly',true,'modeVersion',o.mode_version));
 t:=pg_catalog.clock_timestamp();
 if private.attendance_v2_allocation_claim_open(o) is distinct from true
  or private.attendance_v2_allocation_claim_basis(o,t) is distinct from basis
  or private.attendance_v2_ordinary_staff_label(o.organization_id,o.employer_id,o.worker_id,o.assignment_version,o.subject_actor_id,pg_catalog.clock_timestamp(),false) is distinct from (view0->>'workerLabel')
  or private.attendance_v2_allocation_claim_browser_proof(o,st,pg_catalog.clock_timestamp()) is distinct from proof
  or (private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-submit-own',o.submit_grant,pg_catalog.clock_timestamp())).version is distinct from o.submit_grant
  or (private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-confirm',o.confirm_grant,pg_catalog.clock_timestamp())).version is distinct from o.confirm_grant
  or (st->>'expiresAt')::timestamptz<=pg_catalog.clock_timestamp()
 then raise check_violation;end if;
 return pg_catalog.jsonb_build_object('status',event_action);
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;

revoke all on function private.attendance_v2_allocation_claim_open(private.attendance_v2_allocation_claim_offers),
 private.attendance_v2_allocation_claim_actor_state(private.attendance_v2_allocation_claim_offers,timestamptz),
 private.attendance_v2_allocation_claim_browser_proof(private.attendance_v2_allocation_claim_offers,jsonb,timestamptz),
 private.attendance_v2_allocation_claim_case(uuid,uuid,boolean),
 public.read_attendance_v2_allocation_claim(uuid,uuid),
 public.list_attendance_v2_allocation_claims(uuid,uuid),
 public.act_attendance_v2_allocation_claim(uuid,uuid,uuid,text,text,text,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_allocation_claim(uuid,uuid),
 public.list_attendance_v2_allocation_claims(uuid,uuid),
 public.act_attendance_v2_allocation_claim(uuid,uuid,uuid,text,text,text,text) to authenticated;
