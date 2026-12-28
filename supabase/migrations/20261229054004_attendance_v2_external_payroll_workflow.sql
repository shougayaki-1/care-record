-- Native connected workflow for confirmed external result. No new grant
-- purpose, no raw payment file; output is explicitly a nonpayment document.
create function private.attendance_v2_external_payroll_case(p_org uuid,p_id uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_external_payroll_results%rowtype;
 v private.attendance_v2_payroll_ordinary_value_offers%rowtype;
 c private.attendance_v2_ordinary_payroll_cases%rowtype; ctx jsonb; candidate jsonb; evidence jsonb;
 snapshot jsonb; reviewed jsonb; ep text; grant_proof jsonb; activity uuid[]; stage_name text; progress text;
 position_no integer; next_no integer; step_id uuid; deadline timestamptz; t timestamptz;
 dep_time jsonb; dep_payroll jsonb; dep_from date; dep_until date; dep_first date; dep_last date;
 dep_week integer; dep_month integer; dep_rule jsonb; dep_binding private.attendance_v2_privilege_bindings%rowtype;
 stages constant text[]:=array['review','finalize','release','issue','retrieve'];
begin
 if p_org is null or p_id is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
 or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed'
 or not private.attendance_v2_privilege_session_at(clock_timestamp())
 or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null) then return null;end if;
 select * into strict r from private.attendance_v2_external_payroll_results x where (x.organization_id,x.result_id)=(p_org,p_id)
  and auth.uid()=any(x.actors);
 if p_write then
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=r.employer_id for no key update;
 else
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=r.employer_id for share;
 end if;
 if not found then return null;end if;
 select * into strict v from private.attendance_v2_payroll_ordinary_value_offers where offer_id=r.value_version;
 perform 1 from private.attendance_v2_office_controls o where (o.organization_id,o.state_version,o.mode)=(p_org,v.mode_version,'formal') for share;
 if not found or private.attendance_v2_privilege_lock_session() is distinct from true then return null;end if;
 perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null for share;
 if not found then return null;end if;
 if (select count(*) from private.attendance_v2_external_payroll_materials m where m.result_id=r.result_id and
  (m.evidence_id,m.purpose) in ((r.result_reference,'result'),(r.independent_basis_id,'independent')))<>2
 or exists(select 1 from private.attendance_v2_external_payroll_materials m where m.result_id=r.result_id and m.purpose='withdrawal')
 or private.attendance_v2_verification_evidence_distinct(array[r.result_reference,r.independent_basis_id]) is distinct from true
 or exists(select 1 from private.attendance_v2_payroll_ordinary_value_evidence_keys k where k.evidence_id in(r.result_reference,r.independent_basis_id))
 or exists(select 1 from private.attendance_v2_payroll_verification_materials k where k.evidence_id in(r.result_reference,r.independent_basis_id))
 then return null;end if;
 position_no:=array_position(r.actors,auth.uid());
 stage_name:=stages[position_no];
 grant_proof:=r.participants->(position_no-1)->'grant';
 c:=private.attendance_v2_verification_payroll_scope(v);
 if c.organization_id is null or private.attendance_v2_verification_parties(c,r.actors,clock_timestamp()) is distinct from r.participants
 or private.attendance_v2_ordinary_payroll_use(c,r.participants->(position_no-1)->>'operation') is distinct from grant_proof
 or (position_no<=3 and private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from r.participants->(position_no-1)->'view')
 then return null;end if;
 evidence:=private.attendance_v2_external_payroll_evidence(r);
 if evidence is null then return null;end if;
 -- Fix the actor-independent dependency window from the approved native
 -- value before reading the candidate. Reader-specific framePin/valuePin
 -- cannot serve as a cross-person proof at the next stage.
 select * into strict dep_binding from private.attendance_v2_privilege_bindings
 where version=v.binding_version and (organization_id,employer_id,office_id,staff_id)=(p_org,r.employer_id,r.office_id,r.staff_id);
 dep_rule:=private.resolve_attendance_v2_ordinary_rule_version(p_org,r.employer_id,r.office_id,r.staff_id,
 dep_binding.assignment_version,dep_binding.employment_version,r.period_start,r.period_end,v.mode_version,(evidence->>'ruleVersion')::bigint);
 if dep_rule->>'status' is distinct from 'resolved' or dep_rule->>'regime' is distinct from 'ordinary' then return null;end if;
 dep_week:=(dep_rule->>'weekStartsOn')::integer;dep_month:=(dep_rule#>>'{monthlyOvertimePeriod,startDay}')::integer;
 if dep_week is null or dep_week not between 0 and 6 or dep_month is null or dep_month not between 1 and 28 then return null;end if;
 dep_first:=case when dep_month=1 then r.period_start else (r.period_start-interval '1 month')::date+dep_month-1 end;
 dep_last:=r.period_end+dep_month-1;
 dep_from:=dep_first-((extract(dow from dep_first)::integer-dep_week+7)%7);
 dep_until:=dep_last+((dep_week-extract(dow from dep_last)::integer+7)%7);
 if dep_until-dep_from not between 1 and 80 then return null;end if;
 dep_time:=private.attendance_v2_dependency_snapshot(p_org,r.employer_id,r.office_id,r.staff_id,dep_from,dep_until,'time');
 dep_payroll:=private.attendance_v2_dependency_snapshot(p_org,r.employer_id,r.office_id,r.staff_id,r.period_start,r.period_end,'payroll');
 if dep_time->>'status' is distinct from 'observed' or dep_payroll->>'status' is distinct from 'observed'
 or dep_time->>'modeVersion' is distinct from v.mode_version::text or dep_payroll->>'modeVersion' is distinct from v.mode_version::text
 then return null;end if;
 candidate:=public.read_attendance_v2_ordinary_payroll_candidate_case(p_org,r.close_case_id);
 if candidate->>'status' is distinct from 'ready' or candidate->'frame'->'sealVersion' is distinct from evidence->'closeResultVersion'
 or candidate->'frame'->'rule'->'ruleVersion' is distinct from evidence->'ruleVersion'
 or (candidate->'frame'->>'caseId')::uuid is distinct from r.close_case_id
 or (candidate->'frame'->'periodStart',candidate->'frame'->'periodEndExclusive') is distinct from (to_jsonb(r.period_start),to_jsonb(r.period_end))
 or (candidate#>>'{frame,window,startSecond}')::bigint is distinct from extract(epoch from dep_from::timestamp at time zone 'Asia/Tokyo')::bigint
 or (candidate#>>'{frame,window,endSecond}')::bigint is distinct from extract(epoch from dep_until::timestamp at time zone 'Asia/Tokyo')::bigint
 or private.attendance_v2_payroll_evidence_matches_time_frame(evidence->'basis'->'closed',candidate->'frame',evidence->>'sourceFamily',evidence->>'visitSealPin') is distinct from true
 or private.attendance_v2_external_payroll_comparison(candidate->'frame',candidate->'money',r.worked_seconds,r.gross_yen) is distinct from true
 then return null;end if;
 snapshot:=jsonb_build_object('sourceKind','external-confirmed','value',evidence,'frame',(candidate->'frame')-'framePin',
  'comparisonMoney',candidate->'money','workedSeconds',r.worked_seconds,'grossYen',r.gross_yen,
  'resultReference',r.result_reference,'independentBasisId',r.independent_basis_id,'fingerprint',r.fingerprint);
 -- An event-only change must invalidate the prior independent review even
 -- if worked seconds, gross and the raw calculation frame remain equal.
 if (dep_time->>'receiptCount')::bigint>0 or (dep_payroll->>'receiptCount')::bigint>0 then
  snapshot:=snapshot||jsonb_build_object('dependencyPin',private.attendance_v2_month_close_hash(jsonb_build_array(dep_time->'pin',dep_payroll->'pin')));
 end if;
 ep:=private.attendance_v2_month_close_hash(snapshot);
 select array_agg(e.event_id order by array_position(stages,e.stage)) into activity from private.attendance_v2_external_payroll_events e
 where e.result_id=r.result_id and e.stage<>'retrieve';
 next_no:=coalesce(cardinality(activity),0)+1;
 progress:=case when next_no=position_no then 'pending' when next_no<position_no then 'waiting' else 'completed' end;
 select e.snapshot into reviewed from private.attendance_v2_external_payroll_events e where e.result_id=r.result_id and e.stage='review';
 if (next_no>1 and reviewed is distinct from snapshot) or (p_write and progress<>'pending')
 or exists(select 1 from private.attendance_v2_external_payroll_events e cross join lateral (select array_position(stages,e.stage) n) z
 where e.result_id=r.result_id and ((z.n<5 and z.n>=next_no) or (z.n=5 and next_no<>5)
 or (e.actor_id,e.person_id,e.grant_version,e.evidence_pin) is distinct from
 (r.actors[z.n],(r.participants->(z.n-1)->'grant'->>'personId')::uuid,(r.participants->(z.n-1)->'grant'->>'grantVersion')::bigint,ep)))
 then return null;end if;
 deadline:=least(r.expires_at,(candidate->>'expiresAt')::timestamptz);
 -- Deliberately require all five steps in the same protected window. Unlike
 -- internal cases, no external renewal/correction history contract exists yet.
 if deadline is null or clock_timestamp()>=deadline then return null;end if;
 step_id:=case position_no when 1 then r.review_id when 2 then r.final_id when 3 then r.release_id end;
 ctx:=jsonb_build_object('status','ready','sourceKind','external-confirmed','resultId',r.result_id,'caseId',r.close_case_id,'stage',stage_name,'progress',progress,
 'deadline',deadline,'canReauthenticateWithPassword',position_no<=3 and public.current_user_has_password(),'proofActionId',case when position_no<=3 then r.result_id end,'reviewId',step_id,
 'workedSeconds',case when position_no<=3 then r.worked_seconds end,'grossYen',case when position_no<=3 then r.gross_yen end,
 'pin',private.attendance_v2_month_close_hash(jsonb_build_array(r.result_id,auth.uid(),auth.jwt()->>'session_id',grant_proof,
 candidate->'valuePin',stage_name,activity,ep,step_id)));
 -- Follow #710's employer/mode/session -> dependency lock order. The
 -- write lock survives this function and the existing post-write re-read.
 if p_write then perform private.attendance_v2_dependency_lock(p_org);end if;
 if private.attendance_v2_dependency_snapshot(p_org,r.employer_id,r.office_id,r.staff_id,dep_from,dep_until,'time') is distinct from dep_time
 or private.attendance_v2_dependency_snapshot(p_org,r.employer_id,r.office_id,r.staff_id,r.period_start,r.period_end,'payroll') is distinct from dep_payroll
 then return null;end if;
 t:=clock_timestamp();
 if t>=deadline or not private.attendance_v2_privilege_session_at(t)
 or private.attendance_v2_verification_parties(c,r.actors,t) is distinct from r.participants
 or private.attendance_v2_external_payroll_evidence(r) is distinct from evidence
 then return null;end if;
 return jsonb_build_object('view',ctx,'snapshot',snapshot,'evidencePin',ep,'grant',grant_proof,
 'document',case when position_no=5 and next_no=5 then jsonb_build_object(
 'documentKind','external-confirmed-nonpayment-v1','recordId',activity[2],'sealVersion',evidence->'closeResultVersion',
 'workedSeconds',r.worked_seconds,'grossYen',r.gross_yen,'sourceKind','external-confirmed','formalPayroll',false) end);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

-- Locate only the current actor's sole separately admitted result on an
-- ordinary payroll candidate screen; guessed close case does not grant access.
create function public.read_attendance_v2_external_payroll_case(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare id uuid; n integer; t timestamptz:=clock_timestamp();
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated'
 or auth.jwt()->>'client_id' is not null or not private.attendance_v2_privilege_session_at(t)
 or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_organization_id and p.deleted_at is null)
 then return '{"status":"denied"}'::jsonb;end if;
 select count(*)::integer,(array_agg(r.result_id))[1] into n,id from private.attendance_v2_external_payroll_results r
 where (r.organization_id,r.close_case_id)=(p_organization_id,p_case_id) and auth.uid()=any(r.actors)
 and r.expires_at>t and not exists(select 1 from private.attendance_v2_external_payroll_materials m where m.result_id=r.result_id and m.purpose='withdrawal');
 if n<>1 then return '{"status":"denied"}'::jsonb;end if;
 return coalesce(private.attendance_v2_external_payroll_case(p_organization_id,id,false)->'view','{"status":"denied"}'::jsonb);
end $$;

create function public.read_attendance_v2_external_payroll_result(p_organization_id uuid,p_result_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
 select coalesce(private.attendance_v2_external_payroll_case(p_organization_id,p_result_id,false)->'view','{"status":"denied"}'::jsonb)
$$;

create function public.apply_attendance_v2_external_payroll_result(p_organization_id uuid,p_result_id uuid,p_stage text,p_expected_pin text,p_request_id uuid,p_reauth_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb; card jsonb; after_write jsonb; step_id uuid; recorded timestamptz; event_ref uuid;
begin
 if p_request_id is null or p_expected_pin is null or p_expected_pin!~'^[a-f0-9]{64}$' or p_stage is null
 or p_stage not in ('review','finalize','release','issue','retrieve') or p_reauth_token is null
 or (case when p_stage in ('review','finalize','release') then p_reauth_token!~'^[A-Za-z0-9_-]{43}$' else p_reauth_token<>'' end)
 then return '{"status":"held"}'::jsonb;end if;
 ctx:=private.attendance_v2_external_payroll_case(p_organization_id,p_result_id,true);
 card:=ctx->'view';
 if (card->>'stage',card->>'progress',card->>'pin') is distinct from (p_stage,'pending',p_expected_pin) then return '{"status":"held"}'::jsonb;end if;
 if p_stage in ('review','finalize','release') then
  step_id:=(card->>'reviewId')::uuid;
  if step_id is null or (card->>'proofActionId')::uuid is distinct from p_result_id or not public.current_user_has_password()
  then return '{"status":"held"}'::jsonb;end if;
  perform 1 from public.reauth_grants g where g.user_id=auth.uid() and g.auth_session_id=auth.jwt()->>'session_id'
   and g.purpose='attendance_v2_privilege_decision' and g.attendance_v2_organization_id=p_organization_id
   and g.attendance_v2_decision_id=p_result_id and g.attendance_v2_review_id=step_id and g.attendance_v2_mode_version is null
   and g.used_at is null and g.token_hash=encode(extensions.digest(p_reauth_token,'sha256'),'hex') for update;
  if not found or private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,p_result_id,null::bigint,step_id,p_reauth_token) is distinct from true
  then raise check_violation;end if;
 end if;
 recorded:=clock_timestamp();
 if recorded>=(card->>'deadline')::timestamptz then raise check_violation;end if;
 insert into private.attendance_v2_external_payroll_events(result_id,stage,actor_id,person_id,grant_version,request_id,evidence_pin,snapshot,recorded_at)
 values(p_result_id,p_stage,auth.uid(),(ctx->'grant'->>'personId')::uuid,(ctx->'grant'->>'grantVersion')::bigint,p_request_id,
 ctx->>'evidencePin',case when p_stage='review' then ctx->'snapshot' end,recorded) returning event_id into event_ref;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(p_organization_id,auth.uid(),'attendance_v2.external-payroll.'||p_stage,'attendance_v2_external_payroll',p_result_id::text,
 auth.jwt()->>'session_id',p_request_id::text,'success',jsonb_build_object('verificationOnly',true,'eventId',event_ref,'sourceKind','external-confirmed'));
 after_write:=private.attendance_v2_external_payroll_case(p_organization_id,p_result_id,false);
 if after_write->'snapshot' is distinct from ctx->'snapshot' or after_write->'grant' is distinct from ctx->'grant'
 or after_write->'view'->>'progress' is distinct from (case when p_stage='retrieve' then 'pending' else 'completed' end)
 or clock_timestamp()>=(card->>'deadline')::timestamptz then raise check_violation;end if;
 if p_stage='retrieve' then
  if ctx->'document' is null or ctx->'document'='null'::jsonb or after_write->'document' is distinct from ctx->'document'
  or after_write->'view'->>'pin' is distinct from card->>'pin' then raise check_violation;end if;
  return jsonb_build_object('status','retrieved','document',ctx->'document');
 end if;
 return jsonb_build_object('status',case p_stage when 'review' then 'reviewed' when 'finalize' then 'finalized' when 'release' then 'released' else 'issued' end);
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end $$;
revoke all on function private.attendance_v2_external_payroll_case(uuid,uuid,boolean) from public,anon,authenticated,service_role,mcp_import;
revoke all on function public.read_attendance_v2_external_payroll_case(uuid,uuid),public.read_attendance_v2_external_payroll_result(uuid,uuid),
 public.apply_attendance_v2_external_payroll_result(uuid,uuid,text,text,uuid,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_external_payroll_case(uuid,uuid),public.read_attendance_v2_external_payroll_result(uuid,uuid),
 public.apply_attendance_v2_external_payroll_result(uuid,uuid,text,text,uuid,text) to authenticated;
