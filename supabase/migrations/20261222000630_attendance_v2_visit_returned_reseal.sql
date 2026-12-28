-- #291, #281 Q01/Q10/Q13/Q32. Only the indirect path needs this proof.
-- #411 has already matched the two immutable day projections, including
-- the assignment, employment and source setting. #412/#393 re-observe the
-- current V1 source. Compare the ledger source_pin throughout: the two
-- monthly sourcePin values also cover their respective reviews and differ.
create function private.attendance_v2_visit_return_chain(
  p_sealed bigint,p_current bigint,p_sealed_at timestamptz,p_at timestamptz
) returns bigint[] language plpgsql stable strict security invoker set search_path='' as $$
declare
  origin private.attendance_v2_visit_duty_declarations%rowtype;
  d private.attendance_v2_visit_duty_declarations%rowtype;
  r private.attendance_v2_visit_duty_reviews%rowtype;
  previous_id uuid; previous_review bigint; previous_at timestamptz;
  path bigint[]:=array[]::bigint[];
begin
  if p_sealed>=p_current or not pg_catalog.isfinite(p_sealed_at) or not pg_catalog.isfinite(p_at)
    or p_sealed_at>p_at then return null; end if;
  select x.* into origin from private.attendance_v2_visit_duty_declarations x where x.revision=p_sealed;
  if not found then return null; end if;
  -- Read every declaration, including pending ones. Joining only reviewed
  -- rows or searching backwards for a matching confirmation could skip one.
  for d in select x.* from private.attendance_v2_visit_duty_declarations x
    where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date)
      =(origin.organization_id,origin.employer_id,origin.office_id,origin.worker_id,origin.work_date)
      and x.revision>=p_sealed order by x.revision
  loop
    select x.* into r from private.attendance_v2_visit_duty_reviews x where x.declaration_id=d.declaration_id;
    if not found or d.revision>p_current or not d.source_observed
      or (d.actor_id,d.subject_person_id,d.binding_version,d.mode_version,d.assignment_version,d.employment_version,
          d.evidence_pins,d.source_pin) is distinct from
         (origin.actor_id,origin.subject_person_id,origin.binding_version,origin.mode_version,origin.assignment_version,
          origin.employment_version,origin.evidence_pins,origin.source_pin)
      or (r.organization_id,r.evidence_pins,r.source_pin) is distinct from (d.organization_id,d.evidence_pins,d.source_pin)
      or r.actor_id=d.actor_id or r.reviewer_person_id=d.subject_person_id
      or r.revision<=d.revision or r.recorded_at<d.recorded_at or r.recorded_at>p_at
      or d.work_date>=(d.recorded_at at time zone 'Asia/Tokyo')::date
      or private.attendance_v2_visit_duty_payload(d.duty_kind,d.intervals,d.complete)->'intervals' is distinct from d.intervals
    then return null; end if;

    if d.revision=p_sealed then
      if r.recorded_at>p_sealed_at then return null; end if;
    elsif d.revision_reason<>'correction' or d.previous_id is distinct from previous_id
      or d.revision<=previous_review or d.recorded_at<previous_at or d.recorded_at<p_sealed_at then
      return null;
    end if;
    if d.revision in (p_sealed,p_current) then
      if not d.complete or r.outcome<>'confirmed' then return null; end if;
    elsif r.outcome<>'returned' or r.reason is null or r.reason not in ('incomplete','classification-unclear') then
      return null;
    end if;
    previous_id:=d.declaration_id; previous_review:=r.revision; previous_at:=r.recorded_at;
    path:=pg_catalog.array_append(path,d.revision);
  end loop;
  if pg_catalog.cardinality(path)<3 or path[pg_catalog.cardinality(path)] is distinct from p_current then return null; end if;
  return path;
end $$;

-- A structurally complete path grants nothing. Replay each of the three
-- exact protected grants on each version at the corresponding action time,
-- including returned drafts. Later revocation does not rewrite that history.
create function private.attendance_v2_visit_returned_reseal_matches(
  p_sealed bigint,p_current bigint,p_sealed_at timestamptz,p_at timestamptz
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare path bigint[];
begin
  path:=private.attendance_v2_visit_return_chain(p_sealed,p_current,p_sealed_at,p_at);
  if path is null then return false; end if;
  return not exists(
    select 1 from pg_catalog.unnest(path) x(revision)
    left join private.attendance_v2_visit_duty_declarations d on d.revision=x.revision
    left join private.attendance_v2_visit_duty_reviews r on r.declaration_id=d.declaration_id
    cross join lateral (values
      (d.view_grant_version,d.actor_id,d.subject_person_id,'attendance-visit-duty-view-own','own',d.recorded_at),
      (d.submit_grant_version,d.actor_id,d.subject_person_id,'attendance-visit-duty-submit-own','own',d.recorded_at),
      (r.confirm_grant_version,r.actor_id,r.reviewer_person_id,'attendance-visit-duty-confirm','other',r.recorded_at)
    ) a(grant_version,actor_id,person_id,operation,relation,acted_at)
    left join private.attendance_v2_privilege_events g on (g.version,g.binding_version)=(a.grant_version,d.binding_version)
    where g.version is null or private.attendance_v2_visit_duty_historical_grant(
      a.grant_version,d.organization_id,d.employer_id,d.office_id,d.worker_id,d.subject_person_id,a.actor_id,a.person_id,
      d.mode_version,d.assignment_version,d.employment_version,d.work_date,a.operation,a.relation,a.acted_at) is not true
  );
end $$;

revoke all on function private.attendance_v2_visit_return_chain(bigint,bigint,timestamptz,timestamptz),
  private.attendance_v2_visit_returned_reseal_matches(bigint,bigint,timestamptz,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

-- #520, changing only the visit predecessor test. Direct corrections,
-- independent manual review, locking and the reauthentication pin stay as is.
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
    -- Select both confirmed endpoints from the sealed and current days.
    -- Permit an indirect edge only with a fully checked return chain.
    begin
    select r.review_id into strict decision_id from private.attendance_v2_visit_duty_declarations d
      join private.attendance_v2_visit_duty_reviews r on r.declaration_id=d.declaration_id
      join private.attendance_v2_visit_duty_declarations prior on prior.revision=(changed_day->'previous'->>'sourceRevision')::bigint
      join private.attendance_v2_visit_duty_reviews pr on pr.declaration_id=prior.declaration_id
    where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version)
      =(p_org,c.employer_id,c.office_id,c.worker_id,current_day,c.mode_version)
      and d.revision=(changed_day->'current'->>'sourceRevision')::bigint and r.revision=current_rev and r.outcome='confirmed'
      and case when d.previous_id=prior.declaration_id then true
        else private.attendance_v2_visit_returned_reseal_matches(prior.revision,d.revision,old.sealed_at,pg_catalog.clock_timestamp()) end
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
    (s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version)
    =(p_org,c.employer_id,c.office_id,c.worker_id,current_day,c.mode_version)
    and (s.binding_version=c.binding_version or private.attendance_v2_manual_independent_reseal_matches(
      changed_day,c.binding_version,pg_catalog.clock_timestamp()));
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

revoke all on function private.attendance_v2_month_reopen_state(uuid,uuid,boolean)
  from public,anon,authenticated,service_role,mcp_import;
