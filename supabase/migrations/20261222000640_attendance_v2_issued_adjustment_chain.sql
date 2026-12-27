-- #573 / #292. Permit another signed non-payment adjustment only after
-- all prior results have been issued in order. Never infer a payment.
-- #610 still holds the employer lock, rechecks all five current grants
-- and resolves the complete current #422 evidence before and after writes.

-- Only walk explicit predecessor references. The first correction keeps
-- #511's unissued replacement option. A chain with an unissued ancestor,
-- an earlier replacement, a cycle or a different assignment is not proof
-- that another difference can settle the immediately preceding issuance.
create function private.attendance_v2_verification_ancestors(p_previous uuid)
returns uuid[] language plpgsql stable security invoker set search_path='' as $$
declare
  tip private.attendance_v2_payroll_verifications%rowtype;
  f private.attendance_v2_payroll_verifications%rowtype;
  ids uuid[]:=array[]::uuid[]; target uuid:=p_previous;
begin
  while target is not null loop
    if target=any(ids) then return null; end if;
    select x.* into strict f from private.attendance_v2_payroll_verifications x where x.verification_id=target;
    if target=p_previous then tip:=f; end if;
    if (f.organization_id,f.employer_id,f.office_id,f.staff_id,f.contract_id,f.period_start,f.period_end,f.actors,f.participants)
      is distinct from (tip.organization_id,tip.employer_id,tip.office_id,tip.staff_id,tip.contract_id,
                        tip.period_start,tip.period_end,tip.actors,tip.participants)
      or f.lineage->>'kind' is distinct from (case when f.previous_id is null then 'initial' else 'adjustment' end)
      or exists(select 1 from private.attendance_v2_payroll_verification_materials m
           where m.verification_id=target and m.purpose='withdrawal')
      or (tip.previous_id is not null and not exists(select 1 from private.attendance_v2_payroll_verification_events e
           where e.verification_id=target and e.stage='issue'))
    then return null; end if;
    ids:=array_append(ids,target);
    target:=f.previous_id;
  end loop;
  return ids;
exception when no_data_found or too_many_rows then return null;
end $$;

-- The only exemptions from the existing overlap check are this case
-- and its explicit path. Siblings, successors, other contracts' cases
-- in a forged path and withdrawn finalizations cannot free a reservation.
create or replace function private.attendance_v2_verification_reserved(
  p_employer uuid,p_contract uuid,p_start date,p_end date,p_at timestamptz,p_self uuid,p_previous uuid
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare ids uuid[]:=private.attendance_v2_verification_ancestors(p_previous);
begin
  if ids is null or p_self=any(ids) or exists(
    select 1 from private.attendance_v2_payroll_verifications x where x.verification_id=any(ids)
      and (x.employer_id,x.contract_id,x.period_start,x.period_end) is distinct from (p_employer,p_contract,p_start,p_end))
  then return true; end if;
  return exists (
    select 1 from private.attendance_v2_payroll_verifications f
    where (f.employer_id,f.contract_id)=(p_employer,p_contract)
      and f.period_start<p_end and p_start<f.period_end
      and f.verification_id is distinct from p_self and f.verification_id<>all(ids)
      and (exists(select 1 from private.attendance_v2_payroll_verification_events e
                   where e.verification_id=f.verification_id and e.stage='finalize')
        or (f.expires_at>p_at and not exists(select 1 from private.attendance_v2_payroll_verification_materials m
                    where m.verification_id=f.verification_id and m.purpose='withdrawal')))
  );
end $$;

-- Bind all original and renewed materials to the action, keeping the
-- exact #511 ordering and bytes for original and single-correction cases.
create or replace function private.attendance_v2_verification_material_pins(p_id uuid,p_previous uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare ids uuid[]:=private.attendance_v2_verification_ancestors(p_previous);
begin
  if p_id is null or ids is null or p_id=any(ids) or not exists(
    select 1 from private.attendance_v2_payroll_verifications f
      where f.verification_id=p_id and f.previous_id is not distinct from p_previous)
  then return null; end if;
  ids:=array_prepend(p_id,ids);
  return (
    select jsonb_agg(jsonb_build_array(m.evidence_id,m.renewal_id,m.purpose,m.fingerprint) order by m.evidence_id)
    from private.attendance_v2_payroll_verification_materials m
    where m.verification_id=any(ids)
    having bool_and(m.purpose<>'withdrawal')
      and count(*)=2*(cardinality(ids)+(select count(*) from private.attendance_v2_payroll_verification_renewals r
                                             where r.verification_id=any(ids)))
      and private.attendance_v2_verification_evidence_distinct(array_agg(m.evidence_id))
  );
end $$;

-- Reconstruct #422's exact money projection from its archived #421 packet
-- and master. A consistent amount alone would not prove which inputs,
-- rates, allowance selection or separate expenses produced it.
create function private.attendance_v2_verification_archived_money(evidence jsonb)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare
  master jsonb:=evidence->'basis'->'master';
  source_kind text:=evidence->'basis'->'source'->>'sourceKind';
begin
  if source_kind is distinct from 'internal' or master->'rounding'->>'amountMode' is distinct from 'none'
    or evidence->'sourceSelectionId' is distinct from evidence->'basis'->'source'->'selectionId'
    or evidence->'masterSelectionId' is distinct from master->'masterVersion'
    or evidence->'rateVersion' is distinct from evidence->'basis'->'rateVersion'
    or private.validate_attendance_v2_payroll_ordinary_value(
      evidence->'packet',master->'items',(evidence->'basis'->>'rateSourceId')::uuid) is distinct from true
  then return null; end if;
  return pg_catalog.jsonb_build_object(
   'sourceKind',source_kind,'sourceFamily',evidence->'sourceFamily','hourlyYen',evidence->'basis'->>'hourlyYen','roundingMode','none',
   'statutory',(select jsonb_agg(pg_catalog.jsonb_build_object(
      'category',c.v->'category','requiredBps',c.v->'requiredBps',
      'proposedBps',case when c.v->'proposedItemId'='null'::jsonb then to_jsonb(0) else x.v->'proposedBps' end)
      order by array_position(array['ordinary-overtime','over60','holiday','night'],c.v->>'category'))
     from jsonb_array_elements(evidence->'packet'->'legalRates') c(v)
     left join jsonb_array_elements(evidence->'packet'->'values') x(v) on x.v->'itemId'=c.v->'proposedItemId'),
   'allowances',(select coalesce(jsonb_agg(pg_catalog.jsonb_build_object(
      'label',m.v->'label','amountYen',x.v->>'amountYen','creditCategory',x.v->'creditCategory','stackingMode',m.v->'stackingMode',
      'stackingGroup',case when m.v->'stackingGroup'<>'null'::jsonb then private.attendance_v2_month_close_hash(m.v->'stackingGroup') end)
      order by x.i),'[]'::jsonb)
     from jsonb_array_elements(evidence->'packet'->'values') with ordinality x(v,i)
     join jsonb_array_elements(master->'items') m(v) on m.v->'itemId'=x.v->'itemId' and m.v->>'kind'='allowance'),
   'expenses',(select coalesce(jsonb_agg(pg_catalog.jsonb_build_object('label',m.v->'label','amountYen',x.v->>'amountYen')
      order by x.i),'[]'::jsonb)
     from jsonb_array_elements(evidence->'packet'->'values') with ordinality x(v,i)
     join jsonb_array_elements(master->'items') m(v) on m.v->'itemId'=x.v->'itemId' and m.v->>'kind'='expense'));
exception when data_exception then return null;
end $$;

-- Replay only the frozen calculation. Never re-select a replaced value
-- or use a historical actor's grant for a current action. The four
-- immutable decisions and their matching success audits establish issue;
-- retrieval is a separate operation and is never a prerequisite.
create function private.attendance_v2_verification_issued_step(
  f private.attendance_v2_payroll_verifications,o private.attendance_v2_payroll_ordinary_value_offers,
  p_snapshot jsonb,p_final uuid,p_reopened timestamptz
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare
  stages constant text[]:=array['review','finalize','release','issue'];
  snapshot_pin text:=private.attendance_v2_month_close_hash(p_snapshot);
  e private.attendance_v2_payroll_verification_events%rowtype;
  r private.attendance_v2_payroll_verification_renewals%rowtype;
  v jsonb:=p_snapshot->'value'; frame jsonb:=p_snapshot->'frame'; closed jsonb:=v->'basis'->'closed';
  rules jsonb:=v->'basis'->'rule';
  amount jsonb; release_step uuid:=f.release_id; release_from timestamptz:=f.recorded_at;
  release_until timestamptz:=f.expires_at; last_step timestamptz:=f.recorded_at;
begin
  if p_reopened is null or p_final is null or f.value_version is distinct from o.offer_id
    or f.close_case_id is distinct from o.close_case_id
    or (f.organization_id,f.employer_id,f.office_id,f.staff_id,f.contract_id,f.period_start,f.period_end)
      is distinct from (o.organization_id,o.employer_id,o.office_id,o.staff_id,o.contract_id,o.effective_from,o.effective_until)
    or p_snapshot->'lineage' is distinct from f.lineage
    or p_snapshot->>'template' is distinct from (case when f.previous_id is not null
        then 'ordinary-adjustment-nonpayment-v1' else coalesce(f.output_template,'ordinary-calculation-nonpayment-v1') end)
    or private.attendance_v2_month_close_hash(v) is distinct from f.basis_pin
    or (v->'valueVersion',v->'contractId',v->'closeCaseId',v->'closeResultVersion',v->'packet',v->'sourceFamily',
        v->'bindingVersion',v->'payrollVersion',v->'rateVersion',v->'ruleVersion',v->'sourceSelectionId',v->'masterSelectionId')
      is distinct from (to_jsonb(o.offer_id),to_jsonb(o.contract_id),to_jsonb(o.close_case_id),to_jsonb(o.close_result_version),
        o.packet,to_jsonb(o.source_family),to_jsonb(o.binding_version),to_jsonb(o.payroll_version),to_jsonb(o.rate_version),
        to_jsonb(o.rule_version),to_jsonb(o.source_selection_id),to_jsonb(o.master_selection_id))
    or (v->'effectiveFrom',v->'effectiveUntil',v->'visitSealPin')
      is distinct from (to_jsonb(o.effective_from),to_jsonb(o.effective_until),coalesce(to_jsonb(o.visit_seal_pin),'null'::jsonb))
    or rules->>'status' is distinct from 'resolved'
    -- #413 exposes this exact subset of the resolved rule in the frame.
    or frame->'rule' is distinct from jsonb_build_object('regime',rules->'regime','ruleVersion',rules->'ruleVersion',
      'contextVersion',rules->'contextVersion','weekStartsOn',rules->'weekStartsOn','dailyLimitSeconds',rules->'dailyLimitSeconds',
      'weeklyLimitSeconds',rules->'weeklyLimitSeconds','nightWindow',rules->'nightWindow',
      'monthlyOvertimePeriod',rules->'monthlyOvertimePeriod','crossWeekAllocation',rules->'crossWeekAllocation',
      'payrollBoundaryAllocation',rules->'payrollBoundaryAllocation')
    or not exists(select 1 from private.attendance_v2_ordinary_payroll_rates rate
      where (rate.version,rate.organization_id,rate.employer_id,rate.office_id,rate.staff_id,rate.payroll_version)=
        (o.rate_version,o.organization_id,o.employer_id,o.office_id,o.staff_id,o.payroll_version)
        and to_jsonb(rate.source_id)=v->'basis'->'rateSourceId' and to_jsonb(rate.hourly_yen)=v->'basis'->'hourlyYen')
    or private.attendance_v2_verification_archived_money(v) is distinct from p_snapshot->'money'
    or (v->'sourceId',v->'sourceFingerprint',v->'independentBasisId',v->'policyBasisId')
      is distinct from (to_jsonb(o.source_id),to_jsonb(o.source_fingerprint),to_jsonb(o.independent_basis_id),to_jsonb(o.policy_basis_id))
    or (select count(*) from private.attendance_v2_payroll_ordinary_value_evidence_keys k
      where k.offer_id=o.offer_id and (k.evidence_id,k.purpose) in
        ((o.source_id,'source'),(o.independent_basis_id,'independent'),(o.policy_basis_id,'policy'),
         ((o.packet->>'nonworkBasisId')::uuid,'nonwork')))<>4
    or (frame->'caseId',frame->'sealVersion',frame->'periodStart',frame->'periodEndExclusive',frame->'rule'->'ruleVersion')
      is distinct from (to_jsonb(f.close_case_id),to_jsonb(o.close_result_version),to_jsonb(f.period_start),
                        to_jsonb(f.period_end),to_jsonb(o.rule_version))
    or private.attendance_v2_payroll_evidence_matches_time_frame(closed,frame,o.source_family,o.visit_seal_pin) is distinct from true
    or not exists(select 1 from private.attendance_v2_payroll_verification_materials m
      where m.verification_id=f.verification_id and m.renewal_id is null and m.purpose='source' and m.fingerprint=f.fingerprint)
  then return false; end if;
  amount:=private.attendance_v2_verify_payroll_amount(frame,p_snapshot->'money');
  if amount is null or amount is distinct from p_snapshot->'amount'
    or private.attendance_v2_verification_output(p_snapshot,p_final) is null then return false; end if;

  for r in select x.* from private.attendance_v2_payroll_verification_renewals x
    where x.verification_id=f.verification_id order by x.expires_at loop
    if r.finalized_event_id<>p_final or r.prior_action_id<>release_step or r.recorded_at<release_until then return false; end if;
    release_step:=r.renewal_id; release_from:=r.recorded_at; release_until:=r.expires_at;
  end loop;
  for i in 1..4 loop
    select x.* into strict e from private.attendance_v2_payroll_verification_events x
      where x.verification_id=f.verification_id and x.stage=stages[i];
    if (e.actor_id,e.person_id,e.grant_version,e.evidence_pin) is distinct from
        (f.actors[i],(f.participants->(i-1)->'grant'->>'personId')::uuid,
         (f.participants->(i-1)->'grant'->>'grantVersion')::bigint,snapshot_pin)
      or e.recorded_at<last_step or e.recorded_at>p_reopened
      or (i<=2 and e.recorded_at>=f.expires_at)
      or (i=1 and e.snapshot is distinct from p_snapshot)
      or (i=2 and e.event_id<>p_final)
      or (i=3 and (e.recorded_at<release_from or e.recorded_at>=release_until))
      or not exists(select 1 from public.audit_events a
        where (a.organization_id,a.actor_id,a.action_type,a.resource_type,a.resource_id,a.request_id,a.outcome)=
          (f.organization_id,e.actor_id,'attendance_v2.payroll-verification.'||e.stage,
           'attendance_v2_payroll_verification',f.verification_id::text,e.request_id::text,'success')
          and a.session_id is not null and a.details->'verificationOnly'='true'::jsonb
          and a.details->'eventId'=to_jsonb(e.event_id) and a.details->'template'=p_snapshot->'template'
          and a.details->'kind'=f.lineage->'kind')
    then return false; end if;
    last_step:=e.recorded_at;
  end loop;
  return true;
exception when data_exception or no_data_found or too_many_rows then return false;
end $$;

-- Follow every #411 reseal and the corresponding #421 value replacement.
-- Derive each predecessor from its exact verified snapshot. The only
-- amounts returned to #610 are those of the immediate preceding final
-- record, never the first gross or the last adjustment's signed amount.
create or replace function private.attendance_v2_verification_lineage(
  v private.attendance_v2_payroll_ordinary_value_offers,p_previous uuid
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  ids uuid[]:=private.attendance_v2_verification_ancestors(p_previous);
  parent_id uuid; parent private.attendance_v2_payroll_verifications%rowtype;
  successor private.attendance_v2_payroll_ordinary_value_offers%rowtype:=v;
  prior private.attendance_v2_payroll_ordinary_value_offers%rowtype;
  reopening private.attendance_v2_month_reopen_events%rowtype;
  old_record uuid; old_issue uuid; old_snapshot jsonb; changed jsonb;
  edge jsonb; expected_edge jsonb; immediate jsonb;
begin
  if p_previous is null then return '{"kind":"initial"}'::jsonb; end if;
  if ids is null then return null; end if;
  foreach parent_id in array ids loop
    select x.* into strict parent from private.attendance_v2_payroll_verifications x
      where x.verification_id=parent_id
        and (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.contract_id,x.period_start,x.period_end)=
          (v.organization_id,v.employer_id,v.office_id,v.staff_id,v.contract_id,v.effective_from,v.effective_until);
    select r.event_id,i.event_id,b.snapshot into strict old_record,old_issue,old_snapshot
      from private.attendance_v2_payroll_verification_events r
      join private.attendance_v2_payroll_verification_events b on b.verification_id=r.verification_id and b.stage='review'
        and b.evidence_pin=r.evidence_pin and private.attendance_v2_month_close_hash(b.snapshot)=b.evidence_pin
      left join private.attendance_v2_payroll_verification_events i on i.verification_id=r.verification_id and i.stage='issue'
      where r.verification_id=parent_id and r.stage='finalize';
    select o.* into strict prior from private.attendance_v2_payroll_ordinary_value_offers o
      where o.offer_id=parent.value_version and o.offer_id=successor.expected_previous
        and o.close_result_version<successor.close_result_version
        and (o.organization_id,o.employer_id,o.office_id,o.staff_id,o.contract_id,o.effective_from,o.effective_until)=
          (v.organization_id,v.employer_id,v.office_id,v.staff_id,v.contract_id,v.effective_from,v.effective_until)
        and (o.binding_version,o.payroll_version,o.mode_version,o.source_selection_id,o.master_selection_id,o.rate_version,o.rule_version)=
          (v.binding_version,v.payroll_version,v.mode_version,v.source_selection_id,v.master_selection_id,v.rate_version,v.rule_version)
        and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_withdrawals w where w.offer_id=o.offer_id);
    select e.* into strict reopening from private.attendance_v2_month_reopen_events e
      join private.attendance_v2_month_reseal_links l on l.reopen_reference=e.reference_id
      where (l.result_version,l.organization_id,l.employer_id,l.office_id,l.worker_id,l.period_start,e.prior_result_version,e.mode_version)=
        (successor.close_result_version,v.organization_id,v.employer_id,v.office_id,v.staff_id,v.effective_from,prior.close_result_version,v.mode_version)
        and (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.period_start,e.period_end_exclusive)=
          (v.organization_id,v.employer_id,v.office_id,v.staff_id,v.effective_from,v.effective_until);
    select private.attendance_v2_single_reseal_day(a.days,b.days) into strict changed
      from private.attendance_v2_month_close_artifacts a join private.attendance_v2_month_close_artifacts b
        on (b.organization_id,b.employer_id,b.office_id,b.worker_id,b.period_start,b.period_end_exclusive,b.mode_version)=
           (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,a.mode_version)
      where (a.case_id,a.result_version,a.head_version)=(prior.close_case_id,prior.close_result_version,reopening.prior_head_version)
        and (b.case_id,b.result_version)=(successor.close_case_id,successor.close_result_version)
        and (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,a.mode_version)=
          (v.organization_id,v.employer_id,v.office_id,v.staff_id,v.effective_from,v.effective_until,v.mode_version)
        and a.days=old_snapshot->'value'->'basis'->'closed'->'days';
    if private.attendance_v2_reseal_matches_event(changed,reopening) is distinct from true then return null; end if;
    if cardinality(ids)>1 then
      if old_issue is null or prior.source_family is distinct from v.source_family
        or (parent_id=p_previous and private.attendance_v2_verification_material_pins(parent_id,parent.previous_id) is null)
        or not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections s
          join private.attendance_v2_payroll_ordinary_value_proposals p on p.offer_id=s.selection_id
          join private.attendance_v2_payroll_ordinary_value_selections n on n.replaces_selection_id=s.selection_id
          where (s.selection_id,n.selection_id)=(prior.offer_id,successor.offer_id)
            and (s.actor_id,s.person_id,s.grant_version)=(prior.confirmer_actor,prior.confirmer_person,prior.confirmer_grant)
            and (p.actor_id,p.person_id,p.grant_version)=(prior.proposer_actor,prior.proposer_person,prior.proposer_grant)
            and p.proposed_at<=s.confirmed_at and s.confirmed_at<prior.expires_at
            and s.confirmed_at<=parent.recorded_at and reopening.reopened_at<=n.confirmed_at)
        or private.attendance_v2_verification_issued_step(parent,prior,old_snapshot,old_record,reopening.reopened_at)
           is distinct from true
      then return null; end if;
    end if;
    edge:=jsonb_build_object('kind',case when old_issue is null then 'replacement' else 'adjustment' end,
      'priorRecordId',old_record,'priorIssuanceId',old_issue,'priorSeconds',old_snapshot->'amount'->'workedSeconds',
      'priorGrossYen',old_snapshot->'amount'->'grossYen','reopenReference',reopening.reference_id,
      'priorCloseVersion',prior.close_result_version,'changedDay',reopening.corrected_work_date);
    if expected_edge is not null and expected_edge is distinct from edge then return null; end if;
    if parent_id=p_previous then immediate:=edge; end if;
    expected_edge:=parent.lineage;
    successor:=prior;
  end loop;
  if expected_edge is distinct from '{"kind":"initial"}'::jsonb then return null; end if;
  return immediate;
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;

revoke all on function
  private.attendance_v2_verification_ancestors(uuid),
  private.attendance_v2_verification_archived_money(jsonb),
  private.attendance_v2_verification_reserved(uuid,uuid,date,date,timestamptz,uuid,uuid),
  private.attendance_v2_verification_material_pins(uuid,uuid),
  private.attendance_v2_verification_issued_step(private.attendance_v2_payroll_verifications,
    private.attendance_v2_payroll_ordinary_value_offers,jsonb,uuid,timestamptz),
  private.attendance_v2_verification_lineage(private.attendance_v2_payroll_ordinary_value_offers,uuid)
  from public,anon,authenticated,service_role,mcp_import;
