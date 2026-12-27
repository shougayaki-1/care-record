-- #573. Establish a separately reviewed calculation source from the current
-- #422 frame, never from a simulation, a client projection or a gross figure.
-- A reviewer, finalizer, release officer, issuer and retriever are distinct.
-- Only a private, independently admitted non-payment case can reach the RPCs.
-- Bind the exact ASCII row to the issued record, without including the
-- earlier record or its gross in the retrieval card. Only the audited
-- retrieval procedure can return the underlying document.
create function private.attendance_v2_verification_output(p_snapshot jsonb,p_record uuid)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare
  amount jsonb:=p_snapshot->'amount'; prior jsonb:=p_snapshot->'lineage';
  template text:=p_snapshot->>'template'; document jsonb; cells text;
  seconds integer:=(amount->>'workedSeconds')::integer; yen bigint:=(amount->>'grossYen')::bigint;
begin
  if prior->>'kind'='adjustment' then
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

create function private.attendance_v2_payroll_verification_case(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  f private.attendance_v2_payroll_verifications%rowtype;
  v private.attendance_v2_payroll_ordinary_value_offers%rowtype;
  c private.attendance_v2_ordinary_payroll_cases%rowtype;
  stages constant text[]:=array['review','finalize','release','issue','retrieve'];
  materials jsonb; position_no integer; next_no integer; stage_name text; progress text; actor_proof jsonb;
  reviewed jsonb; reviewed_pin text; issued uuid; finalized uuid; released uuid; activity uuid[];
  renewal private.attendance_v2_payroll_verification_renewals%rowtype;
  approval_expires timestamptz; output_record jsonb;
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
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=f.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=f.employer_id for share;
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
    'amount',amount,'lineage',f.lineage,'template',case when f.lineage->>'kind'='adjustment'
      then 'ordinary-adjustment-nonpayment-v1' else 'ordinary-calculation-nonpayment-v1' end);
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
      'canReauthenticateWithPassword',requires_proof and public.current_user_has_password()));
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.attendance_v2_payroll_verification_case(uuid,uuid,boolean)
  from public,anon,authenticated,service_role,mcp_import;

create function public.read_attendance_v2_payroll_verification(p_organization_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select coalesce(private.attendance_v2_payroll_verification_case(p_organization_id,p_case_id,false)->'view',
    '{"status":"denied"}'::jsonb)
$$;
revoke all on function public.read_attendance_v2_payroll_verification(uuid,uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_payroll_verification(uuid,uuid) to authenticated;

-- No dates, amounts, source family, revision kind, record references or
-- role assignment can be submitted by an authenticated caller. A stale or
-- conflicting request rolls back the event, the audit and the consumed proof.
create function public.apply_attendance_v2_payroll_verification(
  p_organization_id uuid,p_case_id uuid,p_stage text,p_expected_pin text,p_request_id uuid,p_reauth_token text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  ctx jsonb; card jsonb; after_write jsonb; assignment uuid; step_id uuid; recorded timestamptz;
  event_ref uuid;
begin
  if p_request_id is null or p_expected_pin is null or p_expected_pin!~'^[a-f0-9]{64}$'
    or p_stage is null or p_stage not in ('review','finalize','release','issue','retrieve')
    or p_reauth_token is null or (case when p_stage in ('review','finalize','release')
      then p_reauth_token!~'^[A-Za-z0-9_-]{43}$' else p_reauth_token<>'' end)
  then return '{"status":"held"}'::jsonb; end if;
  ctx:=private.attendance_v2_payroll_verification_case(p_organization_id,p_case_id,true);
  card:=ctx->'view';
  if (card->>'stage',card->>'progress',card->>'pin') is distinct from (p_stage,'pending',p_expected_pin)
  then return '{"status":"held"}'::jsonb; end if;
  assignment:=(ctx->>'verificationId')::uuid;
  if p_stage in ('review','finalize','release') then
    step_id:=(card->>'reviewId')::uuid;
    if card->'canReauthenticateWithPassword' is distinct from 'true'::jsonb or step_id is null
      or (card->>'proofActionId')::uuid is distinct from assignment then return '{"status":"held"}'::jsonb; end if;
    perform 1 from public.reauth_grants g where g.user_id=auth.uid() and g.auth_session_id=auth.jwt()->>'session_id'
      and g.purpose='attendance_v2_privilege_decision' and g.attendance_v2_organization_id=p_organization_id
      and g.attendance_v2_decision_id=assignment and g.attendance_v2_review_id=step_id
      and g.attendance_v2_mode_version is null and g.used_at is null
      and g.token_hash=encode(extensions.digest(p_reauth_token,'sha256'),'hex') for update;
    if not found or private.consume_attendance_v2_bound_reauth(
      'attendance_v2_privilege_decision',p_organization_id,assignment,null::bigint,step_id,p_reauth_token) is distinct from true
    then raise check_violation; end if;
  end if;
  recorded:=clock_timestamp();
  if recorded>=(card->>'deadline')::timestamptz then raise check_violation; end if;
  insert into private.attendance_v2_payroll_verification_events(
    verification_id,stage,actor_id,person_id,request_id,grant_version,action_pin,evidence_pin,snapshot,recorded_at)
    values(assignment,p_stage,auth.uid(),(ctx->'grant'->>'personId')::uuid,p_request_id,
      (ctx->'grant'->>'grantVersion')::bigint,p_expected_pin,ctx->>'evidencePin',
      case when p_stage='review' then ctx->'snapshot' end,recorded) returning event_id into event_ref;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_organization_id,auth.uid(),'attendance_v2.payroll-verification.'||p_stage,'attendance_v2_payroll_verification',
      assignment::text,auth.jwt()->>'session_id',p_request_id::text,'success',
      jsonb_build_object('verificationOnly',true,'kind',card->'kind','eventId',event_ref,'template',ctx->'snapshot'->'template'));
  -- The employer lock serializes native writers. Visit evidence outside the
  -- sealed month can change independently while taking a proof or auditing.
  -- Observe all evidence and permissions after the write, before any output.
  after_write:=private.attendance_v2_payroll_verification_case(p_organization_id,p_case_id,false);
  if after_write->'verificationId' is distinct from ctx->'verificationId'
    or after_write->'grant' is distinct from ctx->'grant'
    or after_write->'snapshot' is distinct from ctx->'snapshot'
    or after_write->'view'->'candidate' is distinct from card->'candidate'
    or after_write->'view'->>'progress' is distinct from (case when p_stage='retrieve' then 'pending' else 'completed' end)
    or clock_timestamp()>=(card->>'deadline')::timestamptz then raise check_violation; end if;
  if p_stage<>'retrieve' then
    return jsonb_build_object('status',case p_stage when 'review' then 'reviewed' when 'finalize' then 'finalized'
      when 'release' then 'released' else 'issued' end);
  end if;
  if ctx->>'document' is null or after_write->'document' is distinct from ctx->'document'
    or after_write->'view'->'pin' is distinct from card->'pin' then raise check_violation; end if;
  return jsonb_build_object('status','retrieved','caseId',p_case_id,'actionPin',p_expected_pin,'document',ctx->'document');
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation
  or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end $$;
revoke all on function public.apply_attendance_v2_payroll_verification(uuid,uuid,text,text,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.apply_attendance_v2_payroll_verification(uuid,uuid,text,text,uuid,text) to authenticated;
