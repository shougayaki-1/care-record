-- Protected unit-policy presentation and independent human confirmation.
-- No claim quantity or receipt content is returned to a value-source role.
-- Historical authority: immutable issue decision, protected receipt, exact
-- action-time actor/grant and audit, not the former holder's current status.
-- A later role expiry/revoke or reader handoff does not rewrite a decision.
create function private.attendance_v2_allocation_value_historical_grant(o private.attendance_v2_allocation_value_offers,
 p_grant bigint,p_purpose text,p_actor uuid,p_person uuid,p_ref uuid,p_session text,p_audit uuid,p_at timestamptz)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce(exists(select 1 from private.attendance_v2_privilege_events g
  join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
  join private.attendance_v2_ordinary_payroll_setup_receipts sr on sr.binding_version=b.version and sr.payroll_version=b.payroll_version
  join private.attendance_v2_ordinary_payroll_setup_cases sc on sc.decision_id=sr.decision_id
  join private.attendance_v2_ordinary_payroll_setup_reviews sf on sf.decision_id=sc.decision_id
  join private.attendance_v2_ordinary_approval_cases c on c.case_id=g.decision_id
  join private.attendance_v2_ordinary_approval_confirmations f on f.case_id=c.case_id
  join private.attendance_v2_privilege_decisions d on d.decision_id=g.decision_id
  join private.attendance_v2_privilege_events i on i.version=g.basis_version
  join private.attendance_v2_privilege_bindings ib on ib.version=i.binding_version
  join private.attendance_v2_ordinary_offer_starts st on st.case_id=c.case_id
  join private.attendance_v2_ordinary_offers q on q.offer_id=st.offer_id
  join public.audit_events a on a.id=p_audit
 where g.version=p_grant and g.kind='grant' and g.active and g.relation='other'
  and p_purpose in ('payroll-ordinary-value-propose','payroll-ordinary-value-confirm')
  and (g.organization_id,g.employer_id,g.binding_version,g.mode_version,g.operation,g.holder_actor_id,g.holder_person_id,g.subject_person_id)
    =(o.organization_id,o.employer_id,o.payroll_binding,o.mode_version,p_purpose,p_actor,p_person,o.subject_person_id)
  and p_actor<>o.subject_actor_id and p_person<>o.subject_person_id
  and g.recorded_at<=p_at and g.scope_from<=o.period_from and g.scope_until>=o.period_until
  and g.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and g.valid_until>(p_at at time zone 'Asia/Tokyo')::date
  and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,b.payroll_version,b.binding_kind)
    =(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.assignment_version,o.employment_version,o.payroll_version,'worker')
  and b.active and b.valid_from<=o.period_from and b.valid_until>=o.period_until
  and b.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and b.valid_until>(p_at at time zone 'Asia/Tokyo')::date
  and (sc.organization_id,sc.employer_id,sc.office_id,sc.staff_id,sc.assignment_version,sc.employment_version,sc.mode_version)
    =(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.assignment_version,o.employment_version,o.mode_version)
  and sf.reviewer_id=sc.reviewer_id and sf.confirmed_at>=sc.recorded_at and sf.confirmed_at<=sr.created_at
  and sr.created_at<sc.expires_at and sr.created_at<=g.recorded_at and sc.scope_from<=o.period_from and sc.scope_until>=o.period_until
  and sc.grant_valid_until>(p_at at time zone 'Asia/Tokyo')::date and sc.contract_valid_until>(p_at at time zone 'Asia/Tokyo')::date
  and (select count(*) from private.attendance_v2_ordinary_payroll_setup_sources x where x.decision_id=sc.decision_id
     and x.source_kind in ('contract','rate','grant','packet')
     and not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_withdrawals w where w.source_key=x.source_key and w.recorded_at<=p_at))=4
  and c.protected_intake_required and c.action='issue' and d.action='issue'
  and (c.organization_id,c.employer_id,c.office_id,c.worker_id,c.worker_person_id,c.binding_version,c.mode_version,c.issuer_version,c.operation,
   c.target_actor_id,c.target_staff_id,c.scope_from,c.scope_until,c.valid_from,c.valid_until)
    =(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.subject_person_id,o.payroll_binding,o.mode_version,g.basis_version,p_purpose,
     p_actor,g.holder_staff_id,g.scope_from,g.scope_until,g.valid_from,g.valid_until)
  and (g.holder_person_id,g.holder_account_version,g.holder_authority_version,g.holder_incident_version)
   is not distinct from ((c.target_pin->>'personId')::uuid,(c.target_pin->>'accountVersion')::bigint,
     (c.target_pin->>'actorAuthorityVersion')::bigint,(c.target_pin->>'incidentVersion')::bigint)
  and (d.organization_id,d.employer_id,d.binding_version,d.operation,d.relation,d.actor_id,d.actor_person_id,d.target_actor_id,
    d.target_staff_id,d.target_person_id,d.target_account_version,d.target_authority_version,d.target_incident_version,d.subject_person_id,
    d.target_record_id,d.independent_source_id,d.expires_at,d.reason)
   is not distinct from (g.organization_id,g.employer_id,g.binding_version,g.operation,g.relation,c.issuer_actor_id,g.issued_by_person_id,
    g.holder_actor_id,g.holder_staff_id,g.holder_person_id,g.holder_account_version,g.holder_authority_version,g.holder_incident_version,
    g.subject_person_id,g.record_id,c.evidence_id,c.expires_at,c.reason)
  and (q.organization_id,q.employer_id,st.case_id,q.evidence_id,q.fingerprint,q.issuer_version,q.reviewer_pin)
   =(c.organization_id,c.employer_id,c.case_id,c.evidence_id,c.fingerprint,c.issuer_version,c.reviewer_pin)
  and (q.office_id,q.mode_version,q.binding_version,q.issuer_actor_id,q.operation,q.action,q.prior_version,q.target_actor_id,q.target_staff_id,
    q.scope_from,q.scope_until,q.valid_from,q.valid_until,q.reason,q.expires_at)
   is not distinct from (c.office_id,c.mode_version,c.binding_version,c.issuer_actor_id,c.operation,c.action,c.prior_version,c.target_actor_id,c.target_staff_id,
    c.scope_from,c.scope_until,c.valid_from,c.valid_until,c.reason,c.expires_at)
  and st.started_at between c.recorded_at and g.recorded_at and g.recorded_at<q.expires_at
  and not exists(select 1 from private.attendance_v2_ordinary_offer_withdrawals w where w.offer_id=q.offer_id and w.withdrawn_at<=p_at)
  and f.actor_id=c.reviewer_actor_id and c.reviewer_actor_id not in(c.issuer_actor_id,g.holder_actor_id)
  and (c.reviewer_pin->'identity'->>'personId')::uuid not in(g.issued_by_person_id,g.holder_person_id,c.worker_person_id)
  and c.recorded_at<=f.confirmed_at and f.confirmed_at<=g.recorded_at and g.recorded_at<c.expires_at
  and (i.organization_id,i.employer_id,i.holder_actor_id,i.holder_person_id,i.kind)=(o.organization_id,o.employer_id,c.issuer_actor_id,g.issued_by_person_id,'responsible')
  and i.active and i.holder_person_id<>o.subject_person_id and i.recorded_at<=g.recorded_at
  and i.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and i.valid_until>(p_at at time zone 'Asia/Tokyo')::date
  and g.scope_from>=i.scope_from and g.scope_until<=i.scope_until and g.valid_until<=i.valid_until
  and (ib.binding_kind,ib.organization_id,ib.employer_id,ib.office_id)=('office-settings',o.organization_id,o.employer_id,o.office_id)
  and ib.active and ib.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and ib.valid_until>(p_at at time zone 'Asia/Tokyo')::date
  and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version in(g.version,i.version) and x.recorded_at<=p_at)
  and (a.organization_id,a.actor_id,a.resource_type,a.resource_id,a.request_id,a.session_id,a.outcome,a.created_at)
   =(o.organization_id,p_actor,'attendance_v2_allocation_value',o.offer_id::text,p_ref::text,p_session,'success',p_at)
  and a.action_type=case p_purpose when 'payroll-ordinary-value-propose' then 'attendance_v2.allocation-value.propose'
    else 'attendance_v2.allocation-value.confirm' end and p_session is not null and length(p_session)>0
  and a.details->'verificationOnly'='true'::jsonb and a.details->'modeVersion'=to_jsonb(o.mode_version)
 ),false)
$$;

create function private.attendance_v2_allocation_value_actor_state(o private.attendance_v2_allocation_value_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare actor uuid:=auth.uid();p private.attendance_v2_allocation_value_proposals%rowtype;c private.attendance_v2_allocation_value_confirmations%rowtype;
 g private.attendance_v2_privilege_events%rowtype;pg private.attendance_v2_privilege_events%rowtype;cg private.attendance_v2_privilege_events%rowtype;
 pin bigint;phase text;op text;n bigint;action_ref uuid;deadline timestamptz;read_authority uuid;
begin
 if actor is null or private.attendance_v2_allocation_value_open(o) is distinct from true then return null;end if;
 select x.* into p from private.attendance_v2_allocation_value_proposals x where x.offer_id=o.offer_id;
 select x.* into c from private.attendance_v2_allocation_value_confirmations x where x.offer_id=o.offer_id;
 if p.offer_id is not null and ((p.actor_id,p.person_id,p.grant_version) is distinct from (o.proposer_actor,o.proposer_person,o.proposer_grant)
  or p.proposed_at<o.recorded_at or p.proposed_at>=o.expires_at or p.proposed_at>p_at or p.action_ref is distinct from o.propose_ref
  or private.attendance_v2_allocation_value_historical_grant(o,p.grant_version,'payroll-ordinary-value-propose',p.actor_id,p.person_id,p.action_ref,p.session_id,p.audit_id,p.proposed_at) is distinct from true) then return null;end if;
 if c.offer_id is not null and ((c.actor_id,c.person_id,c.grant_version) is distinct from (o.confirmer_actor,o.confirmer_person,o.confirmer_grant)
  or c.actor_id=p.actor_id or c.person_id=p.person_id or c.confirmed_at<p.proposed_at or c.confirmed_at>=o.expires_at or c.confirmed_at>p_at or c.action_ref is distinct from o.confirm_ref
  or private.attendance_v2_allocation_value_historical_grant(o,c.grant_version,'payroll-ordinary-value-confirm',c.actor_id,c.person_id,c.action_ref,c.session_id,c.audit_id,c.confirmed_at) is distinct from true) then return null;end if;
 if c.offer_id is not null then
  phase:='confirmed';op:='payroll-ordinary-value-read';
  select count(*),min(e.version) into n,pin from private.attendance_v2_privilege_events e where
   (e.organization_id,e.employer_id,e.binding_version,e.holder_actor_id,e.operation,e.relation,e.kind)=
   (o.organization_id,o.employer_id,o.payroll_binding,actor,op,'other','grant')
   and e.scope_from<=o.period_from and e.scope_until>=o.period_until
   and (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version;
  if n<>1 or (private.attendance_v2_allocation_value_reader_authority(o,'policy-read',pin,null,p_at)).authority_id is null then return null;end if;
 elsif actor=o.proposer_actor then
  pin:=o.proposer_grant;op:='payroll-ordinary-value-propose';
  if p.offer_id is not null then phase:='pending';else phase:='propose';action_ref:=o.propose_ref;end if;
 elsif actor=o.confirmer_actor and p.offer_id is not null then
  pin:=o.confirmer_grant;op:='payroll-ordinary-value-confirm';phase:='confirm';action_ref:=o.confirm_ref;
 else return null;end if;
 g:=private.attendance_v2_allocation_value_grant(o,op,pin,p_at);
 if g.version is null or g.holder_actor_id is distinct from actor then return null;end if;
 if phase='confirmed' then
  read_authority:=(private.attendance_v2_allocation_value_reader_authority(o,'policy-read',pin,null,p_at)).authority_id;
  if read_authority is null then return null;end if;
 end if;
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
  'proposerGrant',pg.version,'confirmerGrant',cg.version,'readerAuthority',read_authority);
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
 if st->>'stage'='confirmed' then
  if (private.attendance_v2_allocation_value_reader_authority(o,'policy-read',g.version,null,p_at)).authority_id::text is distinct from st->>'readerAuthority' then return null;end if;
 else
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
 ids uuid[]:=array[]::uuid[];candidate_count integer:=0;overflow boolean:=false;selected_id uuid;cards jsonb:='[]'::jsonb;v jsonb;card jsonb;next_cursor uuid;extra_case jsonb;extra_id uuid;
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
  if jsonb_array_length(cards)=20 then next_cursor:=(cards->19->>'caseId')::uuid;extra_case:=v;extra_id:=selected_id;exit;end if;
  cards:=cards||pg_catalog.jsonb_build_array(v-'status'-'actionId'-'unitYen'-'canReauthenticateWithPassword');
 end loop;
 for card in select value from jsonb_array_elements(cards) loop
  v:=private.attendance_v2_allocation_value_policy_case(p_organization_id,(card->>'caseId')::uuid,false);
  if v is null or (v-'status'-'actionId'-'unitYen'-'canReauthenticateWithPassword') is distinct from card then return '{"status":"denied"}'::jsonb;end if;
 end loop;
 if extra_id is not null and private.attendance_v2_allocation_value_policy_case(p_organization_id,extra_id,false) is distinct from extra_case then return '{"status":"denied"}'::jsonb;end if;
 if (overflow and next_cursor is null) or cards='[]'::jsonb or private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) is distinct from true
  or not exists(select 1 from public.profiles p where p.id=actor and p.last_organization_id=p_organization_id and p.deleted_at is null)
  or exists(select 1 from jsonb_array_elements(cards) c(v) where (c.v->>'expiresAt')::timestamptz<=pg_catalog.clock_timestamp())
 then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','tasks',cards,'nextCursor',next_cursor);
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end$$;

create function public.confirm_attendance_v2_allocation_value_policy_stage(p_organization_id uuid,p_case_id uuid,p_action_id uuid,p_stage text,p_reauth_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_v2_allocation_value_offers%rowtype;v jsonb;st jsonb;basis jsonb;proof jsonb;t timestamptz;actor uuid:=auth.uid();audit_id uuid;sid text:=auth.jwt()->>'session_id';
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
 if sid is null or length(sid)=0 then raise check_violation;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details,created_at)
 values(o.organization_id,actor,'attendance_v2.allocation-value.'||p_stage,'attendance_v2_allocation_value',o.offer_id::text,
  sid,p_action_id::text,'success',pg_catalog.jsonb_build_object('verificationOnly',true,'modeVersion',o.mode_version),t) returning id into audit_id;
 if p_stage='propose' then
  insert into private.attendance_v2_allocation_value_proposals values(o.offer_id,actor,o.proposer_person,o.proposer_grant,p_action_id,sid,audit_id,t);
  if private.attendance_v2_allocation_value_historical_grant(o,o.proposer_grant,'payroll-ordinary-value-propose',actor,o.proposer_person,p_action_id,sid,audit_id,t) is distinct from true then raise check_violation;end if;
 else
  insert into private.attendance_v2_allocation_value_confirmations values(o.offer_id,actor,o.confirmer_person,o.confirmer_grant,p_action_id,sid,audit_id,t);
  if private.attendance_v2_allocation_value_historical_grant(o,o.confirmer_grant,'payroll-ordinary-value-confirm',actor,o.confirmer_person,p_action_id,sid,audit_id,t) is distinct from true then raise check_violation;end if;
 end if;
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
  or c.confirmed_at<p.proposed_at or c.confirmed_at>=v.expires_at or c.confirmed_at>t
  or (p.action_ref,c.action_ref) is distinct from (v.propose_ref,v.confirm_ref)
  or private.attendance_v2_allocation_value_historical_grant(v,p.grant_version,'payroll-ordinary-value-propose',p.actor_id,p.person_id,p.action_ref,p.session_id,p.audit_id,p.proposed_at) is distinct from true
  or private.attendance_v2_allocation_value_historical_grant(v,c.grant_version,'payroll-ordinary-value-confirm',c.actor_id,c.person_id,c.action_ref,c.session_id,c.audit_id,c.confirmed_at) is distinct from true
 then return null;end if;
 basis:=private.attendance_v2_allocation_value_basis(v,t);
 if basis is null or private.attendance_v2_month_close_hash(basis) is distinct from v.basis_pin then return null;end if;
 return pg_catalog.jsonb_build_object('policyVersion',v.offer_id,'policyPin',v.basis_pin,'method',v.method,'unitYen',v.unit_yen,
  'basisTreatment',basis->'item'->'basisTreatment','sourceSelection',v.source_selection,'masterSelection',v.master_selection);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

revoke all on function private.attendance_v2_allocation_value_historical_grant(private.attendance_v2_allocation_value_offers,bigint,text,uuid,uuid,uuid,text,uuid,timestamptz),
 private.attendance_v2_allocation_value_actor_state(private.attendance_v2_allocation_value_offers,timestamptz),
 private.attendance_v2_allocation_value_browser_proof(private.attendance_v2_allocation_value_offers,jsonb,timestamptz),
 private.attendance_v2_allocation_value_policy_case(uuid,uuid,boolean),
 private.resolve_attendance_v2_allocation_value_policy(private.attendance_v2_allocation_claim_offers),
 public.read_attendance_v2_allocation_value_policy(uuid,uuid),public.list_attendance_v2_allocation_value_policies(uuid,uuid),
 public.confirm_attendance_v2_allocation_value_policy_stage(uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_allocation_value_policy(uuid,uuid),public.list_attendance_v2_allocation_value_policies(uuid,uuid),
 public.confirm_attendance_v2_allocation_value_policy_stage(uuid,uuid,uuid,text,text) to authenticated;
