-- #292. Approve one attendance reopening for the complete ordered set
-- of independently reviewed days. #251/#411 store the first day and its
-- original FK. Append any other days under the same reference. No UPDATE
-- to existing approvals, seals, reopening events or issued evidence.
create table private.attendance_v2_month_reopen_additional_days (
  reopen_reference uuid not null references private.attendance_v2_month_reopen_events(reference_id),
  organization_id uuid not null,
  work_date date not null check (pg_catalog.isfinite(work_date)),
  approval_version bigint references private.attendance_v2_manual_revision_events(version),
  visit_approval_version bigint references private.attendance_v2_visit_duty_reviews(revision),
  change_pin text not null check (change_pin ~ '^[a-f0-9]{64}$'),
  primary key (reopen_reference,work_date),
  check ((approval_version is null)<>(visit_approval_version is null))
);
alter table private.attendance_v2_month_reopen_additional_days enable row level security;
alter table private.attendance_v2_month_reopen_additional_days force row level security;
revoke all on private.attendance_v2_month_reopen_additional_days from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_reopen_additional_days_immutable before update or delete or truncate
  on private.attendance_v2_month_reopen_additional_days for each statement
  execute function private.attendance_v2_privilege_immutable();

-- #230/#260/#264 are explicitly single-day. Their legacy verification
-- and the newer verification contract cannot share a reservation.
-- Keep the existing admission limit for that specific earlier seal.
create function private.attendance_v2_reseal_legacy_reserved(p_result bigint)
returns boolean language sql stable strict security invoker set search_path='' as $$
  select exists(select 1 from private.attendance_v2_ordinary_payroll_cases c
    where c.close_result_version=p_result)
    or exists(select 1 from private.attendance_v2_ordinary_payroll_offers o
      where o.close_result_version=p_result and o.expires_at>pg_catalog.statement_timestamp()
        and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_withdrawals w
          where w.offer_id=o.offer_id))
$$;
revoke all on function private.attendance_v2_reseal_legacy_reserved(bigint)
  from public,anon,authenticated,service_role,mcp_import;

-- Reuse #411's exact validation for each differing day. Never filter
-- invalid changes out of a batch. A calendar month has at most 31 slots.
-- The old single-day helper and legacy #230 lineage stay single-day only.
create function private.attendance_v2_reseal_changes(p_old jsonb,p_current jsonb)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare
  n integer; first_day date;
  pair jsonb; changes jsonb:='[]'::jsonb;
begin
  if pg_catalog.jsonb_typeof(p_old)<>'array' or pg_catalog.jsonb_typeof(p_current)<>'array' then return null; end if;
  n:=pg_catalog.jsonb_array_length(p_old);
  if n not between 28 and 31 or n<>pg_catalog.jsonb_array_length(p_current) then return null; end if;
  first_day:=(p_old->0->>'day')::date;
  if first_day is null or not pg_catalog.isfinite(first_day) or extract(day from first_day)<>1
    or (first_day+interval '1 month')::date<>first_day+n then return null; end if;
  for i in 0..n-1 loop
    if p_old->i->'day' is distinct from pg_catalog.to_jsonb(first_day+i)
      or p_current->i->'day' is distinct from p_old->i->'day' then return null; end if;
    if p_old->i=p_current->i then continue; end if;
    pair:=private.attendance_v2_single_reseal_day(p_old,pg_catalog.jsonb_set(p_old,array[i::text],p_current->i,false));
    if pair is null then return null; end if;
    changes:=changes||pg_catalog.jsonb_build_array(pair);
  end loop;
  if changes='[]'::jsonb then return null; end if;
  return changes;
exception when data_exception then return null;
end $$;

-- Compare every subsequent day with the immutable observations made on
-- reopening. A missing day, an extra day, or the same seconds under a
-- different approval must not allow preparation, sealing or settlement.
create function private.attendance_v2_reseal_changes_match(
  p_changes jsonb,e private.attendance_v2_month_reopen_events
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare n integer;
begin
  if pg_catalog.jsonb_typeof(p_changes) is distinct from 'array'
    or private.attendance_v2_reseal_matches_event(p_changes->0,e) is not true then return false; end if;
  n:=pg_catalog.jsonb_array_length(p_changes);
  return n between 1 and 31
    and (select count(*) from private.attendance_v2_month_reopen_additional_days a
      where a.reopen_reference=e.reference_id)=n-1
    and not exists(
      select 1 from pg_catalog.jsonb_array_elements(p_changes) with ordinality d(pair,i)
      left join private.attendance_v2_month_reopen_additional_days a
        on (a.reopen_reference,a.organization_id,a.work_date)=(e.reference_id,e.organization_id,(d.pair->'current'->>'day')::date)
      where d.i>1 and (a.work_date is null or a.work_date>=e.period_end_exclusive
        or (a.work_date>(p_changes->(d.i::int-2)->'current'->>'day')::date) is not true
        or a.change_pin is distinct from private.attendance_v2_month_close_hash(d.pair)
        or (a.visit_approval_version is not null) is distinct from (d.pair->'current' ? 'sourceKind')
        or d.pair->'current'->'approvedRevision' is distinct from pg_catalog.to_jsonb(coalesce(a.approval_version,a.visit_approval_version)))
    );
exception when data_exception then return false;
end $$;

-- Keep #630's two independent source checks. Every changed day must
-- resolve to the actual decision made in this organization and scope.
create function private.attendance_v2_reseal_decision(
  c private.attendance_v2_month_close_cases,changed_day jsonb,p_sealed_at timestamptz
) returns uuid language plpgsql volatile strict security invoker set search_path='' as $$
declare
  current_day date; current_rev bigint; decision_id uuid;
begin
  current_day:=(changed_day->'current'->>'day')::date;
  current_rev:=(changed_day->'current'->>'approvedRevision')::bigint;
  if changed_day->'current'->>'sourceKind'='visit-duty' then
    -- Select both confirmed endpoints from the sealed and current days.
    -- Permit an indirect edge only with a fully checked return chain.
    select r.review_id into strict decision_id from private.attendance_v2_visit_duty_declarations d
      join private.attendance_v2_visit_duty_reviews r on r.declaration_id=d.declaration_id
      join private.attendance_v2_visit_duty_declarations prior on prior.revision=(changed_day->'previous'->>'sourceRevision')::bigint
      join private.attendance_v2_visit_duty_reviews pr on pr.declaration_id=prior.declaration_id
    where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version)
      =(c.organization_id,c.employer_id,c.office_id,c.worker_id,current_day,c.mode_version)
      and d.revision=(changed_day->'current'->>'sourceRevision')::bigint and r.revision=current_rev and r.outcome='confirmed'
      and case when d.previous_id=prior.declaration_id then true
        else private.attendance_v2_visit_returned_reseal_matches(prior.revision,d.revision,p_sealed_at,pg_catalog.clock_timestamp()) end
      and pr.revision=(changed_day->'previous'->>'approvedRevision')::bigint and pr.outcome='confirmed'
      and d.revision_reason='correction' and d.actor_id<>r.actor_id
      and d.subject_person_id<>r.reviewer_person_id and d.source_observed and d.complete
      and r.source_pin=d.source_pin and r.evidence_pins=d.evidence_pins
      and (prior.organization_id,prior.employer_id,prior.office_id,prior.worker_id,prior.work_date,prior.binding_version,prior.mode_version)
        =(d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.binding_version,d.mode_version)
      and (prior.assignment_version,prior.employment_version)=(d.assignment_version,d.employment_version);
  else
    select v.action_reference into strict decision_id from private.attendance_v2_manual_revision_events v
      join private.attendance_v2_manual_initial_submissions s on s.revision=v.initial_revision
      where v.version=current_rev and v.action='approve' and
        (s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version)
        =(c.organization_id,c.employer_id,c.office_id,c.worker_id,current_day,c.mode_version)
        and (s.binding_version=c.binding_version or private.attendance_v2_manual_independent_reseal_matches(
          changed_day,c.binding_version,pg_catalog.clock_timestamp()));
  end if;
  return decision_id;
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;

create function private.attendance_v2_reseal_summary(p_changes jsonb)
returns jsonb language sql immutable strict security invoker set search_path='' as $$
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'workDate',d.pair->'current'->'day','approvalVersion',d.pair->'current'->'approvedRevision',
    'oldSeconds',d.pair->'previous'->'confirmedWorkedSeconds','newSeconds',d.pair->'current'->'confirmedWorkedSeconds'
  ) order by d.i) from pg_catalog.jsonb_array_elements(p_changes) with ordinality d(pair,i)
$$;

create or replace function private.attendance_v2_month_reopen_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype;
  old private.attendance_v2_month_close_artifacts%rowtype; h private.attendance_v2_close_heads%rowtype;
  ev private.attendance_v2_month_reopen_events%rowtype;
  scope_pin jsonb; decision_id uuid; decisions uuid[]:=array[]::uuid[];
  ready jsonb; manifest jsonb; changes jsonb; changed_day jsonb; summary jsonb; worker_label text;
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
  if manifest->>'missingDays' is distinct from '0' then return '{"status":"held"}'::jsonb; end if;
  changes:=private.attendance_v2_reseal_changes(old.days,manifest->'days');
  if changes is null or (pg_catalog.jsonb_array_length(changes)>1
    and private.attendance_v2_reseal_legacy_reserved(old.result_version))
  then return '{"status":"held"}'::jsonb; end if;
  for changed_day in select x.d from pg_catalog.jsonb_array_elements(changes) x(d) loop
    decision_id:=private.attendance_v2_reseal_decision(c,changed_day,old.sealed_at);
    if decision_id is null or decision_id=any(decisions) then return '{"status":"held"}'::jsonb; end if;
    decisions:=pg_catalog.array_append(decisions,decision_id);
  end loop;
  summary:=private.attendance_v2_reseal_summary(changes);
  if pg_catalog.cardinality(decisions)=1 then
    ready:=(summary->0)||pg_catalog.jsonb_build_object('decisionId',decisions[1]);
  else
    -- A separate reauthentication target for this precise decision set.
    -- Neither an old single-day proof nor a subset can authorize it.
    decision_id:=extensions.uuid_generate_v5(c.case_id,private.attendance_v2_month_close_hash(
      pg_catalog.jsonb_build_array('month-reopen',h.head_version,decisions,changes)));
    ready:=pg_catalog.jsonb_build_object('changes',summary,'decisionId',decision_id);
  end if;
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
  after_scope:=private.attendance_v2_month_revision_scope(c,'attendance-reopen');
  if after_scope is distinct from scope_pin or private.attendance_v2_month_close_manifest(c) is distinct from prior_manifest then raise check_violation; end if;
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
  if private.attendance_v2_month_revision_scope(c,'attendance-finalize') is distinct from scope_pin then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status','prepared','caseId',new_case);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return held;
end $$;

create or replace function private.attendance_v2_record_reseal_link()
returns trigger language plpgsql security invoker set search_path='' as $$
declare e private.attendance_v2_month_reopen_events%rowtype; old_days jsonb; changes jsonb;
begin
  select x.* into e from private.attendance_v2_month_reopen_events x
    where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.period_end_exclusive,x.mode_version)
      =(new.organization_id,new.employer_id,new.office_id,new.worker_id,new.period_start,new.period_end_exclusive,new.mode_version)
      and x.reopened_head_version<new.result_version
    order by x.reopened_head_version desc limit 1;
  if not found then return new; end if;
  if exists(select 1 from private.attendance_v2_month_reseal_links s where s.reopen_reference=e.reference_id) then raise check_violation; end if;
  select a.days into old_days from private.attendance_v2_month_close_artifacts a where a.result_version=e.prior_result_version;
  changes:=private.attendance_v2_reseal_changes(old_days,new.days);
  if changes is null or not private.attendance_v2_reseal_changes_match(changes,e) then raise check_violation; end if;
  insert into private.attendance_v2_month_reseal_links(result_version,reopen_reference,organization_id,employer_id,office_id,worker_id,period_start)
  values(new.result_version,e.reference_id,new.organization_id,new.employer_id,new.office_id,new.worker_id,new.period_start);
  return new;
end $$;

create or replace function private.attendance_v2_month_revision_discovery_page(p_org uuid,p_after_case_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  k record; c private.attendance_v2_month_close_cases%rowtype;
  scope_pin jsonb; role_name text; active_state text; today date;
  cursor_employer uuid; cursor_period date; last_admitted uuid; next_case uuid;
  admitted integer:=0; examined integer:=0; authorized boolean:=false; actionable boolean;
  months jsonb:='[]'::jsonb; month_label text;
  old_days jsonb; manifest jsonb; changes jsonb;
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
      -- complete reopening record must still match the complete manifest.
      select e.* into reopening from private.attendance_v2_month_reopen_events e
        join private.attendance_v2_close_heads h on h.head_version=e.reopened_head_version and h.state='reopened'
        where (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.period_start,e.mode_version,e.prior_result_version)
          =(p_org,c.employer_id,c.office_id,c.worker_id,c.period_start,c.mode_version,k.result_version);
      actionable:=false;
      if found then
        select a.days into old_days from private.attendance_v2_month_close_artifacts a
          where (a.case_id,a.result_version)=(c.case_id,k.result_version);
        manifest:=private.attendance_v2_month_close_manifest(c);
        changes:=private.attendance_v2_reseal_changes(old_days,manifest->'days');
        actionable:=manifest->>'missingDays'='0' and changes is not null
          and private.attendance_v2_reseal_changes_match(changes,reopening);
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

revoke all on function private.attendance_v2_reseal_changes(jsonb,jsonb),
  private.attendance_v2_reseal_decision(private.attendance_v2_month_close_cases,jsonb,timestamptz),
  private.attendance_v2_reseal_summary(jsonb),
  private.attendance_v2_reseal_changes_match(jsonb,private.attendance_v2_month_reopen_events),
  private.attendance_v2_month_reopen_state(uuid,uuid,boolean),
  private.attendance_v2_record_reseal_link(),private.attendance_v2_month_revision_discovery_page(uuid,uuid),
  public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text),
  public.prepare_attendance_v2_month_reseal(uuid,uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text),
  public.prepare_attendance_v2_month_reseal(uuid,uuid) to authenticated;
