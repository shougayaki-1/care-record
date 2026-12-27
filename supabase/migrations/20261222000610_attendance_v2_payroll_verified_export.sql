-- #573 / #305 T48. Protected opt-in at the original admission only.
-- Null is the existing v1 contract. No rewrite, reissue or template
-- override on review, renewal, release, issuance or retrieval.
alter table private.attendance_v2_payroll_verifications
  add column output_template text,
  add constraint payroll_verification_output_template check (output_template is null or
    (output_template='ordinary-calculation-nonpayment-v2'
     and lineage->>'kind' in ('initial','replacement') and lineage->>'priorIssuanceId' is null) is true);

-- Share the full #511 admission, including the same employer lock,
-- independent materials, grant pins, source and lineage rechecks.
create function private.admit_attendance_v2_payroll_verification(
  p_org uuid,p_value uuid,p_previous uuid,p_actors uuid[],p_source uuid,p_independent uuid,
  p_fingerprint text,p_expires timestamptz,p_template text
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare
  v private.attendance_v2_payroll_ordinary_value_offers%rowtype;
  c private.attendance_v2_ordinary_payroll_cases%rowtype;
  evidence jsonb; lineage jsonb; participants jsonb; t timestamptz; created uuid;
begin
  if p_template is null or p_template not in ('legacy-v1','ordinary-calculation-nonpayment-v2')
    or current_setting('transaction_isolation')<>'read committed' or p_org is null or p_value is null
    or p_fingerprint is null or p_fingerprint!~'^[a-f0-9]{64}$' or p_expires is null or not isfinite(p_expires)
    or private.attendance_v2_verification_evidence_distinct(array[p_source,p_independent]) is distinct from true
  then return null; end if;
  select o.* into strict v from private.attendance_v2_payroll_ordinary_value_offers o
    where (o.organization_id,o.offer_id)=(p_org,p_value);
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=v.employer_id for update;
  if not found then return null; end if;
  t:=clock_timestamp();
  if p_expires<=t or p_expires>t+interval '30 minutes' or (p_expires at time zone 'Asia/Tokyo')::date<>(t at time zone 'Asia/Tokyo')::date
    or private.attendance_v2_verification_reserved(v.employer_id,v.contract_id,v.effective_from,v.effective_until,t,null,p_previous)
    or exists(select 1 from private.attendance_v2_ordinary_payroll_cases x
      join private.attendance_v2_identity_revisions i on i.version=x.payroll_version and i.kind='payroll'
      where (i.employer_id,i.entity_id)=(v.employer_id,v.contract_id)
        and x.period_start<v.effective_until and v.effective_from<x.period_end)
    or exists(select 1 from private.attendance_v2_ordinary_payroll_offers x
      where (x.employer_id,x.payroll_version,x.period_start)=(v.employer_id,v.payroll_version,v.effective_from)
        and x.expires_at>t and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=x.offer_id))
  then return null; end if;
  evidence:=private.resolve_attendance_v2_payroll_ordinary_value(p_org,v.employer_id,v.office_id,v.staff_id,
    v.binding_version,v.payroll_version,v.contract_id,v.effective_from,v.effective_until,p_value);
  if evidence->'basis'->'source'->>'sourceKind' is distinct from 'internal'
    or evidence->'basis'->'master'->'rounding'->>'amountMode' is distinct from 'none'
  then return null; end if;
  c:=private.attendance_v2_verification_payroll_scope(v);
  participants:=private.attendance_v2_verification_parties(c,p_actors,clock_timestamp());
  lineage:=private.attendance_v2_verification_lineage(v,p_previous);
  if p_template='ordinary-calculation-nonpayment-v2' and
    (lineage->>'kind' in ('initial','replacement') and lineage->>'priorIssuanceId' is null) is distinct from true
  then return null; end if;
  if participants is null or lineage is null or (p_previous is not null and not exists(
    select 1 from private.attendance_v2_payroll_verifications p
    where p.verification_id=p_previous and p.actors=p_actors and p.participants=private.attendance_v2_verification_parties(c,p_actors,t)))
    then return null; end if;
  insert into private.attendance_v2_payroll_verifications(organization_id,employer_id,office_id,staff_id,contract_id,
    period_start,period_end,close_case_id,value_version,basis_pin,previous_id,lineage,actors,participants,fingerprint,recorded_at,expires_at,output_template)
    values(p_org,v.employer_id,v.office_id,v.staff_id,v.contract_id,v.effective_from,v.effective_until,v.close_case_id,
      p_value,private.attendance_v2_month_close_hash(evidence),p_previous,lineage,p_actors,participants,p_fingerprint,t,p_expires,nullif(p_template,'legacy-v1'))
    returning verification_id into created;
  insert into private.attendance_v2_payroll_verification_materials(evidence_id,verification_id,purpose,recorded_at,fingerprint)
    values(p_source,created,'source',t,p_fingerprint),(p_independent,created,'independent',t,null);
  insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p_org,'attendance_v2.payroll-verification.admitted','attendance_v2_payroll_verification',created::text,p_source::text,
      'success',jsonb_build_object('verificationOnly',true,'periodStart',v.effective_from,'kind',lineage->'kind')||
       case when p_template='legacy-v1' then '{}'::jsonb else jsonb_build_object('template',p_template) end);
  if clock_timestamp()>=p_expires or private.attendance_v2_verification_parties(c,p_actors,clock_timestamp()) is distinct from participants
    or private.resolve_attendance_v2_payroll_ordinary_value(p_org,v.employer_id,v.office_id,v.staff_id,
      v.binding_version,v.payroll_version,v.contract_id,v.effective_from,v.effective_until,p_value) is distinct from evidence
    or clock_timestamp()>=p_expires then raise check_violation; end if;
  return created;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation
  or serialization_failure or deadlock_detected then return null;
end $$;

-- The original call retains v1 for initial, replacement and adjustment
-- cases. No defaulted argument or new browser-visible RPC.
create or replace function private.admit_attendance_v2_payroll_verification(
  p_org uuid,p_value uuid,p_previous uuid,p_actors uuid[],p_source uuid,p_independent uuid,
  p_fingerprint text,p_expires timestamptz
) returns uuid language sql volatile security invoker set search_path='' as $$
  select private.admit_attendance_v2_payroll_verification(
    p_org,p_value,p_previous,p_actors,p_source,p_independent,p_fingerprint,p_expires,'legacy-v1')
$$;
revoke all on function
  private.admit_attendance_v2_payroll_verification(uuid,uuid,uuid,uuid[],uuid,uuid,text,timestamptz,text),
  private.admit_attendance_v2_payroll_verification(uuid,uuid,uuid,uuid[],uuid,uuid,text,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

-- Only #510's confirmed in-period seconds. Additional weekly overtime
-- already excludes daily overtime. The >60 h and night components overlap
-- that same total. Neither adds duration. No unissued record reference.
create function private.attendance_v2_verification_export_summary(p_snapshot jsonb)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare
  amount jsonb:=p_snapshot->'amount'; seal jsonb:=p_snapshot->'frame'->'sealVersion';
  seconds integer:=(amount->>'workedSeconds')::integer;
  daily integer:=(amount->>'dailySeconds')::integer;
  weekly integer:=(amount->>'additionalWeeklySeconds')::integer;
  over_sixty integer:=(amount->>'over60Seconds')::integer;
  yen bigint:=(amount->>'grossYen')::bigint;
begin
  if (p_snapshot->>'template'='ordinary-calculation-nonpayment-v2'
    and p_snapshot->'lineage'->>'kind' in ('initial','replacement')
    and p_snapshot->'lineage'->>'priorIssuanceId' is null
    and seal=p_snapshot->'value'->'closeResultVersion'
    and jsonb_typeof(seal)='number' and (seal::text)::bigint between 1 and 9007199254740991
    and amount->'workedSeconds'=to_jsonb(seconds) and seconds between 0 and 31*86400
    and amount->'dailySeconds'=to_jsonb(daily) and daily between 0 and seconds
    and amount->'additionalWeeklySeconds'=to_jsonb(weekly) and weekly between 0 and seconds-daily
    and amount->'over60Seconds'=to_jsonb(over_sixty) and over_sixty between 0 and daily+weekly
    and amount->'grossYen'=to_jsonb(yen) and yen between 0 and 9007199254740991)
    is distinct from true then return null; end if;
  return jsonb_build_object('documentKind',p_snapshot->'template','sealVersion',seal,'overtimeSeconds',daily+weekly);
exception when data_exception then return null;
end $$;
revoke all on function private.attendance_v2_verification_export_summary(jsonb)
  from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_verification_output(p_snapshot jsonb,p_record uuid)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare
  amount jsonb:=p_snapshot->'amount'; prior jsonb:=p_snapshot->'lineage';
  template text:=p_snapshot->>'template'; document jsonb; cells text;
  seconds integer:=(amount->>'workedSeconds')::integer; yen bigint:=(amount->>'grossYen')::bigint;
begin
  if template='ordinary-calculation-nonpayment-v2' then
    document:=private.attendance_v2_verification_export_summary(p_snapshot);
    if document is null then return null; end if;
    document:=document||jsonb_build_object('recordId',p_record,'workedSeconds',seconds,'grossYen',yen);
    cells:=template||','||p_record::text||','||(document->>'sealVersion')||','||seconds::text||','||
      (document->>'overtimeSeconds')||','||yen::text;
  elsif prior->>'kind'='adjustment' then
    if template is distinct from 'ordinary-adjustment-nonpayment-v1'
      or prior->>'priorIssuanceId' is null or prior->>'priorRecordId' is null
      or (prior->>'priorRecordId')::uuid=p_record then return null; end if;
    seconds:=seconds-(prior->>'priorSeconds')::integer;
    yen:=yen-(prior->>'priorGrossYen')::bigint;
    document:=jsonb_build_object('documentKind',template,'priorRecordId',prior->'priorRecordId',
      'revisedRecordId',p_record,'workedSecondsDifference',seconds,'grossYenDifference',yen);
    cells:=template||','||(prior->>'priorRecordId')||','||p_record::text||','||seconds::text||','||yen::text;
  elsif prior->>'kind' in ('initial','replacement') then
    if template is distinct from 'ordinary-calculation-nonpayment-v1'
      or prior->>'priorIssuanceId' is not null then return null; end if;
    document:=jsonb_build_object('documentKind',template,'recordId',p_record,'workedSeconds',seconds,'grossYen',yen);
    cells:=template||','||p_record::text||','||seconds::text||','||yen::text;
  end if;
  if cells is null then return null; end if;
  return jsonb_build_object('document',document,'pin',encode(extensions.digest(cells,'sha256'),'hex'));
end $$;
revoke all on function private.attendance_v2_verification_output(jsonb,uuid)
  from public,anon,authenticated,service_role,mcp_import;

-- Preserve #590 admission, grants, NOWAIT and replay handling. Pin the
-- selected template in the first review and every subsequent observation.
-- The read card exposes no record ID. Only #560 audited retrieval returns
-- the final record and all columns, guarded by the issued row digest.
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
        'workedSeconds',f.lineage->'priorSeconds','grossYen',f.lineage->'priorGrossYen','changedDay',f.lineage->'changedDay') end,
      'proofActionId',case when requires_proof then f.verification_id end,'reviewId',step_id,
      'canReauthenticateWithPassword',requires_proof and public.current_user_has_password())
      ||case when export_summary is null then '{}'::jsonb else jsonb_build_object('outputSummary',export_summary) end);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected or lock_not_available then return null;
end $$;
revoke all on function private.attendance_v2_payroll_verification_case(uuid,uuid,boolean)
  from public,anon,authenticated,service_role,mcp_import;
