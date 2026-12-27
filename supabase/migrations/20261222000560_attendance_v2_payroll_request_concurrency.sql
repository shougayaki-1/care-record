-- #573 / X12. A second delivery of the same request must not spend
-- the role's entire statement budget waiting behind a pair of complete
-- 422 observations. Keep the unique actor/request constraint as the
-- durable arbiter. Never send an earlier download in response to a retry.
create or replace function public.apply_attendance_v2_payroll_verification(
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
  -- The lock key has exactly the scope of unique(actor_id,request_id).
  -- No employer, other user's identifier or caller-selected resource can
  -- serve as the lock owner. A collision can only hold a request.
  if p_organization_id is null or p_case_id is null
    or private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) is distinct from true
  then return '{"status":"held"}'::jsonb; end if;
  if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(
    'attendance-v2-payroll-verification:'||auth.uid()::text||':'||p_request_id::text,0))
  then return '{"status":"held"}'::jsonb; end if;
  -- The full 512 authorization, proof, audit and final observations follow.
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
