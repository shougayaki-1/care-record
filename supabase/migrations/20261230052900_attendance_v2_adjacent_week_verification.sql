-- #292 / #305 / #573. An already sealed month may depend on a changed
-- adjacent week. Retain its original seal and all prior issue receipts.
-- Scope is the existing non-payment single-rate verification only.
-- Preserve the previous #710 shape for ordinary in-month reseals.

-- Compare the ordered ACTUAL source pins, not totals or timestamps. Only
-- dates outside the month but inside this exact week/premium window qualify.
create function private.attendance_v2_adjacent_changes(p_old jsonb,p_new jsonb)
returns jsonb language plpgsql immutable strict security invoker set search_path='' as $$
declare
  start_day date:=(p_old->>'periodStart')::date; stop_day date:=(p_old->>'periodEndExclusive')::date;
  lo bigint:=(p_old#>>'{window,startSecond}')::bigint; hi bigint:=(p_old#>>'{window,endSecond}')::bigint;
  before_day jsonb; after_day jsonb; changes jsonb:='[]'; days jsonb:='[]'; d date; i integer:=0;
begin
  if start_day is null or stop_day is null or stop_day<>(start_day+interval '1 month')::date
    or extract(day from start_day)<>1 or lo is null or hi is null or hi-lo not between 86400 and 80*86400
    or (lo+32400)%86400<>0 or (hi+32400)%86400<>0
    or lo>extract(epoch from start_day::timestamp at time zone 'Asia/Tokyo')
    or hi<extract(epoch from stop_day::timestamp at time zone 'Asia/Tokyo')
    or p_old-'actualDays'-'framePin' is distinct from p_new-'actualDays'-'framePin'
    or pg_catalog.jsonb_array_length(p_old->'actualDays') is distinct from (hi-lo)/86400
    or pg_catalog.jsonb_array_length(p_new->'actualDays') is distinct from (hi-lo)/86400
  then return null; end if;
  for before_day in select value from pg_catalog.jsonb_array_elements(p_old->'actualDays') loop
    after_day:=p_new->'actualDays'->i;
    d:=(pg_catalog.to_timestamp(lo+i*86400) at time zone 'Asia/Tokyo')::date;
    if before_day->'workDate' is distinct from pg_catalog.to_jsonb(d)
      or after_day->'workDate' is distinct from pg_catalog.to_jsonb(d)
      or coalesce(before_day->>'sourcePin','')!~'^[a-f0-9]{64}$'
      or coalesce(after_day->>'sourcePin','')!~'^[a-f0-9]{64}$'
    then return null; end if;
    if before_day->'sourcePin' is distinct from after_day->'sourcePin' then
      if d>=start_day and d<stop_day then return null; end if;
      days:=days||pg_catalog.jsonb_build_array(d);
      changes:=changes||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(d,before_day->'sourcePin',after_day->'sourcePin'));
    elsif before_day is distinct from after_day then return null;
    end if;
    i:=i+1;
  end loop;
  if days='[]'::jsonb then return null; end if;
  return pg_catalog.jsonb_build_object('adjacentDays',days,'adjacentPin',private.attendance_v2_month_close_hash(changes));
exception when data_exception then return null;
end$$;

-- Protected intake takes no caller-supplied dates, actor sessions or
-- calculated values. Only an opaque comparison survives. Each of the
-- five authenticated stages still reads #54001's FULL authorized frame.
create function private.attendance_v2_adjacent_evidence(
 v private.attendance_v2_payroll_ordinary_value_offers,p_old jsonb
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  b private.attendance_v2_privilege_bindings%rowtype; x jsonb; d date; actual jsonb;
  next_days jsonb:='[]';
begin
  select * into strict b from private.attendance_v2_privilege_bindings
    where (version,organization_id,employer_id,office_id,staff_id,binding_kind,payroll_version)
      =(v.binding_version,v.organization_id,v.employer_id,v.office_id,v.staff_id,'worker',v.payroll_version);
  if (p_old->'caseId',p_old->'sealVersion',p_old->'periodStart',p_old->'periodEndExclusive')
     is distinct from (to_jsonb(v.close_case_id),to_jsonb(v.close_result_version),to_jsonb(v.effective_from),to_jsonb(v.effective_until))
    or pg_catalog.jsonb_array_length(p_old->'actualDays') not between 1 and 80
  then return null; end if;
  for x in select value from pg_catalog.jsonb_array_elements(p_old->'actualDays') loop
    d:=(x->>'workDate')::date;
    if d<v.effective_from or d>=v.effective_until then
      actual:=private.attendance_v2_approved_actual_day_snapshot(v.organization_id,v.employer_id,v.office_id,v.staff_id,
        b.assignment_version,b.employment_version,d,v.mode_version,pg_catalog.clock_timestamp());
      if actual->>'status' is distinct from 'confirmed' or actual->>'employerCoverage' is distinct from 'verified-single-office'
        or (actual->'workDate',actual->'assignmentVersion',actual->'employmentVersion')
          is distinct from (to_jsonb(d),to_jsonb(b.assignment_version),to_jsonb(b.employment_version))
        or actual->>'sourcePin' is null then return null; end if;
      x:=pg_catalog.jsonb_set(x,'{sourcePin}',actual->'sourcePin');
    end if;
    next_days:=next_days||pg_catalog.jsonb_build_array(x);
  end loop;
  return private.attendance_v2_adjacent_changes(p_old,pg_catalog.jsonb_set(p_old,'{actualDays}',next_days));
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_adjacent_changes(jsonb,jsonb),
 private.attendance_v2_adjacent_evidence(private.attendance_v2_payroll_ordinary_value_offers,jsonb)
 from public,anon,authenticated,service_role,mcp_import;

-- A finalized but unissued version remains an explicit link in the chain.
-- Validate its actual completed stages, never invent an issuance. The old
-- issued-only API keeps its contract for all other callers.
create or replace function private.attendance_v2_verification_ancestors(p_previous uuid)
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
      or (f.previous_id is null and f.lineage is distinct from '{"kind":"initial"}'::jsonb)
      or (f.previous_id is not null and coalesce(f.lineage->>'kind','') not in ('adjustment','replacement'))
      or exists(select 1 from private.attendance_v2_payroll_verification_materials m
           where m.verification_id=target and m.purpose='withdrawal')
      or not exists(select 1 from private.attendance_v2_payroll_verification_events e
           where e.verification_id=target and e.stage='finalize')
    then return null; end if;
    ids:=array_append(ids,target);
    target:=f.previous_id;
  end loop;
  return ids;
exception when no_data_found or too_many_rows then return null;
end $$;

create or replace function private.attendance_v2_verification_history_step(
  f private.attendance_v2_payroll_verifications,o private.attendance_v2_payroll_ordinary_value_offers,
  p_snapshot jsonb,p_final uuid,p_reopened timestamptz,p_issued boolean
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
    or p_snapshot->>'template' is distinct from (case when f.lineage->>'kind'='adjustment'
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
  if p_issued is distinct from exists(select from private.attendance_v2_payroll_verification_events x
       where x.verification_id=f.verification_id and x.stage='issue')
    or (not p_issued and exists(select from private.attendance_v2_payroll_verification_events x
       where x.verification_id=f.verification_id and x.stage='retrieve'))
  then return false; end if;
  for i in 1..(case when p_issued then 4 when exists(
    select from private.attendance_v2_payroll_verification_events x
    where x.verification_id=f.verification_id and x.stage='release') then 3 else 2 end) loop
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
revoke all on function private.attendance_v2_verification_history_step(private.attendance_v2_payroll_verifications,
  private.attendance_v2_payroll_ordinary_value_offers,jsonb,uuid,timestamptz,boolean)
  from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_verification_lineage(
  v private.attendance_v2_payroll_ordinary_value_offers,p_previous uuid
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  ids uuid[]:=private.attendance_v2_verification_ancestors(p_previous);
  parent_id uuid; parent private.attendance_v2_payroll_verifications%rowtype;
  successor private.attendance_v2_payroll_ordinary_value_offers%rowtype:=v;
  prior private.attendance_v2_payroll_ordinary_value_offers%rowtype;
  reopening private.attendance_v2_month_reopen_events%rowtype;
  old_record uuid; old_issue uuid; old_snapshot jsonb; changed jsonb;
  same_seal boolean; boundary jsonb; child_snapshot jsonb; stop_at timestamptz;
  issued_record uuid; issued_issue uuid; issued_snapshot jsonb;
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
        and o.close_result_version<=successor.close_result_version
        and (o.organization_id,o.employer_id,o.office_id,o.staff_id,o.contract_id,o.effective_from,o.effective_until)=
          (v.organization_id,v.employer_id,v.office_id,v.staff_id,v.contract_id,v.effective_from,v.effective_until)
        and (o.binding_version,o.payroll_version,o.mode_version,o.source_selection_id,o.master_selection_id,o.rate_version,o.rule_version)=
          (v.binding_version,v.payroll_version,v.mode_version,v.source_selection_id,v.master_selection_id,v.rate_version,v.rule_version)
        and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_withdrawals w where w.offer_id=o.offer_id);
    same_seal:=prior.close_result_version=successor.close_result_version;
    boundary:=null;
    if same_seal then
      if prior.close_case_id is distinct from successor.close_case_id
        or prior.visit_seal_pin is distinct from successor.visit_seal_pin
        or prior.source_family is distinct from successor.source_family
        or old_snapshot#>'{frame,sealVersion}' is distinct from to_jsonb(prior.close_result_version)
        or old_snapshot#>'{frame,caseId}' is distinct from to_jsonb(prior.close_case_id)
      then return null; end if;
      if parent_id=p_previous then
        boundary:=private.attendance_v2_adjacent_evidence(successor,old_snapshot->'frame');
      else
        if child_snapshot->'money' is distinct from old_snapshot->'money' then return null; end if;
        boundary:=private.attendance_v2_adjacent_changes(old_snapshot->'frame',child_snapshot->'frame');
      end if;
      if boundary is null then return null; end if;
      stop_at:=successor.recorded_at;
    else
    select e.* into strict reopening from private.attendance_v2_month_reopen_events e
      join private.attendance_v2_month_reseal_links l on l.reopen_reference=e.reference_id
      where (l.result_version,l.organization_id,l.employer_id,l.office_id,l.worker_id,l.period_start,e.prior_result_version,e.mode_version)=
        (successor.close_result_version,v.organization_id,v.employer_id,v.office_id,v.staff_id,v.effective_from,prior.close_result_version,v.mode_version)
        and (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.period_start,e.period_end_exclusive)=
          (v.organization_id,v.employer_id,v.office_id,v.staff_id,v.effective_from,v.effective_until);
    select private.attendance_v2_reseal_changes(a.days,b.days) into strict changed
      from private.attendance_v2_month_close_artifacts a join private.attendance_v2_month_close_artifacts b
        on (b.organization_id,b.employer_id,b.office_id,b.worker_id,b.period_start,b.period_end_exclusive,b.mode_version)=
           (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,a.mode_version)
      where (a.case_id,a.result_version,a.head_version)=(prior.close_case_id,prior.close_result_version,reopening.prior_head_version)
        and (b.case_id,b.result_version)=(successor.close_case_id,successor.close_result_version)
        and (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,a.mode_version)=
          (v.organization_id,v.employer_id,v.office_id,v.staff_id,v.effective_from,v.effective_until,v.mode_version)
        and a.days=old_snapshot->'value'->'basis'->'closed'->'days';
    if private.attendance_v2_reseal_changes_match(changed,reopening) is distinct from true then return null; end if;
    stop_at:=reopening.reopened_at;
    end if;
    if cardinality(ids)>1 or same_seal then
      if prior.source_family is distinct from v.source_family
        or (parent_id=p_previous and private.attendance_v2_verification_material_pins(parent_id,parent.previous_id) is null)
        or not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections s
          join private.attendance_v2_payroll_ordinary_value_proposals p on p.offer_id=s.selection_id
          join private.attendance_v2_payroll_ordinary_value_selections n on n.replaces_selection_id=s.selection_id
          where (s.selection_id,n.selection_id)=(prior.offer_id,successor.offer_id)
            and (s.actor_id,s.person_id,s.grant_version)=(prior.confirmer_actor,prior.confirmer_person,prior.confirmer_grant)
            and (p.actor_id,p.person_id,p.grant_version)=(prior.proposer_actor,prior.proposer_person,prior.proposer_grant)
            and p.proposed_at<=s.confirmed_at and s.confirmed_at<prior.expires_at
            and s.confirmed_at<=parent.recorded_at and stop_at<=n.confirmed_at)
        or private.attendance_v2_verification_history_step(parent,prior,old_snapshot,old_record,stop_at,old_issue is not null)
           is distinct from true
      then return null; end if;
    end if;
    -- Walk links, never sort by time. A skipped unissued value remains
    -- checked above; the money and seconds are relative to the last issue.
    select r.event_id,i.event_id,b.snapshot into issued_record,issued_issue,issued_snapshot
      from pg_catalog.unnest(ids) with ordinality h(id,n)
      join private.attendance_v2_payroll_verification_events i on i.verification_id=h.id and i.stage='issue'
      join private.attendance_v2_payroll_verification_events r on r.verification_id=h.id and r.stage='finalize'
      join private.attendance_v2_payroll_verification_events b on b.verification_id=h.id and b.stage='review'
      where h.n>=pg_catalog.array_position(ids,parent_id) order by h.n limit 1;
    if issued_issue is null then issued_record:=old_record;issued_snapshot:=old_snapshot;end if;
    edge:=jsonb_build_object('kind',case when issued_issue is null then 'replacement' else 'adjustment' end,
      'priorRecordId',issued_record,'priorIssuanceId',issued_issue,'priorSeconds',issued_snapshot->'amount'->'workedSeconds',
      'priorGrossYen',issued_snapshot->'amount'->'grossYen','priorCloseVersion',prior.close_result_version)
      ||case when same_seal then boundary else jsonb_build_object('reopenReference',reopening.reference_id) end
      ||case when same_seal then '{}'::jsonb when pg_catalog.jsonb_array_length(changed)=1 then
        jsonb_build_object('changedDay',reopening.corrected_work_date)
      else jsonb_build_object('changedDays',(select jsonb_agg(t.item->'current'->'day' order by t.i)
        from jsonb_array_elements(changed) with ordinality t(item,i))) end;
    if expected_edge is not null and expected_edge is distinct from edge then return null; end if;
    if parent_id=p_previous then immediate:=edge; end if;
    expected_edge:=parent.lineage;
    successor:=prior;child_snapshot:=old_snapshot;
  end loop;
  if expected_edge is distinct from '{"kind":"initial"}'::jsonb then return null; end if;
  return immediate;
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;

create or replace function private.attendance_v2_payroll_verification_case(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  f private.attendance_v2_payroll_verifications%rowtype;
  v private.attendance_v2_payroll_ordinary_value_offers%rowtype;
  c private.attendance_v2_ordinary_payroll_cases%rowtype;
  stages constant text[]:=array['review','finalize','release','issue','retrieve'];
  materials jsonb; position_no integer; next_no integer; stage_name text; progress text; actor_proof jsonb;
  reviewed jsonb; reviewed_pin text; issued uuid; finalized uuid; released uuid; activity uuid[];
  renewal private.attendance_v2_payroll_verification_renewals%rowtype;
  approval_expires timestamptz; output_record jsonb; export_summary jsonb;
  evidence jsonb; candidate jsonb; frame jsonb; amount jsonb; snapshot jsonb; evidence_pin text;
  dep_time jsonb; dep_payroll jsonb; dep_from date; dep_until date; dep_first date; dep_last date;
  dep_week integer; dep_month integer; dep_rule jsonb; dep_binding private.attendance_v2_privilege_bindings%rowtype;
  step_id uuid; deadline timestamptz; requires_proof boolean; action_pin text; t timestamptz;
begin
  if p_org is null or p_case is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed'
    or private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true
    or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null)
  then return null; end if;
  -- An arbitrary selector cannot lock an unrelated employer. The filter is
  -- followed by the live payroll and separate time/candidate authorization.
  t:=clock_timestamp();
  select x.* into strict f from private.attendance_v2_payroll_verifications x
    where (x.organization_id,x.close_case_id)=(p_org,p_case) and auth.uid()=any(x.actors)
      -- Multiple generations can reference this one seal. Follow the
      -- selected value chain. Never fall back to an older, still-live issue.
      and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections superseded
        where superseded.replaces_selection_id=x.value_version)
      and (x.expires_at>t or exists(select 1 from private.attendance_v2_payroll_verification_events e
        where e.verification_id=x.verification_id and e.stage='release')
        or exists(select 1 from private.attendance_v2_payroll_verification_renewals r
          where r.verification_id=x.verification_id and r.expires_at>t))
      and not exists(select 1 from private.attendance_v2_payroll_verification_materials m
        where m.verification_id=x.verification_id and m.purpose='withdrawal');
  -- Keep the employer-wide serialization point. A competing transaction
  -- may be running two full #422 observations. Do not wait through both
  -- and then begin another one on an exhausted statement budget. Only
  -- an authorized participant can reach this case. No stale result or
  -- request receipt is returned on contention.
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=f.employer_id for no key update nowait;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=f.employer_id for share nowait;
  end if;
  if not found then return null; end if;
  select o.* into strict v from private.attendance_v2_payroll_ordinary_value_offers o
    where (o.offer_id,o.organization_id,o.employer_id,o.office_id,o.staff_id,o.contract_id,o.close_case_id,o.effective_from,o.effective_until)=
      (f.value_version,p_org,f.employer_id,f.office_id,f.staff_id,f.contract_id,p_case,f.period_start,f.period_end);
  perform 1 from private.attendance_v2_office_controls o
    where (o.organization_id,o.state_version,o.mode)=(p_org,v.mode_version,'formal') for share;
  if not found or private.attendance_v2_privilege_lock_session() is distinct from true then return null; end if;
  perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null for share;
  if not found then return null; end if;

  materials:=private.attendance_v2_verification_material_pins(f.verification_id,f.previous_id);
  if materials is null
    or private.attendance_v2_verification_reserved(f.employer_id,f.contract_id,f.period_start,f.period_end,
       clock_timestamp(),f.verification_id,f.previous_id)
    or (f.previous_id is not null and not exists(select 1 from private.attendance_v2_payroll_verifications p
       where p.verification_id=f.previous_id and (p.actors,p.participants)=(f.actors,f.participants)))
  then return null; end if;
  position_no:=array_position(f.actors,auth.uid());
  stage_name:=stages[position_no];
  actor_proof:=f.participants->(position_no-1);
  c:=private.attendance_v2_verification_payroll_scope(v);
  if c.organization_id is null or actor_proof->'grant'->>'personId' is null
    or private.attendance_v2_ordinary_payroll_use(c,actor_proof->>'operation') is distinct from actor_proof->'grant'
    or (position_no<=3 and private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from actor_proof->'view')
    or private.attendance_v2_verification_parties(c,f.actors,clock_timestamp()) is distinct from f.participants
  then return null; end if;

  select e.snapshot,e.evidence_pin into reviewed,reviewed_pin from private.attendance_v2_payroll_verification_events e
    where e.verification_id=f.verification_id and e.stage='review';
  select array_agg(e.event_id order by array_position(stages,e.stage)) into activity
    from private.attendance_v2_payroll_verification_events e where e.verification_id=f.verification_id and e.stage<>'retrieve';
  finalized:=activity[2]; released:=activity[3]; issued:=activity[4];
  select r.* into renewal from private.attendance_v2_payroll_verification_renewals r
    where r.verification_id=f.verification_id order by r.expires_at desc limit 1;
  approval_expires:=coalesce(renewal.expires_at,f.expires_at);
  next_no:=coalesce(cardinality(activity),0)+1;
  progress:=case when next_no=position_no then 'pending' when next_no<position_no then 'waiting' else 'completed' end;
  if (p_write and progress<>'pending') or (released is null and clock_timestamp()>=approval_expires)
    or (renewal.renewal_id is not null and finalized is distinct from renewal.finalized_event_id)
    or exists(select 1 from private.attendance_v2_payroll_verification_events e
      cross join lateral (select array_position(stages,e.stage) as n) z
      where e.verification_id=f.verification_id and
        ((z.n<5 and z.n>=next_no) or (z.n=5 and issued is null)
          or (e.actor_id,e.person_id,e.grant_version,e.evidence_pin) is distinct from
            (f.actors[z.n],(f.participants->(z.n-1)->'grant'->>'personId')::uuid,
             (f.participants->(z.n-1)->'grant'->>'grantVersion')::bigint,reviewed_pin)))
  then return null; end if;
  evidence:=private.resolve_attendance_v2_payroll_ordinary_value(p_org,f.employer_id,f.office_id,f.staff_id,
    v.binding_version,v.payroll_version,f.contract_id,f.period_start,f.period_end,f.value_version);
  if evidence is null or private.attendance_v2_month_close_hash(evidence) is distinct from f.basis_pin
    or evidence->'basis'->'source'->>'sourceKind' is distinct from 'internal'
    or private.attendance_v2_verification_lineage(v,f.previous_id) is distinct from f.lineage then return null; end if;
  -- The exact approved basis fixes the #413 window before the native
  -- candidate read. Recheck against that returned frame below; a receipt
  -- committed during the calculation can never stamp an old raw frame
  -- with a fresh pin. No duplicate expensive native calculation.
  select * into strict dep_binding from private.attendance_v2_privilege_bindings
   where version=v.binding_version and (organization_id,employer_id,office_id,staff_id)=(p_org,f.employer_id,f.office_id,f.staff_id);
  dep_rule:=private.resolve_attendance_v2_ordinary_rule_version(p_org,f.employer_id,f.office_id,f.staff_id,
   dep_binding.assignment_version,dep_binding.employment_version,f.period_start,f.period_end,v.mode_version,(evidence->>'ruleVersion')::bigint);
  if dep_rule->>'status' is distinct from 'resolved' or dep_rule->>'regime' is distinct from 'ordinary' then return null;end if;
  dep_week:=(dep_rule->>'weekStartsOn')::integer;dep_month:=(dep_rule#>>'{monthlyOvertimePeriod,startDay}')::integer;
  if dep_week is null or dep_week not between 0 and 6 or dep_month is null or dep_month not between 1 and 28 then return null;end if;
  dep_first:=case when dep_month=1 then f.period_start else (f.period_start-interval '1 month')::date+dep_month-1 end;
  dep_last:=f.period_end+dep_month-1;
  dep_from:=dep_first-((extract(dow from dep_first)::integer-dep_week+7)%7);
  dep_until:=dep_last+((dep_week-extract(dow from dep_last)::integer+7)%7);
  if dep_until-dep_from not between 1 and 80 then return null;end if;
  dep_time:=private.attendance_v2_dependency_snapshot(p_org,f.employer_id,f.office_id,f.staff_id,dep_from,dep_until,'time');
  dep_payroll:=private.attendance_v2_dependency_snapshot(p_org,f.employer_id,f.office_id,f.staff_id,f.period_start,f.period_end,'payroll');
  if dep_time->>'status' is distinct from 'observed' or dep_payroll->>'status' is distinct from 'observed'
   or dep_time->>'modeVersion' is distinct from v.mode_version::text
   or dep_payroll->>'modeVersion' is distinct from v.mode_version::text then return null;end if;
  candidate:=public.read_attendance_v2_ordinary_payroll_candidate_case(p_org,p_case);
  frame:=candidate->'frame';
  if candidate->>'status' is distinct from 'ready' or candidate->>'valuePin' is null
    or (frame->>'caseId')::uuid is distinct from p_case or frame->'sealVersion' is distinct from evidence->'closeResultVersion'
    or frame->'rule'->'ruleVersion' is distinct from evidence->'ruleVersion'
    or (frame->'periodStart',frame->'periodEndExclusive') is distinct from (to_jsonb(f.period_start),to_jsonb(f.period_end))
    or candidate->'money'->>'hourlyYen' is distinct from evidence->'basis'->>'hourlyYen'
    or candidate->'money'->'sourceFamily' is distinct from evidence->'sourceFamily'
    or private.attendance_v2_payroll_evidence_matches_time_frame(evidence->'basis'->'closed',frame,
      evidence->>'sourceFamily',evidence->>'visitSealPin') is distinct from true
  then return null; end if;
  if f.lineage ? 'adjacentDays' and not exists(
    select 1 from private.attendance_v2_payroll_verification_events e
    where e.verification_id=f.previous_id and e.stage='review'
      and e.snapshot->'money'=candidate->'money'
      and private.attendance_v2_adjacent_changes(e.snapshot->'frame',frame)=
        pg_catalog.jsonb_build_object('adjacentDays',f.lineage->'adjacentDays','adjacentPin',f.lineage->'adjacentPin')
  ) then return null; end if;
  amount:=private.attendance_v2_verify_payroll_amount(frame,candidate->'money');
  if amount is null then return null; end if;
  -- framePin and valuePin also bind this reader's grants. Keep them in
  -- the action proof only. All native source pins inside the frame, the
  -- full approved money packet and the evidence remain actor independent.
  snapshot:=jsonb_build_object('frame',frame-'framePin','money',candidate->'money','value',evidence,
    'amount',amount,'lineage',f.lineage,'template',case
      when f.output_template is not null then f.output_template
      when f.lineage->>'kind'='adjustment'
      then 'ordinary-adjustment-nonpayment-v1' else 'ordinary-calculation-nonpayment-v1' end);
  -- Reader-specific frame/value pins remain excluded. Retain the
  -- actor-independent dependency pins in the private approval snapshot;
  -- old immutable reviewed/issued rows are not updated. A relevant
  -- post-migration event invalidates reuse even if numeric totals agree.
  if (frame#>>'{window,startSecond}')::bigint is distinct from extract(epoch from dep_from::timestamp at time zone 'Asia/Tokyo')::bigint
   or (frame#>>'{window,endSecond}')::bigint is distinct from extract(epoch from dep_until::timestamp at time zone 'Asia/Tokyo')::bigint
  then return null;end if;
  if (dep_time->>'receiptCount')::bigint>0 or (dep_payroll->>'receiptCount')::bigint>0 then
   snapshot:=snapshot||pg_catalog.jsonb_build_object('dependencyPin',private.attendance_v2_month_close_hash(
    pg_catalog.jsonb_build_array(dep_time->'pin',dep_payroll->'pin')));
  end if;
  if f.output_template is not null then
    export_summary:=private.attendance_v2_verification_export_summary(snapshot);
    if export_summary is null then return null; end if;
  end if;
  evidence_pin:=private.attendance_v2_month_close_hash(snapshot);
  if next_no>1 and (reviewed,reviewed_pin) is distinct from (snapshot,evidence_pin) then return null; end if;
  deadline:=(candidate->>'expiresAt')::timestamptz;
  if deadline is null then return null; end if;
  if released is null then deadline:=least(deadline,approval_expires); end if;
  requires_proof:=position_no<=3 and progress='pending';
  if requires_proof then
    step_id:=case position_no when 1 then f.review_id when 2 then f.final_id else coalesce(renewal.renewal_id,f.release_id) end;
  elsif position_no=5 and progress='pending' then
    output_record:=private.attendance_v2_verification_output(snapshot,finalized);
    if issued is null or output_record is null then return null; end if;
  end if;
  action_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(f.verification_id,f.fingerprint,materials,
    auth.uid(),auth.jwt()->>'session_id',actor_proof,candidate->'valuePin',stage_name,activity,evidence_pin,step_id,output_record->'pin'));
  -- Formal verification already holds its native employer/mode/session
  -- authority. On the write path retain the receipt lock through commit.
  if p_write then perform private.attendance_v2_dependency_lock(p_org);end if;
  if private.attendance_v2_dependency_snapshot(p_org,f.employer_id,f.office_id,f.staff_id,dep_from,dep_until,'time') is distinct from dep_time
   or private.attendance_v2_dependency_snapshot(p_org,f.employer_id,f.office_id,f.staff_id,f.period_start,f.period_end,'payroll') is distinct from dep_payroll
  then return null;end if;
  if private.attendance_v2_verification_parties(c,f.actors,clock_timestamp()) is distinct from f.participants
    or private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true or clock_timestamp()>=deadline
  then return null; end if;
  return jsonb_build_object('verificationId',f.verification_id,'grant',actor_proof->'grant','snapshot',snapshot,
    'evidencePin',evidence_pin,'document',output_record->'document',
    'view',jsonb_build_object('status','ready','stage',stage_name,'progress',progress,'kind',f.lineage->'kind',
      'candidate',candidate,'amount',amount,'deadline',deadline,'pin',action_pin,'outputPin',output_record->'pin',
      'previous',case when f.previous_id is not null and position_no<=3 then jsonb_build_object(
        'workedSeconds',f.lineage->'priorSeconds','grossYen',f.lineage->'priorGrossYen')
        ||case when f.lineage ? 'adjacentDays' then jsonb_build_object('adjacentDays',f.lineage->'adjacentDays')
          when f.lineage ? 'changedDays' then jsonb_build_object('changedDays',f.lineage->'changedDays')
          else jsonb_build_object('changedDay',f.lineage->'changedDay') end end,
      'proofActionId',case when requires_proof then f.verification_id end,'reviewId',step_id,
      'canReauthenticateWithPassword',requires_proof and public.current_user_has_password())
      ||case when export_summary is null then '{}'::jsonb else jsonb_build_object('outputSummary',export_summary) end);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected or lock_not_available then return null;
end $$;

-- The same chain rule applies to the existing explicit final-yen policy.
-- Still compare both verified final values without a second rounding.
create or replace function private.attendance_v2_verification_ceiling_path(
  p_projection jsonb,p_template text,p_lineage jsonb,p_previous uuid
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare
  ids uuid[];
  kind text:=p_lineage->>'kind';
  pin text:=p_projection->>'roundingPin';
begin
  if (pin~'^[a-f0-9]{64}$' and p_projection=jsonb_build_object(
      'roundingMode','confirmed-final-yen-ceiling','roundingPin',pin)
    and ((p_template='ordinary-calculation-nonpayment-v2' and kind in ('initial','replacement')
          and p_lineage->>'priorIssuanceId' is null)
      or (p_template='legacy-v1' and kind='adjustment' and p_lineage->>'priorIssuanceId' is not null))
    and (p_previous is null)=(kind='initial')) is distinct from true then return false; end if;
  if p_previous is null then return true; end if;
  ids:=private.attendance_v2_verification_ancestors(p_previous);
  if ids is null or cardinality(ids)=0 then return false; end if;
  if kind='adjustment' and p_lineage->'priorIssuanceId' is distinct from (
    select pg_catalog.to_jsonb(i.event_id)
    from pg_catalog.unnest(ids) with ordinality p(id,n)
    join private.attendance_v2_payroll_verification_events i on i.verification_id=p.id and i.stage='issue'
    order by p.n limit 1
  ) then return false; end if;
  return not exists (
    select 1 from private.attendance_v2_payroll_verifications f
    left join private.attendance_v2_payroll_verification_events b on b.verification_id=f.verification_id and b.stage='review'
    left join private.attendance_v2_payroll_verification_events i on i.verification_id=f.verification_id and i.stage='issue'
    where f.verification_id=any(ids) and (
      (f.lineage->>'kind'<>'adjustment' and f.output_template is distinct from 'ordinary-calculation-nonpayment-v2')
      or b.snapshot->>'template' is distinct from (case when f.lineage->>'kind'<>'adjustment'
        then 'ordinary-calculation-nonpayment-v2' else 'ordinary-adjustment-nonpayment-v1' end)
      or b.snapshot->'money'->>'roundingMode' is distinct from 'confirmed-final-yen-ceiling'
      or b.snapshot->'money'->'roundingPin' is distinct from to_jsonb(pin)
      or b.snapshot->'amount'->>'version' is distinct from 'ordinary-final-ceiling-v1'
      or b.snapshot->'amount'->'roundingPin' is distinct from to_jsonb(pin)
      or (i.event_id is not null and i.evidence_pin is distinct from b.evidence_pin)
      or (kind='replacement' and i.event_id is not null)
    )
  );
end $$;
