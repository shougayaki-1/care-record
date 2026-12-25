-- #301: disclose only the category of the chosen exact sealed source to
-- already admitted proposal/independent confirmation/read roles. Raw visit
-- pins remain private, and the original public stage transition is unchanged.
create or replace function private.attendance_v2_payroll_ordinary_value_case(p_org uuid,p_offer uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_payroll_ordinary_value_offers%rowtype; phase text; operation text; grant_pin bigint;
 t timestamptz; ref uuid; proof jsonb; label text; item_view jsonb; rate_view jsonb; basis jsonb;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or auth.uid() is null
   or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
   or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null) then return null;end if;
 -- An opaque offer is not admission. Before any employer lock, require
 -- the current actor's exact protected operation at this actual stage.
 -- The checked and locked case below still proves full authority afresh.
 t:=pg_catalog.clock_timestamp();
 select v.* into o from private.attendance_v2_payroll_ordinary_value_offers v
 where (v.organization_id,v.offer_id)=(p_org,p_offer)
  and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_withdrawals w where w.offer_id=v.offer_id)
  and exists(select 1 from private.attendance_v2_office_controls m where (m.organization_id,m.state_version,m.mode)=(v.organization_id,v.mode_version,'formal'))
  and exists(select 1 from private.attendance_v2_privilege_events g
   join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
   where (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation,g.mode_version)=
     (v.organization_id,v.employer_id,v.binding_version,auth.uid(),'grant','other',v.mode_version)
    and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.payroll_version,b.binding_kind)=
     (v.organization_id,v.employer_id,v.office_id,v.staff_id,v.payroll_version,'worker')
    and g.scope_from<=v.effective_from and g.scope_until>=v.effective_until
    and b.valid_from<=v.effective_from and b.valid_until>=v.effective_until
    and (private.attendance_v2_privilege_current_event(g.version,t)).version=g.version
    and private.attendance_v2_privilege_binding_is_current(b.version,t)
    and private.attendance_v2_ordinary_grant_provenance(g.version,t)
    and (
      (t<v.expires_at and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections x where x.selection_id=v.offer_id)
       and ((g.operation='payroll-ordinary-value-propose' and g.version=v.proposer_grant and auth.uid()=v.proposer_actor
             and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_proposals x where x.offer_id=v.offer_id))
         or (g.operation='payroll-ordinary-value-confirm' and g.version=v.confirmer_grant and auth.uid()=v.confirmer_actor
             and exists(select 1 from private.attendance_v2_payroll_ordinary_value_proposals x where
               (x.offer_id,x.actor_id,x.person_id,x.grant_version)=(v.offer_id,v.proposer_actor,v.proposer_person,v.proposer_grant)))))
      or (not p_write and g.operation='payroll-ordinary-value-read'
          and exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections x where
            (x.selection_id,x.actor_id,x.person_id,x.grant_version)=(v.offer_id,v.confirmer_actor,v.confirmer_person,v.confirmer_grant)
            and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections n where n.replaces_selection_id=x.selection_id)))));
 if not found then return null;end if;
 if p_write then perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for update;
 else perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for share;end if;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null;end if;
 perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if not private.attendance_v2_payroll_ordinary_value_scope(o,t) then return null;end if;
 if private.attendance_v2_payroll_ordinary_value_open(o,t) and private.attendance_v2_payroll_ordinary_value_available(o) then
  if not exists(select 1 from private.attendance_v2_payroll_ordinary_value_proposals p where p.offer_id=o.offer_id) and auth.uid()=o.proposer_actor then
   phase:='propose';operation:='payroll-ordinary-value-propose';grant_pin:=o.proposer_grant;ref:=o.propose_ref;
  elsif exists(select 1 from private.attendance_v2_payroll_ordinary_value_proposals p where p.offer_id=o.offer_id and
    (p.actor_id,p.person_id,p.grant_version)=(o.proposer_actor,o.proposer_person,o.proposer_grant)) and auth.uid()=o.confirmer_actor then
   phase:='confirm';operation:='payroll-ordinary-value-confirm';grant_pin:=o.confirmer_grant;ref:=o.confirm_ref;
  end if;
 elsif exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections s where s.selection_id=o.offer_id and
    (s.actor_id,s.person_id,s.grant_version)=(o.confirmer_actor,o.confirmer_person,o.confirmer_grant)
     and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections n where n.replaces_selection_id=s.selection_id))
   and exists(select 1 from private.attendance_v2_payroll_ordinary_value_proposals p
     where (p.offer_id,p.actor_id,p.person_id,p.grant_version)=(o.offer_id,o.proposer_actor,o.proposer_person,o.proposer_grant))
   and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_withdrawals w where w.offer_id=o.offer_id)
   and (select count(*) from private.attendance_v2_payroll_ordinary_value_evidence_keys k where k.offer_id=o.offer_id and
      (k.evidence_id,k.purpose) in ((o.source_id,'source'),(o.independent_basis_id,'independent'),(o.policy_basis_id,'policy'),((o.packet->>'nonworkBasisId')::uuid,'nonwork')))
       =4
   and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections s
      join private.attendance_v2_payroll_ordinary_value_offers w on w.offer_id=s.selection_id
      where s.selection_id<>o.offer_id and (w.employer_id,w.contract_id)=(o.employer_id,o.contract_id)
       and w.effective_from<o.effective_until and o.effective_from<w.effective_until and
       not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections n where n.replaces_selection_id=s.selection_id)) then
   phase:='selected';operation:='payroll-ordinary-value-read';
 end if;
 if phase is null or (p_write and phase='selected') then return null;end if;
 proof:=private.attendance_v2_payroll_ordinary_value_browser_grant(o,operation,grant_pin,t);
 if proof is null then return null;end if;
 select s.name into strict label from private.attendance_v2_privilege_bindings b
 join private.attendance_v2_identity_revisions a on a.version=b.assignment_version
 join public.staffs s on (s.organization_id,s.id)=(o.organization_id,a.legacy_staff_id)
 where b.version=o.binding_version and s.deleted_at is null and s.archived_at is null for share of s;
 if label is null or label<>pg_catalog.btrim(label) or char_length(label) not between 1 and 120 or label~'[[:cntrl:]]' then return null;end if;
 basis:=private.attendance_v2_payroll_ordinary_value_basis(o,pg_catalog.clock_timestamp());
 if basis is null then return null;end if;
 select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label',m.v->'label','kind',m.v->'kind',
   'method',x.v->'method','amountYen',x.v->'amountYen','proposedBps',x.v->'proposedBps',
   'creditCategory',x.v->'creditCategory','premiumCategory',c.v->'category') order by x.i) into item_view
 from jsonb_array_elements(o.packet->'values') with ordinality x(v,i)
 join jsonb_array_elements(basis->'master'->'items') m(v) on m.v->'itemId'=x.v->'itemId'
 left join jsonb_array_elements(o.packet->'legalRates') c(v) on c.v->'proposedItemId'=x.v->'itemId' and m.v->>'kind'='statutory-premium';
 -- Reviewer must see which legal category the rate belongs to, and distinguish
 -- an explicitly evidenced absence from a confirmed configured zero.
 select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('category',c.v->'category',
   'requiredBps',c.v->'requiredBps','proposedBps',x.v->'proposedBps')
   order by array_position(array['ordinary-overtime','over60','holiday','night'],c.v->>'category')) into rate_view
 from jsonb_array_elements(o.packet->'legalRates') c(v)
 left join jsonb_array_elements(o.packet->'values') x(v) on c.v->'proposedItemId'=x.v->'itemId';
 if private.attendance_v2_payroll_ordinary_value_browser_grant(o,operation,grant_pin,pg_catalog.clock_timestamp()) is distinct from proof
   or (phase<>'selected' and not private.attendance_v2_payroll_ordinary_value_open(o,pg_catalog.clock_timestamp()))
   or private.attendance_v2_payroll_ordinary_value_basis(o,pg_catalog.clock_timestamp()) is distinct from basis
 then return null;end if;
 return pg_catalog.jsonb_build_object('caseId',o.offer_id,'stage',phase,'workerLabel',label,
  'from',o.effective_from,'until',o.effective_until,'items',item_view,'statutoryRates',rate_view,'roundingMode',basis->'master'->'rounding'->>'amountMode','replacesPrior',o.expected_previous is not null,
  'sourceFamily',o.source_family,
  'hourlyYen',basis->'hourlyYen','sourceKind',basis->'source'->'sourceKind',
  'expiresAt',case when phase<>'selected' then o.expires_at else null end,'actionId',ref,
  'canReauthenticateWithPassword',phase<>'selected' and public.current_user_has_password());
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

create or replace function private.resolve_attendance_v2_payroll_ordinary_value(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_binding bigint,p_payroll bigint,p_contract uuid,
 p_from date,p_until date,p_expected_value uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_payroll_ordinary_value_offers%rowtype; t timestamptz; basis jsonb;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_from is null or p_until is null or
   not pg_catalog.isfinite(p_from) or not pg_catalog.isfinite(p_until) or p_from>=p_until then return null;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 select v.* into strict o from private.attendance_v2_payroll_ordinary_value_selections s
 join private.attendance_v2_payroll_ordinary_value_offers v on v.offer_id=s.selection_id
 where (v.employer_id,v.contract_id)=(p_employer,p_contract)
   and v.effective_from<p_until and p_from<v.effective_until
   and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections n where n.replaces_selection_id=s.selection_id);
 if (o.organization_id,o.office_id,o.staff_id,o.binding_version,o.payroll_version) is distinct from
   (p_org,p_office,p_worker,p_binding,p_payroll) or o.effective_from>p_from or o.effective_until<p_until
   or (p_expected_value is not null and o.offer_id<>p_expected_value)
   or not private.attendance_v2_payroll_ordinary_value_scope(o,t)
   or not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections s
     join private.attendance_v2_payroll_ordinary_value_proposals p on p.offer_id=s.selection_id
     where s.selection_id=o.offer_id and (s.actor_id,s.person_id,s.grant_version)=(o.confirmer_actor,o.confirmer_person,o.confirmer_grant)
      and (p.actor_id,p.person_id,p.grant_version)=(o.proposer_actor,o.proposer_person,o.proposer_grant)
      and p.proposed_at<=s.confirmed_at and s.confirmed_at<o.expires_at)
   or exists(select 1 from private.attendance_v2_payroll_ordinary_value_withdrawals w where w.offer_id=o.offer_id)
   or (select count(*) from private.attendance_v2_payroll_ordinary_value_evidence_keys k where k.offer_id=o.offer_id and
      (k.evidence_id,k.purpose) in ((o.source_id,'source'),(o.independent_basis_id,'independent'),(o.policy_basis_id,'policy'),((o.packet->>'nonworkBasisId')::uuid,'nonwork')))
       <>4 then return null;end if;
 basis:=private.attendance_v2_payroll_ordinary_value_basis(o,t);
 if basis is null then return null;end if;
 return pg_catalog.jsonb_build_object('valueVersion',o.offer_id,'contractId',o.contract_id,'packet',o.packet,
  'payrollVersion',o.payroll_version,'bindingVersion',o.binding_version,'effectiveFrom',o.effective_from,'effectiveUntil',o.effective_until,
  'closeCaseId',o.close_case_id,'closeResultVersion',o.close_result_version,'sourceSelectionId',o.source_selection_id,
  'masterSelectionId',o.master_selection_id,'rateVersion',o.rate_version,'ruleVersion',o.rule_version,
  'sourceId',o.source_id,'sourceFingerprint',o.source_fingerprint,'independentBasisId',o.independent_basis_id,
  'policyBasisId',o.policy_basis_id,'basis',basis,'sourceFamily',o.source_family,
  'visitSealPin',o.visit_seal_pin,'formalResultReady',false);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;
