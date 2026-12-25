-- Protected unit-policy presentation and independent human confirmation.
-- No claim quantity or receipt content is returned to a value-source role.
create function private.attendance_v2_allocation_value_actor_state(o private.attendance_v2_allocation_value_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare actor uuid:=auth.uid();p private.attendance_v2_allocation_value_proposals%rowtype;c private.attendance_v2_allocation_value_confirmations%rowtype;
 g private.attendance_v2_privilege_events%rowtype;pg private.attendance_v2_privilege_events%rowtype;cg private.attendance_v2_privilege_events%rowtype;
 pin bigint;phase text;op text;n bigint;action_ref uuid;deadline timestamptz;
begin
 if actor is null or private.attendance_v2_allocation_value_open(o) is distinct from true then return null;end if;
 select x.* into p from private.attendance_v2_allocation_value_proposals x where x.offer_id=o.offer_id;
 select x.* into c from private.attendance_v2_allocation_value_confirmations x where x.offer_id=o.offer_id;
 if p.offer_id is not null and ((p.actor_id,p.person_id,p.grant_version) is distinct from (o.proposer_actor,o.proposer_person,o.proposer_grant)
  or p.proposed_at<o.recorded_at or p.proposed_at>=o.expires_at or p.proposed_at>p_at) then return null;end if;
 if c.offer_id is not null and ((c.actor_id,c.person_id,c.grant_version) is distinct from (o.confirmer_actor,o.confirmer_person,o.confirmer_grant)
  or c.actor_id=p.actor_id or c.person_id=p.person_id or c.confirmed_at<p.proposed_at or c.confirmed_at>=o.expires_at or c.confirmed_at>p_at) then return null;end if;
 if c.offer_id is not null then
  phase:='confirmed';op:='payroll-ordinary-value-read';
  select count(*),min(e.version) into n,pin from private.attendance_v2_privilege_events e where
   (e.organization_id,e.employer_id,e.binding_version,e.holder_actor_id,e.operation,e.relation,e.kind)=
   (o.organization_id,o.employer_id,o.payroll_binding,actor,op,'other','grant')
   and e.scope_from<=o.period_from and e.scope_until>=o.period_until
   and (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version;
  if n<>1 then return null;end if;
 elsif actor=o.proposer_actor then
  pin:=o.proposer_grant;op:='payroll-ordinary-value-propose';
  if p.offer_id is not null then phase:='pending';else phase:='propose';action_ref:=o.propose_ref;end if;
 elsif actor=o.confirmer_actor and p.offer_id is not null then
  pin:=o.confirmer_grant;op:='payroll-ordinary-value-confirm';phase:='confirm';action_ref:=o.confirm_ref;
 else return null;end if;
 g:=private.attendance_v2_allocation_value_grant(o,op,pin,p_at);
 if g.version is null or g.holder_actor_id is distinct from actor then return null;end if;
 deadline:=least(g.valid_until,(p_at at time zone 'Asia/Tokyo')::date+1)::timestamp at time zone 'Asia/Tokyo';
 if phase<>'confirmed' then
  pg:=private.attendance_v2_allocation_value_grant(o,'payroll-ordinary-value-propose',o.proposer_grant,p_at);
  cg:=private.attendance_v2_allocation_value_grant(o,'payroll-ordinary-value-confirm',o.confirmer_grant,p_at);
  if pg.version is null or cg.version is null or
   (pg.holder_actor_id,pg.holder_person_id,cg.holder_actor_id,cg.holder_person_id) is distinct from
     (o.proposer_actor,o.proposer_person,o.confirmer_actor,o.confirmer_person) then return null;end if;
  deadline:=least(deadline,least(pg.valid_until,cg.valid_until)::timestamp at time zone 'Asia/Tokyo',o.expires_at);
 end if;
 if deadline<=p_at then return null;end if;
 return pg_catalog.jsonb_build_object('stage',phase,'operation',op,'grantVersion',g.version,'actionId',action_ref,'expiresAt',deadline,
  'proposerGrant',pg.version,'confirmerGrant',cg.version);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end$$;

create function private.attendance_v2_allocation_value_browser_proof(o private.attendance_v2_allocation_value_offers,st jsonb,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype;issuer private.attendance_v2_privilege_events%rowtype;
 pg private.attendance_v2_privilege_events%rowtype;cg private.attendance_v2_privilege_events%rowtype;
 pi private.attendance_v2_privilege_events%rowtype;ci private.attendance_v2_privilege_events%rowtype;
 principals uuid[];expected integer;locked integer;proof jsonb;today date:=(p_at at time zone 'Asia/Tokyo')::date;
begin
 if st is null or private.attendance_v2_privilege_session_at(p_at) is distinct from true
  or not exists(select 1 from public.profiles x where x.id=auth.uid() and x.last_organization_id=o.organization_id and x.deleted_at is null) then return null;end if;
 g:=private.attendance_v2_allocation_value_grant(o,st->>'operation',(st->>'grantVersion')::bigint,p_at);
 if g.version is null or g.holder_actor_id is distinct from auth.uid() then return null;end if;
 issuer:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
 if issuer.version is null or issuer.kind is distinct from 'responsible' then return null;end if;
 if st->>'stage'<>'confirmed' then
  pg:=private.attendance_v2_allocation_value_grant(o,'payroll-ordinary-value-propose',o.proposer_grant,p_at);
  cg:=private.attendance_v2_allocation_value_grant(o,'payroll-ordinary-value-confirm',o.confirmer_grant,p_at);
  if pg.version is null or cg.version is null or
   (pg.holder_actor_id,pg.holder_person_id,cg.holder_actor_id,cg.holder_person_id) is distinct from
     (o.proposer_actor,o.proposer_person,o.confirmer_actor,o.confirmer_person) then return null;end if;
  pi:=private.attendance_v2_privilege_current_event(pg.basis_version,p_at);
  ci:=private.attendance_v2_privilege_current_event(cg.basis_version,p_at);
  if pi.version is null or ci.version is null or pi.kind is distinct from 'responsible' or ci.kind is distinct from 'responsible' then return null;end if;
 end if;
 principals:=array[g.holder_actor_id,issuer.holder_actor_id,o.subject_actor_id,pg.holder_actor_id,cg.holder_actor_id,pi.holder_actor_id,ci.holder_actor_id];
 select count(distinct x.id)::integer into expected from unnest(principals) x(id);
 perform 1 from auth.users u where u.id=any(principals) and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at) order by u.id for share;
 get diagnostics locked=row_count;if locked<>expected then return null;end if;
 perform 1 from public.organization_members m where m.organization_id=o.organization_id and m.user_id=any(principals) order by m.user_id for share;
 get diagnostics locked=row_count;if locked<>expected then return null;end if;
 proof:=private.attendance_v2_privilege_read_candidate(o.organization_id,o.employer_id,g.version,o.payroll_binding,st->>'operation','other',
   o.period_from,o.period_until,o.mode_version,today);
 if proof is null or proof->'designationVersion' is distinct from to_jsonb(issuer.version) then return null;end if;
 return pg_catalog.jsonb_build_object('grant',proof,'proposerIssuer',pi.version,'confirmerIssuer',ci.version);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end$$;

create function private.attendance_v2_allocation_value_policy_case(p_org uuid,p_offer uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare actor uuid:=auth.uid();o private.attendance_v2_allocation_value_offers%rowtype;st jsonb;basis jsonb;proof jsonb;t timestamptz;label text;phase text;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or actor is null or auth.role() is distinct from 'authenticated'
  or auth.jwt()->>'client_id' is not null or private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) is distinct from true
  or not exists(select 1 from public.profiles x where x.id=actor and x.last_organization_id=p_org and x.deleted_at is null) then return null;end if;
 select x.* into o from private.attendance_v2_allocation_value_offers x where (x.organization_id,x.offer_id)=(p_org,p_offer);
 if not found then return null;end if;
 st:=private.attendance_v2_allocation_value_actor_state(o,pg_catalog.clock_timestamp());
 if st is null or (p_write and st->>'stage' not in ('propose','confirm')) then return null;end if;
 if p_write then perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for no key update;
 else perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for share;end if;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls x where (x.organization_id,x.state_version,x.mode)=(p_org,o.mode_version,'formal') for share;
 if not found or private.attendance_v2_privilege_lock_session() is distinct from true then return null;end if;
 perform 1 from public.profiles x where x.id=actor and x.last_organization_id=p_org and x.deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from public.organizations x where x.id=p_org and x.deleted_at is null for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if private.attendance_v2_allocation_value_actor_state(o,t) is distinct from st then return null;end if;
 proof:=private.attendance_v2_allocation_value_browser_proof(o,st,t);
 if proof is null then return null;end if;
 basis:=private.attendance_v2_allocation_value_basis(o,pg_catalog.clock_timestamp());
 if basis is null or private.attendance_v2_month_close_hash(basis) is distinct from o.basis_pin then return null;end if;
 label:=private.attendance_v2_ordinary_staff_label(p_org,o.employer_id,o.worker_id,o.assignment_version,o.subject_actor_id,pg_catalog.clock_timestamp(),true);
 if label is null then return null;end if;
 if private.attendance_v2_allocation_value_basis(o,pg_catalog.clock_timestamp()) is distinct from basis
  or private.attendance_v2_allocation_value_actor_state(o,pg_catalog.clock_timestamp()) is distinct from st
  or private.attendance_v2_ordinary_staff_label(p_org,o.employer_id,o.worker_id,o.assignment_version,o.subject_actor_id,pg_catalog.clock_timestamp(),false) is distinct from label
  or private.attendance_v2_allocation_value_browser_proof(o,st,pg_catalog.clock_timestamp()) is distinct from proof
  or (st->>'expiresAt')::timestamptz<=pg_catalog.clock_timestamp() then return null;end if;
 phase:=st->>'stage';
 return pg_catalog.jsonb_build_object('status','ready','caseId',o.offer_id,'stage',phase,'workerLabel',label,
  'periodFrom',o.period_from,'periodUntil',o.period_until,'itemLabel',o.item_label,'kind',o.item_kind,'unit',o.valuation_unit,'method',o.method,
  'unitYen',o.unit_yen,'basisTreatment',basis->'item'->'basisTreatment','replacesPrior',o.previous_id is not null,
  'expiresAt',st->'expiresAt','actionId',st->'actionId',
  'canReauthenticateWithPassword',phase in ('propose','confirm') and public.current_user_has_password());
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

create function public.read_attendance_v2_allocation_value_policy(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
 return coalesce(private.attendance_v2_allocation_value_policy_case(p_organization_id,p_case_id,false),'{"status":"denied"}'::jsonb);
end$$;

-- At most twenty currently authorized policy tasks; no total or claim/amount
-- in inbox. The source-policy receipt remains separately held by its custodian.
create function public.list_attendance_v2_allocation_value_policies(p_organization_id uuid,p_after uuid default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare actor uuid:=auth.uid();t timestamptz:=pg_catalog.clock_timestamp();o private.attendance_v2_allocation_value_offers%rowtype;
 ids uuid[]:=array[]::uuid[];candidate_count integer:=0;overflow boolean:=false;selected_id uuid;cards jsonb:='[]'::jsonb;v jsonb;card jsonb;next_cursor uuid;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or actor is null or auth.role() is distinct from 'authenticated'
  or auth.jwt()->>'client_id' is not null or private.attendance_v2_privilege_session_at(t) is distinct from true
  or not exists(select 1 from public.profiles p where p.id=actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
 then return '{"status":"denied"}'::jsonb;end if;
 if p_after is not null then
  select x.* into o from private.attendance_v2_allocation_value_offers x where (x.organization_id,x.offer_id)=(p_organization_id,p_after);
  if o.offer_id is null or private.attendance_v2_allocation_value_actor_state(o,t) is null then return '{"status":"denied"}'::jsonb;end if;
 end if;
 for o in select x.* from private.attendance_v2_allocation_value_offers x where x.organization_id=p_organization_id and (p_after is null or x.offer_id>p_after)
  and not exists(select 1 from private.attendance_v2_allocation_value_offers n where n.previous_id=x.offer_id)
  and not exists(select 1 from private.attendance_v2_allocation_value_withdrawals w where w.offer_id=x.offer_id)
  and exists(select 1 from private.attendance_v2_privilege_events g where
   (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation,g.mode_version)=(x.organization_id,x.employer_id,x.payroll_binding,actor,'grant','other',x.mode_version)
   and g.scope_from<=x.period_from and g.scope_until>=x.period_until and (private.attendance_v2_privilege_current_event(g.version,t)).version=g.version
   and ((actor=x.proposer_actor and g.operation='payroll-ordinary-value-propose' and g.version=x.proposer_grant and not exists(select 1 from private.attendance_v2_allocation_value_confirmations a where a.offer_id=x.offer_id))
     or (actor=x.confirmer_actor and g.operation='payroll-ordinary-value-confirm' and g.version=x.confirmer_grant and exists(select 1 from private.attendance_v2_allocation_value_proposals a where a.offer_id=x.offer_id)
        and not exists(select 1 from private.attendance_v2_allocation_value_confirmations a where a.offer_id=x.offer_id))
     or (g.operation='payroll-ordinary-value-read' and exists(select 1 from private.attendance_v2_allocation_value_confirmations a where a.offer_id=x.offer_id))))
  order by x.offer_id limit 101 loop
   candidate_count:=candidate_count+1;if candidate_count>100 then overflow:=true;exit;end if;
   if private.attendance_v2_allocation_value_actor_state(o,t) is not null then ids:=array_append(ids,o.offer_id);end if;
 end loop;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id in
  (select x.employer_id from private.attendance_v2_allocation_value_offers x where x.offer_id=any(ids) or x.offer_id=p_after)
  order by e.employer_id for share;
 if p_after is not null and private.attendance_v2_allocation_value_policy_case(p_organization_id,p_after,false) is null then return '{"status":"denied"}'::jsonb;end if;
 foreach selected_id in array ids loop
  v:=private.attendance_v2_allocation_value_policy_case(p_organization_id,selected_id,false);
  if v is null then continue;end if;
  if jsonb_array_length(cards)=20 then next_cursor:=(cards->19->>'caseId')::uuid;exit;end if;
  cards:=cards||pg_catalog.jsonb_build_array(v-'status'-'actionId'-'unitYen'-'canReauthenticateWithPassword');
 end loop;
 for card in select value from jsonb_array_elements(cards) loop
  v:=private.attendance_v2_allocation_value_policy_case(p_organization_id,(card->>'caseId')::uuid,false);
  if v is null or (v-'status'-'actionId'-'unitYen'-'canReauthenticateWithPassword') is distinct from card then return '{"status":"denied"}'::jsonb;end if;
 end loop;
 if next_cursor is not null and private.attendance_v2_allocation_value_policy_case(p_organization_id,selected_id,false) is null then return '{"status":"denied"}'::jsonb;end if;
 if (overflow and next_cursor is null) or cards='[]'::jsonb or private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) is distinct from true
  or not exists(select 1 from public.profiles p where p.id=actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
  or exists(select 1 from jsonb_array_elements(cards) c(v) where (c.v->>'expiresAt')::timestamptz<=pg_catalog.clock_timestamp())
 then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','tasks',cards,'nextCursor',next_cursor);
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end$$;

create function public.confirm_attendance_v2_allocation_value_policy_stage(p_organization_id uuid,p_case_id uuid,p_action_id uuid,p_stage text,p_reauth_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_allocation_value_offers%rowtype;v jsonb;st jsonb;basis jsonb;proof jsonb;t timestamptz;actor uuid:=auth.uid();
begin
 if p_stage is null or p_stage not in ('propose','confirm') or p_action_id is null then return '{"status":"held"}'::jsonb;end if;
 v:=private.attendance_v2_allocation_value_policy_case(p_organization_id,p_case_id,true);
 if v is null or (v->>'stage',v->>'actionId') is distinct from (p_stage,p_action_id::text)
  or v->'canReauthenticateWithPassword' is distinct from 'true'::jsonb then return '{"status":"held"}'::jsonb;end if;
 if private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,p_case_id,null,p_action_id,p_reauth_token) is distinct from true
 then return '{"status":"held"}'::jsonb;end if;
 if private.attendance_v2_allocation_value_policy_case(p_organization_id,p_case_id,true) is distinct from v then raise check_violation;end if;
 select * into strict o from private.attendance_v2_allocation_value_offers x where (x.organization_id,x.offer_id)=(p_organization_id,p_case_id);
 t:=pg_catalog.clock_timestamp();st:=private.attendance_v2_allocation_value_actor_state(o,t);
 basis:=private.attendance_v2_allocation_value_basis(o,t);proof:=private.attendance_v2_allocation_value_browser_proof(o,st,pg_catalog.clock_timestamp());
 if st is null or (st->>'stage',st->>'actionId') is distinct from (p_stage,p_action_id::text)
  or basis is null or private.attendance_v2_month_close_hash(basis) is distinct from o.basis_pin or proof is null then raise check_violation;end if;
 if p_stage='propose' then insert into private.attendance_v2_allocation_value_proposals values(o.offer_id,actor,o.proposer_person,o.proposer_grant,t);
 else insert into private.attendance_v2_allocation_value_confirmations values(o.offer_id,actor,o.confirmer_person,o.confirmer_grant,t);end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(o.organization_id,actor,'attendance_v2.allocation-value.'||p_stage,'attendance_v2_allocation_value',o.offer_id::text,
  auth.jwt()->>'session_id',p_action_id::text,'success',pg_catalog.jsonb_build_object('verificationOnly',true,'modeVersion',o.mode_version));
 if private.attendance_v2_allocation_value_open(o) is distinct from true or private.attendance_v2_allocation_value_basis(o,pg_catalog.clock_timestamp()) is distinct from basis
  or private.attendance_v2_ordinary_staff_label(o.organization_id,o.employer_id,o.worker_id,o.assignment_version,o.subject_actor_id,pg_catalog.clock_timestamp(),false) is distinct from (v->>'workerLabel')
  or private.attendance_v2_allocation_value_browser_proof(o,st,pg_catalog.clock_timestamp()) is distinct from proof
  or (private.attendance_v2_allocation_value_grant(o,'payroll-ordinary-value-propose',o.proposer_grant,pg_catalog.clock_timestamp())).version is distinct from o.proposer_grant
  or (private.attendance_v2_allocation_value_grant(o,'payroll-ordinary-value-confirm',o.confirmer_grant,pg_catalog.clock_timestamp())).version is distinct from o.confirmer_grant
  or (st->>'expiresAt')::timestamptz<=pg_catalog.clock_timestamp() then raise check_violation;end if;
 return pg_catalog.jsonb_build_object('status',case when p_stage='propose' then 'proposed' else 'confirmed' end);
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;

-- Internal only: policy selected independently for this exact claim item
-- and current contract, not an inherited fixed amount or new official value.
create function private.resolve_attendance_v2_allocation_value_policy(o private.attendance_v2_allocation_claim_offers)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v private.attendance_v2_allocation_value_offers%rowtype;p private.attendance_v2_allocation_value_proposals%rowtype;
 c private.attendance_v2_allocation_value_confirmations%rowtype;basis jsonb;t timestamptz;
begin
 select x.* into strict v from private.attendance_v2_allocation_value_offers x
  join private.attendance_v2_allocation_value_confirmations a on a.offer_id=x.offer_id
  where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.subject_person_id,x.worker_binding,x.payroll_binding,x.assignment_version,x.employment_version,x.payroll_version,x.contract_id,x.mode_version,x.period_from,x.period_until,x.master_selection,x.item_id,x.economic_key,x.item_kind,x.valuation_unit)=
   (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.subject_person_id,o.worker_binding,o.payroll_binding,o.assignment_version,o.employment_version,o.payroll_version,o.contract_id,o.mode_version,o.period_from,o.period_until,o.master_selection,o.item_id,o.economic_key,o.item_kind,o.valuation_unit)
   and private.attendance_v2_allocation_value_open(x);
 select x.* into strict p from private.attendance_v2_allocation_value_proposals x where x.offer_id=v.offer_id;
 select x.* into strict c from private.attendance_v2_allocation_value_confirmations x where x.offer_id=v.offer_id;
 t:=pg_catalog.clock_timestamp();
 if (p.actor_id,p.person_id,p.grant_version,c.actor_id,c.person_id,c.grant_version) is distinct from
   (v.proposer_actor,v.proposer_person,v.proposer_grant,v.confirmer_actor,v.confirmer_person,v.confirmer_grant)
  or p.actor_id=c.actor_id or p.person_id=c.person_id or p.proposed_at<v.recorded_at
  or c.confirmed_at<p.proposed_at or c.confirmed_at>=v.expires_at or c.confirmed_at>t then return null;end if;
 basis:=private.attendance_v2_allocation_value_basis(v,t);
 if basis is null or private.attendance_v2_month_close_hash(basis) is distinct from v.basis_pin then return null;end if;
 return pg_catalog.jsonb_build_object('policyVersion',v.offer_id,'policyPin',v.basis_pin,'method',v.method,'unitYen',v.unit_yen,
  'basisTreatment',basis->'item'->'basisTreatment','sourceSelection',v.source_selection,'masterSelection',v.master_selection);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

revoke all on function private.attendance_v2_allocation_value_actor_state(private.attendance_v2_allocation_value_offers,timestamptz),
 private.attendance_v2_allocation_value_browser_proof(private.attendance_v2_allocation_value_offers,jsonb,timestamptz),
 private.attendance_v2_allocation_value_policy_case(uuid,uuid,boolean),
 private.resolve_attendance_v2_allocation_value_policy(private.attendance_v2_allocation_claim_offers),
 public.read_attendance_v2_allocation_value_policy(uuid,uuid),public.list_attendance_v2_allocation_value_policies(uuid,uuid),
 public.confirm_attendance_v2_allocation_value_policy_stage(uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_allocation_value_policy(uuid,uuid),public.list_attendance_v2_allocation_value_policies(uuid,uuid),
 public.confirm_attendance_v2_allocation_value_policy_stage(uuid,uuid,uuid,text,text) to authenticated;
