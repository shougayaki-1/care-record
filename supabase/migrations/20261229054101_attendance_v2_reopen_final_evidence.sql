-- #292: retain #700 contract, move its final freshness check after the
-- immutable reopen audit, and recheck the manifest after reseal-case intake.
-- No new RPC, ACL, table, source mutation or V1 operation.
create or replace function public.confirm_attendance_v2_month_reopen(
  p_organization_id uuid,p_case_id uuid,p_decision_id uuid,p_expected_pin text,p_proof text,p_reason text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare stale constant jsonb:='{"status":"held"}'::jsonb; reopen_receipt jsonb; c private.attendance_v2_month_close_cases%rowtype;
  changes jsonb; summary jsonb; first_day jsonb;
  scope_pin jsonb; after_scope jsonb; new_head bigint; ref uuid; finish date; prior_manifest jsonb; old_days jsonb; changed_day jsonb; visit_revision bigint; manual_revision bigint; visit_pin text;
begin
  if p_reason is null or p_reason<>pg_catalog.btrim(p_reason) or char_length(p_reason) not between 1 and 500
    or octet_length(p_reason)>2000 or p_reason ~ '[[:cntrl:]]' then return stale; end if;
  reopen_receipt:=private.attendance_v2_month_reopen_state(p_organization_id,p_case_id,true);
  if reopen_receipt->>'status' is distinct from 'ready' or reopen_receipt->>'decisionId' is distinct from p_decision_id::text
    or reopen_receipt->>'pin' is distinct from p_expected_pin or reopen_receipt->'canReauthenticateWithPassword' is distinct from 'true'::jsonb
    then return stale; end if;
  select * into strict c from private.attendance_v2_month_close_cases x where (x.organization_id,x.case_id)=(p_organization_id,p_case_id);
  scope_pin:=private.attendance_v2_month_revision_scope(c,'attendance-reopen');
  if scope_pin is null or not private.consume_attendance_v2_bound_reauth(
    'attendance_v2_privilege_decision',p_organization_id,p_decision_id,null,p_case_id,p_proof) then return stale; end if;
  if private.attendance_v2_month_reopen_state(p_organization_id,p_case_id,true) is distinct from reopen_receipt then raise check_violation; end if;
  prior_manifest:=private.attendance_v2_month_close_manifest(c);
  select x.days into strict old_days from private.attendance_v2_month_close_artifacts x where x.result_version=(reopen_receipt->>'resultVersion')::bigint;
  changes:=private.attendance_v2_reseal_changes(old_days,prior_manifest->'days');
  if changes is null or prior_manifest->>'missingDays' is distinct from '0' then raise check_violation; end if;
  summary:=private.attendance_v2_reseal_summary(changes);
  first_day:=summary->0;
  if (case when pg_catalog.jsonb_array_length(changes)>1
        then reopen_receipt->'changes' is distinct from summary
        else (reopen_receipt @> first_day) is not true or reopen_receipt ? 'changes' end)
    or private.attendance_v2_month_reopen_state(p_organization_id,p_case_id,true) is distinct from reopen_receipt
  then raise check_violation; end if;
  changed_day:=changes->0;
  if changed_day->'current'->>'sourceKind'='visit-duty' then
   visit_revision:=(first_day->>'approvalVersion')::bigint;visit_pin:=changed_day->'current'->>'sourcePin';
  else manual_revision:=(first_day->>'approvalVersion')::bigint;end if;
  finish:=(c.period_start+interval '1 month')::date;
  update private.attendance_v2_close_heads h set state='reopened',active_result_version=null where
    (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.state,h.head_version,h.active_result_version)
    =(p_organization_id,c.worker_id,'attendance',c.period_start,finish,'finalized',(reopen_receipt->>'headVersion')::bigint,(reopen_receipt->>'resultVersion')::bigint)
  returning h.head_version into new_head;
  if new_head is null then raise check_violation; end if;
  insert into private.attendance_v2_month_reopen_events(organization_id,employer_id,office_id,worker_id,period_start,period_end_exclusive,
    prior_result_version,prior_head_version,reopened_head_version,approval_version,visit_approval_version,visit_source_pin,corrected_work_date,mode_version,binding_version,
    actor_id,read_grant_version,reopen_grant_version,reason,reopened_at)
  values(p_organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,finish,(reopen_receipt->>'resultVersion')::bigint,
    (reopen_receipt->>'headVersion')::bigint,new_head,manual_revision,visit_revision,visit_pin,(first_day->>'workDate')::date,c.mode_version,c.binding_version,
    auth.uid(),(scope_pin->>'readVersion')::bigint,(scope_pin->>'actionVersion')::bigint,p_reason,pg_catalog.clock_timestamp())
  returning reference_id into ref;
  insert into private.attendance_v2_month_reopen_additional_days
    (reopen_reference,organization_id,work_date,approval_version,visit_approval_version,change_pin)
    select ref,c.organization_id,(s.item->>'day')::date,
      case when not (s.item ? 'sourceKind') then (s.item->>'approvedRevision')::bigint end,
      case when s.item->>'sourceKind'='visit-duty' then (s.item->>'approvedRevision')::bigint end,
      private.attendance_v2_month_close_hash(d.pair)
    from pg_catalog.jsonb_array_elements(changes) with ordinality d(pair,i)
    cross join lateral (select d.pair->'current' as item) s
    where d.i>1;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(p_organization_id,auth.uid(),'attendance_v2.month_close.reopened','attendance_v2_month_close_case',c.case_id::text,
    auth.jwt()->>'session_id',p_decision_id::text,'success',pg_catalog.jsonb_build_object('referenceId',ref,
      'priorResultVersion',reopen_receipt->'resultVersion','headVersion',new_head,'approvalVersion',first_day->'approvalVersion')
      ||case when reopen_receipt ? 'changes' then pg_catalog.jsonb_build_object(
        'changedDayCount',pg_catalog.jsonb_array_length(changes),
        'approvalVersions',(select pg_catalog.jsonb_agg(t.item->'approvalVersion' order by t.i)
           from pg_catalog.jsonb_array_elements(summary) with ordinality t(item,i)))
        else '{}'::jsonb end
      ||case when visit_revision is not null then '{"approvalSource":"visit-duty"}'::jsonb else '{}'::jsonb end);
  -- Latest source and authority are observed after the last audit write.
  -- A late invalidation rolls back the reopen head, immutable events and audit.
  if private.attendance_v2_month_close_manifest(c) is distinct from prior_manifest then raise check_violation; end if;
  after_scope:=private.attendance_v2_month_revision_scope(c,'attendance-reopen');
  if after_scope is distinct from scope_pin then raise check_violation; end if;
  if not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status','reopened','referenceId',ref);
exception when data_exception or integrity_constraint_violation or no_data_found or serialization_failure or deadlock_detected then return stale;
end $$;

create or replace function public.prepare_attendance_v2_month_reseal(p_organization_id uuid,p_prior_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype;
  e private.attendance_v2_month_reopen_events%rowtype; scope_pin jsonb; new_case uuid; t timestamptz;
  old_days jsonb; manifest jsonb; changes jsonb;
  held constant jsonb:='{"status":"held"}'::jsonb;
begin
  if not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return held; end if;
  select * into c from private.attendance_v2_month_close_cases x where (x.organization_id,x.case_id)=(p_organization_id,p_prior_case_id);
  if not found then return held; end if;
  perform 1 from private.attendance_v2_identity_employers i where i.employer_id=c.employer_id for no key update;
  if not found then return held; end if;
  scope_pin:=private.attendance_v2_month_revision_scope(c,'attendance-finalize');
  if scope_pin is null then return held; end if;
  select x.* into e from private.attendance_v2_month_reopen_events x
    join private.attendance_v2_month_close_artifacts a on a.result_version=x.prior_result_version
    where a.case_id=c.case_id;
  if not found then return held; end if;
  perform 1 from private.attendance_v2_close_heads x where
    (x.organization_id,x.staff_id,x.close_kind,x.period_start,x.period_end_exclusive,x.state,x.head_version)
    =(p_organization_id,c.worker_id,'attendance',c.period_start,e.period_end_exclusive,'reopened',e.reopened_head_version);
  if not found then return held; end if;
  select x.days into old_days from private.attendance_v2_month_close_artifacts x where x.result_version=e.prior_result_version;
  manifest:=private.attendance_v2_month_close_manifest(c);
  changes:=private.attendance_v2_reseal_changes(old_days,manifest->'days');
  if manifest->>'missingDays' is distinct from '0' or changes is null
    or not private.attendance_v2_reseal_changes_match(changes,e) then return held; end if;
  t:=pg_catalog.clock_timestamp();
  select x.case_id into new_case from private.attendance_v2_month_close_cases x
    where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.binding_version,x.mode_version,x.operator_id,x.read_grant,x.finalize_grant)
      =(p_organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,c.binding_version,c.mode_version,auth.uid(),
        (scope_pin->>'readVersion')::bigint,(scope_pin->>'actionVersion')::bigint)
      and x.expires_at>t and x.recorded_at>=e.reopened_at order by x.recorded_at desc limit 1;
  if new_case is null then
    new_case:=private.record_attendance_v2_month_close_case(p_organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,
      (scope_pin->>'readVersion')::bigint,(scope_pin->>'actionVersion')::bigint,c.office_label,t+interval '25 minutes');
    if new_case is null then return held; end if;
    -- The protected #221 intake event remains as historical custody. Record
    -- the actual browser principal/session separately for each new reseal.
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
      values(p_organization_id,auth.uid(),'attendance_v2.month_close.reseal_prepared','attendance_v2_month_close_case',
        new_case::text,auth.jwt()->>'session_id',new_case::text,'success',
        pg_catalog.jsonb_build_object('priorCaseId',c.case_id,'reopenReference',e.reference_id));
  end if;
  -- Do not return a previously prepared case when its dependency evidence
  -- changed during intake or its audit. Recheck the exact observed manifest.
  if private.attendance_v2_month_close_manifest(c) is distinct from manifest then raise check_violation; end if;
  if private.attendance_v2_month_revision_scope(c,'attendance-finalize') is distinct from scope_pin
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status','prepared','caseId',new_case);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return held;
end $$;

