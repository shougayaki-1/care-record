-- #573 / #292. Keep the #640 immediate-predecessor and issuance checks
-- for every edge. A multi-day seal must exactly match the whole reopening
-- record. Persist all affected dates, but settle one net monthly delta.
-- A single day retains the existing JSON, fingerprints and output format.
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
      'priorCloseVersion',prior.close_result_version)
      ||case when pg_catalog.jsonb_array_length(changed)=1 then
        jsonb_build_object('changedDay',reopening.corrected_work_date)
      else jsonb_build_object('changedDays',(select jsonb_agg(t.item->'current'->'day' order by t.i)
        from jsonb_array_elements(changed) with ordinality t(item,i))) end;
    if expected_edge is not null and expected_edge is distinct from edge then return null; end if;
    if parent_id=p_previous then immediate:=edge; end if;
    expected_edge:=parent.lineage;
    successor:=prior;
  end loop;
  if expected_edge is distinct from '{"kind":"initial"}'::jsonb then return null; end if;
  return immediate;
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;

revoke all on function private.attendance_v2_verification_lineage(private.attendance_v2_payroll_ordinary_value_offers,uuid)
  from public,anon,authenticated,service_role,mcp_import;

-- #610. Only the three roles that could see the previous amount and day
-- get those dates. No change to the signed export or its disclosure.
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
  if private.attendance_v2_verification_parties(c,f.actors,clock_timestamp()) is distinct from f.participants
    or private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true or clock_timestamp()>=deadline
  then return null; end if;
  return jsonb_build_object('verificationId',f.verification_id,'grant',actor_proof->'grant','snapshot',snapshot,
    'evidencePin',evidence_pin,'document',output_record->'document',
    'view',jsonb_build_object('status','ready','stage',stage_name,'progress',progress,'kind',f.lineage->'kind',
      'candidate',candidate,'amount',amount,'deadline',deadline,'pin',action_pin,'outputPin',output_record->'pin',
      'previous',case when f.previous_id is not null and position_no<=3 then jsonb_build_object(
        'workedSeconds',f.lineage->'priorSeconds','grossYen',f.lineage->'priorGrossYen')
        ||case when f.lineage ? 'changedDays' then jsonb_build_object('changedDays',f.lineage->'changedDays')
          else jsonb_build_object('changedDay',f.lineage->'changedDay') end end,
      'proofActionId',case when requires_proof then f.verification_id end,'reviewId',step_id,
      'canReauthenticateWithPassword',requires_proof and public.current_user_has_password())
      ||case when export_summary is null then '{}'::jsonb else jsonb_build_object('outputSummary',export_summary) end);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected or lock_not_available then return null;
end $$;
revoke all on function private.attendance_v2_payroll_verification_case(uuid,uuid,boolean)
  from public,anon,authenticated,service_role,mcp_import;
