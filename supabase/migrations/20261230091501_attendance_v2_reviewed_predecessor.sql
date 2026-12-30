-- #292. Preserve the existing #480 scope error before the reseal checks.
create or replace function private.attendance_v2_guard_visit_review()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
  d private.attendance_v2_visit_duty_declarations%rowtype;
  e private.attendance_v2_month_reopen_events%rowtype;
begin
  select x.* into d from private.attendance_v2_visit_duty_declarations x
    where (x.declaration_id,x.organization_id)=(new.declaration_id,new.organization_id);
  if not found then raise check_violation using message='attendance change source scope mismatch'; end if;
  perform 1 from private.attendance_v2_identity_employers i where i.employer_id=d.employer_id for no key update;
  if not found or pg_catalog.current_setting('transaction_isolation')<>'read committed' then
    raise check_violation using message='attendance visit write unavailable';
  end if;
  e:=private.attendance_v2_visit_open_month(d);
  if e.reference_id is null then
    perform private.attendance_v2_guard_visit_reseal(d.organization_id,d.employer_id,d.office_id,
      d.worker_id,d.work_date,d.mode_version);
  elsif new.actor_id is distinct from auth.uid() or new.actor_id=d.actor_id
    or new.reviewer_person_id=d.subject_person_id or new.evidence_pins<>d.evidence_pins
    or not exists(select 1 from private.attendance_v2_reopen_visit_steps s
      where (s.reopen_reference,s.organization_id,s.work_date,s.source_revision)
        =(e.reference_id,e.organization_id,d.work_date,d.revision))
  then raise check_violation using message='attendance visit month awaiting reseal'; end if;
  -- #392 independently checks the assigned reviewer, latest declaration,
  -- full current source and permitted confirmation/return at commit.
  return new;
end $$;
revoke all on function private.attendance_v2_guard_visit_review()
  from public,anon,authenticated,service_role,mcp_import;

-- A later approved selection makes this review ineligible for finalization.
-- It is still a link, never a final record or a basis for a signed difference.
-- Lineage checks the exact successor and replays the complete saved evidence.
create function private.attendance_v2_replaced_review(
  f private.attendance_v2_payroll_verifications,
  events private.attendance_v2_payroll_verification_events[],
  successor private.attendance_v2_payroll_ordinary_value_selections,
  renewed boolean
) returns boolean language sql immutable strict security invoker set search_path='' as $$
  select (not renewed and cardinality(events)=1
    and (events[1]).stage='review' and (events[1]).verification_id=f.verification_id
    and (events[1]).recorded_at>=f.recorded_at and (events[1]).recorded_at<f.expires_at
    and private.attendance_v2_month_close_hash((events[1]).snapshot)=(events[1]).evidence_pin
    and successor.replaces_selection_id=f.value_version and successor.selection_id<>f.value_version
    and (events[1]).recorded_at<=successor.confirmed_at) is true
$$;
revoke all on function private.attendance_v2_replaced_review(private.attendance_v2_payroll_verifications,
  private.attendance_v2_payroll_verification_events[],private.attendance_v2_payroll_ordinary_value_selections,boolean)
  from public,anon,authenticated,service_role,mcp_import;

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
      or (not exists(select 1 from private.attendance_v2_payroll_verification_events e
            where e.verification_id=target and e.stage='finalize')
        and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections n
            where n.replaces_selection_id=f.value_version and private.attendance_v2_replaced_review(
              f,array(select e from private.attendance_v2_payroll_verification_events e
                where e.verification_id=target limit 2),n,
              exists(select 1 from private.attendance_v2_payroll_verification_renewals r where r.verification_id=target))))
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
  if p_reopened is null or f.value_version is distinct from o.offer_id
    or (p_final is null and (p_issued is distinct from false
      or exists(select 1 from private.attendance_v2_payroll_verification_events x
           where x.verification_id=f.verification_id and x.stage<>'review')
      or not exists(select 1 from private.attendance_v2_payroll_ordinary_value_selections n
           where n.replaces_selection_id=f.value_version)))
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
    or (p_final is not null and private.attendance_v2_verification_output(p_snapshot,p_final) is null)
  then return false; end if;

  for r in select x.* from private.attendance_v2_payroll_verification_renewals x
    where x.verification_id=f.verification_id order by x.expires_at loop
    if p_final is null or r.finalized_event_id<>p_final or r.prior_action_id<>release_step or r.recorded_at<release_until then return false; end if;
    release_step:=r.renewal_id; release_from:=r.recorded_at; release_until:=r.expires_at;
  end loop;
  if p_issued is distinct from exists(select from private.attendance_v2_payroll_verification_events x
       where x.verification_id=f.verification_id and x.stage='issue')
    or (not p_issued and exists(select from private.attendance_v2_payroll_verification_events x
       where x.verification_id=f.verification_id and x.stage='retrieve'))
  then return false; end if;
  for i in 1..(case when p_final is null then 1 when p_issued then 4 when exists(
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
      from private.attendance_v2_payroll_verification_events b
      left join private.attendance_v2_payroll_verification_events r on r.verification_id=b.verification_id and r.stage='finalize'
      left join private.attendance_v2_payroll_verification_events i on i.verification_id=b.verification_id and i.stage='issue'
      where b.verification_id=parent_id and b.stage='review'
        and private.attendance_v2_month_close_hash(b.snapshot)=b.evidence_pin
        and (r.event_id is null or b.evidence_pin=r.evidence_pin);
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
    if cardinality(ids)>1 or same_seal or old_record is null then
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
revoke all on function private.attendance_v2_verification_ancestors(uuid),
  private.attendance_v2_verification_lineage(private.attendance_v2_payroll_ordinary_value_offers,uuid)
  from public,anon,authenticated,service_role,mcp_import;
