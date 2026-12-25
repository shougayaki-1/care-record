-- #292/#455: distinct immutable visit correction lineage. No historical
-- row rewrite or replacement of the manual event FK. Existing reopen and
-- reseal authority/CAS/re-authentication remain in force.
alter table private.attendance_v2_month_reopen_events
 add column visit_approval_version bigint references private.attendance_v2_visit_duty_reviews(revision),
 add column visit_source_pin text,
 alter column approval_version drop not null,
 add constraint attendance_v2_month_reopen_source_exact check (
  (approval_version is not null and visit_approval_version is null and visit_source_pin is null)
  or (approval_version is null and visit_approval_version is not null and visit_source_pin is not null and visit_source_pin~'^[a-f0-9]{64}$'));

create function private.attendance_v2_reseal_matches_event(p_change jsonb,e private.attendance_v2_month_reopen_events)
returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(p_change->'current'->>'day'=e.corrected_work_date::text
  and ((e.approval_version is not null and not (p_change->'current' ? 'sourceKind')
     and not (p_change->'previous' ? 'sourceKind')
     and p_change->'current'->>'approvedRevision'=e.approval_version::text)
   or (e.visit_approval_version is not null and p_change->'current'->>'sourceKind'='visit-duty'
     and p_change->'previous'->>'sourceKind'='visit-duty'
     and p_change->'current'->>'approvedRevision'=e.visit_approval_version::text
     and p_change->'current'->>'sourcePin'=e.visit_source_pin)),false)
$$;
revoke all on function private.attendance_v2_reseal_matches_event(jsonb,private.attendance_v2_month_reopen_events)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_single_reseal_day(p_old jsonb,p_current jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare n integer; differences integer; result jsonb;
begin
  if pg_catalog.jsonb_typeof(p_old) is distinct from 'array'
    or pg_catalog.jsonb_typeof(p_current) is distinct from 'array' then return null; end if;
  n:=pg_catalog.jsonb_array_length(p_old);
  if n not between 28 and 31 or n<>pg_catalog.jsonb_array_length(p_current) then return null; end if;
  if exists(select 1
    from pg_catalog.jsonb_array_elements(p_old) with ordinality o(item,i)
    join pg_catalog.jsonb_array_elements(p_current) with ordinality c(item,i) using(i)
    where o.item->>'day' is null or o.item->>'day' is distinct from c.item->>'day') then return null; end if;
  select count(*) into differences
    from pg_catalog.jsonb_array_elements(p_old) with ordinality o(item,i)
    join pg_catalog.jsonb_array_elements(p_current) with ordinality c(item,i) using(i)
    where o.item is distinct from c.item;
  if differences<>1 then return null; end if;
  select pg_catalog.jsonb_build_object('previous',o.item,'current',c.item) into result
    from pg_catalog.jsonb_array_elements(p_old) with ordinality o(item,i)
    join pg_catalog.jsonb_array_elements(p_current) with ordinality c(item,i) using(i)
    where o.item is distinct from c.item and o.item->'approvedRevision' is distinct from c.item->'approvedRevision'
      and ((not(o.item ? 'sourceKind') and not(c.item ? 'sourceKind') and o.item->>'state'='work' and c.item->>'state'='work')
        or (o.item->>'sourceKind'='visit-duty' and c.item->>'sourceKind'='visit-duty'
         and o.item->>'state' in ('work','confirmed-nonwork') and c.item->>'state' in ('work','confirmed-nonwork')
         and o.item->'sourcePin' is distinct from c.item->'sourcePin'
         and o.item->'assignmentVersion'=c.item->'assignmentVersion' and o.item->'employmentVersion'=c.item->'employmentVersion'
         and o.item->'settingRevision'=c.item->'settingRevision' and o.item->'settingHeadVersion'=c.item->'settingHeadVersion'));
  return result;
end $$;

create or replace function private.attendance_v2_month_reopen_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype;
  old private.attendance_v2_month_close_artifacts%rowtype; h private.attendance_v2_close_heads%rowtype;
  ev private.attendance_v2_month_reopen_events%rowtype;
  scope_pin jsonb; approval private.attendance_v2_manual_revision_events%rowtype; decision_id uuid;
  ready jsonb; manifest jsonb; changed_day jsonb; current_day date; worker_label text; current_rev bigint;
begin
  if not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  select * into c from private.attendance_v2_month_close_cases x where (x.organization_id,x.case_id)=(p_org,p_case);
  if not found then return null; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return null; end if;
  scope_pin:=private.attendance_v2_month_revision_scope(c,'attendance-reopen');
  if scope_pin is null then return null; end if;
  select x.* into old from private.attendance_v2_month_close_artifacts x where x.case_id=c.case_id;
  if not found then return null; end if;
  select x.* into h from private.attendance_v2_close_heads x where
    (x.organization_id,x.staff_id,x.close_kind,x.period_start,x.period_end_exclusive)
    =(p_org,c.worker_id,'attendance',c.period_start,old.period_end_exclusive);
  if not found or h.last_sealed_result_version<>old.result_version then return '{"status":"historical"}'::jsonb; end if;
  if h.state='reopened' then
    select * into ev from private.attendance_v2_month_reopen_events x where x.reopened_head_version=h.head_version and x.prior_result_version=old.result_version;
    if not found or private.attendance_v2_month_revision_scope(c,'attendance-reopen') is distinct from scope_pin then return null; end if;
    return pg_catalog.jsonb_build_object('status','reopened','periodStart',c.period_start,'referenceId',ev.reference_id);
  end if;
  if h.state<>'finalized' or (h.active_result_version,h.head_version) is distinct from (old.result_version,old.head_version)
    then return null; end if;
  manifest:=private.attendance_v2_month_close_manifest(c);
  changed_day:=private.attendance_v2_single_reseal_day(old.days,manifest->'days');
  if (manifest->>'missingDays') is distinct from '0' or changed_day is null then return '{"status":"held"}'::jsonb; end if;
  current_day:=(changed_day->'current'->>'day')::date;
  current_rev:=(changed_day->'current'->>'approvedRevision')::bigint;
  if changed_day->'current'->>'sourceKind'='visit-duty' then
    -- One directly corrected and independently approved immutable visit
    -- declaration. Do not reuse a manual-numbered approval or infer a
    -- correction that crossed bindings or source-setting versions.
    begin
    select r.review_id into strict decision_id from private.attendance_v2_visit_duty_declarations d
      join private.attendance_v2_visit_duty_reviews r on r.declaration_id=d.declaration_id
      join private.attendance_v2_visit_duty_declarations prior on prior.declaration_id=d.previous_id
      join private.attendance_v2_visit_duty_reviews pr on pr.declaration_id=prior.declaration_id
    where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version)
      =(p_org,c.employer_id,c.office_id,c.worker_id,current_day,c.mode_version)
      and d.revision=(changed_day->'current'->>'sourceRevision')::bigint and r.revision=current_rev and r.outcome='confirmed'
      and prior.revision=(changed_day->'previous'->>'sourceRevision')::bigint
      and pr.revision=(changed_day->'previous'->>'approvedRevision')::bigint and pr.outcome='confirmed'
      and d.revision_reason='correction' and d.actor_id<>r.actor_id
      and d.subject_person_id<>r.reviewer_person_id and d.source_observed and d.complete
      and r.source_pin=d.source_pin and r.evidence_pins=d.evidence_pins
      and (prior.organization_id,prior.employer_id,prior.office_id,prior.worker_id,prior.work_date,prior.binding_version,prior.mode_version)
        =(d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.binding_version,d.mode_version)
      and (prior.assignment_version,prior.employment_version)=(d.assignment_version,d.employment_version);
    exception when no_data_found or too_many_rows then return '{"status":"held"}'::jsonb;
    end;
  else
  select v.* into approval from private.attendance_v2_manual_revision_events v
    join private.attendance_v2_manual_initial_submissions s on s.revision=v.initial_revision
    where v.version=current_rev and v.action='approve' and
    (s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.binding_version,s.mode_version)
    =(p_org,c.employer_id,c.office_id,c.worker_id,current_day,c.binding_version,c.mode_version);
  if not found then return '{"status":"held"}'::jsonb; end if;
    decision_id:=approval.action_reference;
  end if;
  ready:=pg_catalog.jsonb_build_object('workDate',current_day,'approvalVersion',current_rev,
    'decisionId',decision_id,'oldSeconds',changed_day->'previous'->'confirmedWorkedSeconds',
    'newSeconds',changed_day->'current'->'confirmedWorkedSeconds');
  select pg_catalog.btrim(s.name) into worker_label from private.attendance_v2_privilege_bindings b
    join private.attendance_v2_identity_revisions ar on ar.version=b.assignment_version
    join public.staffs s on (s.organization_id,s.id)=(p_org,ar.legacy_staff_id)
    where b.version=c.binding_version and s.deleted_at is null and s.archived_at is null for share of s;
  if worker_label is null or char_length(worker_label) not between 1 and 100 or worker_label ~ '[[:cntrl:]]' then return null; end if;
  if private.attendance_v2_month_revision_scope(c,'attendance-reopen') is distinct from scope_pin then return null; end if;
  return ready||pg_catalog.jsonb_build_object('status','ready','periodStart',c.period_start,'officeLabel',c.office_label,
    'workerLabel',worker_label,'reviewId',c.case_id,'headVersion',h.head_version,'resultVersion',old.result_version,
    'canReauthenticateWithPassword',public.current_user_has_password(),
    'pin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(c.case_id,c.mode_version,h.head_version,scope_pin,ready,manifest)));
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

create or replace function public.confirm_attendance_v2_month_reopen(
  p_organization_id uuid,p_case_id uuid,p_decision_id uuid,p_expected_pin text,p_proof text,p_reason text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare stale constant jsonb:='{"status":"held"}'::jsonb; reopen_receipt jsonb; c private.attendance_v2_month_close_cases%rowtype;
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
  changed_day:=private.attendance_v2_single_reseal_day(old_days,prior_manifest->'days');
  if changed_day is null or prior_manifest->>'missingDays' is distinct from '0'
   or changed_day->'current'->>'approvedRevision' is distinct from reopen_receipt->>'approvalVersion'
   or changed_day->'current'->>'day' is distinct from reopen_receipt->>'workDate'
   or private.attendance_v2_month_reopen_state(p_organization_id,p_case_id,true) is distinct from reopen_receipt then raise check_violation;end if;
  if changed_day->'current'->>'sourceKind'='visit-duty' then
   visit_revision:=(reopen_receipt->>'approvalVersion')::bigint;visit_pin:=changed_day->'current'->>'sourcePin';
  else manual_revision:=(reopen_receipt->>'approvalVersion')::bigint;end if;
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
    (reopen_receipt->>'headVersion')::bigint,new_head,manual_revision,visit_revision,visit_pin,(reopen_receipt->>'workDate')::date,c.mode_version,c.binding_version,
    auth.uid(),(scope_pin->>'readVersion')::bigint,(scope_pin->>'actionVersion')::bigint,p_reason,pg_catalog.clock_timestamp())
  returning reference_id into ref;
  after_scope:=private.attendance_v2_month_revision_scope(c,'attendance-reopen');
  if after_scope is distinct from scope_pin or private.attendance_v2_month_close_manifest(c) is distinct from prior_manifest then raise check_violation; end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(p_organization_id,auth.uid(),'attendance_v2.month_close.reopened','attendance_v2_month_close_case',c.case_id::text,
    auth.jwt()->>'session_id',p_decision_id::text,'success',pg_catalog.jsonb_build_object('referenceId',ref,
      'priorResultVersion',reopen_receipt->'resultVersion','headVersion',new_head,'approvalVersion',reopen_receipt->'approvalVersion')
      ||case when visit_revision is not null then '{"approvalSource":"visit-duty"}'::jsonb else '{}'::jsonb end);
  return pg_catalog.jsonb_build_object('status','reopened','referenceId',ref);
exception when data_exception or integrity_constraint_violation or no_data_found or serialization_failure or deadlock_detected then return stale;
end $$;

create or replace function public.prepare_attendance_v2_month_reseal(p_organization_id uuid,p_prior_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype;
  e private.attendance_v2_month_reopen_events%rowtype; scope_pin jsonb; new_case uuid; t timestamptz;
  old_days jsonb; manifest jsonb; changed_day jsonb;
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
  changed_day:=private.attendance_v2_single_reseal_day(old_days,manifest->'days');
  if manifest->>'missingDays' is distinct from '0' or changed_day is null
    or not private.attendance_v2_reseal_matches_event(changed_day,e) then return held; end if;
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
  if private.attendance_v2_month_revision_scope(c,'attendance-finalize') is distinct from scope_pin then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status','prepared','caseId',new_case);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return held;
end $$;

create or replace function private.attendance_v2_record_reseal_link()
returns trigger language plpgsql security invoker set search_path='' as $$
declare e private.attendance_v2_month_reopen_events%rowtype; old_days jsonb; changed_day jsonb;
begin
  select x.* into e from private.attendance_v2_month_reopen_events x
    where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.period_end_exclusive,x.mode_version)
      =(new.organization_id,new.employer_id,new.office_id,new.worker_id,new.period_start,new.period_end_exclusive,new.mode_version)
      and x.reopened_head_version<new.result_version
    order by x.reopened_head_version desc limit 1;
  if not found then return new; end if;
  if exists(select 1 from private.attendance_v2_month_reseal_links s where s.reopen_reference=e.reference_id) then raise check_violation; end if;
  select a.days into old_days from private.attendance_v2_month_close_artifacts a where a.result_version=e.prior_result_version;
  changed_day:=private.attendance_v2_single_reseal_day(old_days,new.days);
  if changed_day is null or not private.attendance_v2_reseal_matches_event(changed_day,e) then raise check_violation; end if;
  insert into private.attendance_v2_month_reseal_links(result_version,reopen_reference,organization_id,employer_id,office_id,worker_id,period_start)
  values(new.result_version,e.reference_id,new.organization_id,new.employer_id,new.office_id,new.worker_id,new.period_start);
  return new;
end $$;

create or replace function private.read_attendance_v2_resealed_month_lineage(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_period_start date,p_prior_result_version bigint,p_current_result_version bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare e private.attendance_v2_month_reopen_events%rowtype; a private.attendance_v2_month_close_artifacts%rowtype;
  old_seal private.attendance_v2_sealed_results%rowtype; current_artifact jsonb; prior_artifact jsonb; changed_day jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or
    coalesce(p_current_result_version<=p_prior_result_version,true) then return null; end if;
  perform 1 from private.attendance_v2_identity_employers i where i.employer_id=p_employer for share;
  if not found then return null; end if;
  select x.* into e from private.attendance_v2_month_reopen_events x join private.attendance_v2_month_reseal_links l
    on l.reopen_reference=x.reference_id
    where (l.result_version,l.organization_id,l.employer_id,l.office_id,l.worker_id,l.period_start,x.prior_result_version)
    =(p_current_result_version,p_org,p_employer,p_office,p_worker,p_period_start,p_prior_result_version);
  if not found or e.visit_approval_version is not null then return null; end if;
  current_artifact:=private.read_attendance_v2_confirmed_month_artifact(p_org,p_employer,p_office,p_worker,p_period_start,p_current_result_version);
  if current_artifact is null or private.attendance_v2_legacy_ordinary_month_sources(current_artifact->'days') is distinct from true then return null; end if;
  select x.* into a from private.attendance_v2_month_close_artifacts x where
    (x.result_version,x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.head_version)
    =(p_prior_result_version,p_org,p_employer,p_office,p_worker,p_period_start,e.prior_head_version);
  if not found or private.attendance_v2_legacy_ordinary_month_sources(a.days) is distinct from true then return null; end if;
  select r.* into old_seal from private.attendance_v2_sealed_results r where
    (r.organization_id,r.staff_id,r.close_kind,r.period_start,r.period_end_exclusive,r.result_version)
    =(p_org,p_worker,'attendance',p_period_start,a.period_end_exclusive,p_prior_result_version);
  if not found or old_seal.mode_version is distinct from a.mode_version then return null; end if;
  changed_day:=private.attendance_v2_single_reseal_day(a.days,current_artifact->'days');
  if changed_day is null or changed_day->'current'->>'day' is distinct from e.corrected_work_date::text
    or changed_day->'current'->>'approvedRevision' is distinct from e.approval_version::text then return null; end if;
  prior_artifact:=pg_catalog.jsonb_build_object('organizationId',a.organization_id,'employerId',a.employer_id,'officeId',a.office_id,
    'staffId',a.worker_id,'periodStart',a.period_start,'periodEndExclusive',a.period_end_exclusive,'modeVersion',old_seal.mode_version,
    'headVersion',a.head_version,'resultVersion',old_seal.result_version,'inputRevision',old_seal.input_revision,'ruleRevision',old_seal.rule_revision,
    'resultRevision',old_seal.result_revision,'sourceRevision',old_seal.source_revision,'confirmedWorkedSeconds',old_seal.confirmed_worked_seconds,'days',a.days);
  return pg_catalog.jsonb_build_object('prior',prior_artifact,'current',current_artifact,'reopenReference',e.reference_id,
    'approvalVersion',e.approval_version,'correctedWorkDate',e.corrected_work_date);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end $$;

create or replace function private.attendance_v2_month_revision_discovery_page(p_org uuid,p_after_case_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  k record; c private.attendance_v2_month_close_cases%rowtype;
  scope_pin jsonb; role_name text; active_state text; today date;
  cursor_employer uuid; cursor_period date; last_admitted uuid; next_case uuid;
  admitted integer:=0; examined integer:=0; authorized boolean:=false; actionable boolean;
  months jsonb:='[]'::jsonb; month_label text;
  old_days jsonb; manifest jsonb; changed_day jsonb;
  reopening private.attendance_v2_month_reopen_events%rowtype;
begin
  if p_org is null or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    then return null; end if;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  -- Case cursor is a navigation reference, not authority. A cursor that
  -- loses its current head, role or exact workspace may not be continued.
  if p_after_case_id is not null then
    select x.* into c from private.attendance_v2_month_close_cases x
      where (x.organization_id,x.case_id)=(p_org,p_after_case_id);
    if not found then return null; end if;
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
    if not found then return null; end if;
    select h.state into active_state from private.attendance_v2_month_close_artifacts a
      join private.attendance_v2_close_heads h on
        (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
        =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
      where (a.case_id,a.organization_id,a.employer_id,a.period_start)=(c.case_id,p_org,c.employer_id,c.period_start)
        and h.state in ('finalized','reopened') and a.period_end_exclusive<=today;
    if not found then return null; end if;
    role_name:=case active_state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end;
    if private.attendance_v2_month_revision_scope(c,role_name) is null then return null; end if;
    cursor_employer:=c.employer_id; cursor_period:=c.period_start; authorized:=true;
  end if;

  -- Stable keyset: employer ASC (lock order), period DESC, case ASC.
  -- Prefilter BOTH current grant kinds before the canonical scope check.
  -- At most 20 expensive manifests are evaluated per page. The 21st
  -- independently authorized case proves a continuation exists; never
  -- send its ID or an unauthorized raw candidate as a continuation.
  -- Bound even raw candidates to 200; if too broad to establish a page,
  -- fail closed and let the operator use the existing month-specific list.
  for k in select a.case_id,a.employer_id,a.period_start,h.state,a.result_version
    from private.attendance_v2_month_close_artifacts a
    join private.attendance_v2_close_heads h on
      (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
      =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
    join private.attendance_v2_month_close_cases registered on
      (registered.case_id,registered.organization_id,registered.employer_id,registered.period_start)
      =(a.case_id,a.organization_id,a.employer_id,a.period_start)
    where a.organization_id=p_org and h.state in ('finalized','reopened')
      and a.period_start between date '1000-01-01' and date '9999-11-01' and a.period_end_exclusive<=today
      and (p_after_case_id is null or a.employer_id>cursor_employer or
        (a.employer_id=cursor_employer and (a.period_start<cursor_period or
          (a.period_start=cursor_period and a.case_id>p_after_case_id))))
      and exists(select 1 from private.attendance_v2_privilege_events g where
        (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation)
          =(a.organization_id,a.employer_id,registered.binding_version,auth.uid(),'grant','other')
        and g.active and g.operation=case h.state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end
        and a.period_start>=g.scope_from and a.period_end_exclusive<=g.scope_until
        and today>=g.valid_from and today<g.valid_until
        and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version))
      and exists(select 1 from private.attendance_v2_privilege_events g where
        (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation,g.operation)
          =(a.organization_id,a.employer_id,registered.binding_version,auth.uid(),'grant','other','attendance-view-detail')
        and g.active and a.period_start>=g.scope_from and a.period_end_exclusive<=g.scope_until
        and today>=g.valid_from and today<g.valid_until
        and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version))
    order by a.employer_id,a.period_start desc,a.case_id limit 201 loop
    examined:=examined+1;
    if examined>200 then return null; end if;
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=k.employer_id for share;
    if not found then continue; end if;
    select registered.* into c from private.attendance_v2_month_close_cases registered
      join private.attendance_v2_month_close_artifacts a on a.case_id=registered.case_id
      join private.attendance_v2_close_heads h on
        (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
        =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
      where (a.case_id,a.organization_id,a.employer_id,a.period_start,a.result_version,h.state)
        =(k.case_id,p_org,k.employer_id,k.period_start,k.result_version,k.state);
    if not found then continue; end if;
    role_name:=case k.state when 'finalized' then 'attendance-reopen' else 'attendance-finalize' end;
    scope_pin:=private.attendance_v2_month_revision_scope(c,role_name);
    if scope_pin is null then continue; end if;
    authorized:=true; admitted:=admitted+1;
    if admitted>20 then next_case:=last_admitted; exit; end if;
    last_admitted:=c.case_id;

    if k.state='finalized' then
      -- Same canonical read as the existing confirmation page. Do not
      -- expose its labels, IDs, minutes or approval details here.
      actionable:=private.attendance_v2_month_reopen_state(p_org,c.case_id,false)->>'status'='ready';
    else
      -- Read-only counterpart of #251/#262 prepare_reseal: the currently
      -- reopened single-day lineage must still match the complete manifest.
      select e.* into reopening from private.attendance_v2_month_reopen_events e
        join private.attendance_v2_close_heads h on h.head_version=e.reopened_head_version and h.state='reopened'
        where (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.period_start,e.mode_version,e.prior_result_version)
          =(p_org,c.employer_id,c.office_id,c.worker_id,c.period_start,c.mode_version,k.result_version);
      actionable:=false;
      if found then
        select a.days into old_days from private.attendance_v2_month_close_artifacts a
          where (a.case_id,a.result_version)=(c.case_id,k.result_version);
        manifest:=private.attendance_v2_month_close_manifest(c);
        changed_day:=private.attendance_v2_single_reseal_day(old_days,manifest->'days');
        actionable:=manifest->>'missingDays'='0' and changed_day is not null
          and private.attendance_v2_reseal_matches_event(changed_day,reopening);
      end if;
    end if;
    if private.attendance_v2_month_revision_scope(c,role_name) is distinct from scope_pin then return null; end if;
    if actionable then
      month_label:=pg_catalog.to_char(c.period_start,'YYYY-MM');
      if not (months ? month_label) then months:=months||pg_catalog.jsonb_build_array(month_label); end if;
    end if;
  end loop;
  if not authorized or not private.attendance_v2_manual_revision_browser(p_org)
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','months',months,'nextCaseId',next_case);
exception when data_exception or no_data_found or serialization_failure or deadlock_detected then return null;
end $$;
