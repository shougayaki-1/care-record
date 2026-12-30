-- #292. Close a replaced review at independent confirmation, not intake.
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
      -- An offer does not replace the selected value. A still-open review
      -- may legitimately finish between receipt and independent selection.
      -- Do not move the cutoffs for finalized records or reopened months.
      if old_record is null then
        select n.confirmed_at into strict stop_at from private.attendance_v2_payroll_ordinary_value_selections n
          where (n.selection_id,n.replaces_selection_id)=(successor.offer_id,prior.offer_id)
            and n.confirmed_at>=successor.recorded_at and n.confirmed_at<successor.expires_at;
      else
        stop_at:=successor.recorded_at;
      end if;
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
revoke all on function private.attendance_v2_verification_lineage(private.attendance_v2_payroll_ordinary_value_offers,uuid)
  from public,anon,authenticated,service_role,mcp_import;
