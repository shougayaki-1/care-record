-- #292/#455: a verification result finalized before any gross CSV was
-- issued is not an issued result. Preserve it and require a new protected
-- classification, exact reseal lineage and new independent decisions.
-- Absence of a Care Record CSV never means wages were not paid elsewhere.
create table private.attendance_v2_ordinary_payroll_unissued_replacements (
  case_id uuid primary key references private.attendance_v2_ordinary_payroll_cases(case_id),
  previous_case_id uuid not null unique references private.attendance_v2_ordinary_payroll_results(case_id),
  previous_close_version bigint not null check (previous_close_version between 1 and 9007199254740991),
  current_close_version bigint not null check (current_close_version between 1 and 9007199254740991),
  evidence jsonb not null check (pg_catalog.jsonb_typeof(evidence)='object'),
  recorded_at timestamptz not null,
  check (case_id<>previous_case_id and previous_close_version<current_close_version)
);
alter table private.attendance_v2_ordinary_payroll_unissued_replacements enable row level security;
alter table private.attendance_v2_ordinary_payroll_unissued_replacements force row level security;
revoke all on table private.attendance_v2_ordinary_payroll_unissued_replacements
  from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_ordinary_payroll_unissued_replacement_immutable before update or delete or truncate
  on private.attendance_v2_ordinary_payroll_unissued_replacements for each statement
  execute function private.attendance_v2_privilege_immutable();

-- Same employer serialization as #230, #251 and #260. This is only evidence
-- for the current verification-only full-gross case, never an authorization.
-- At admission c.case_id is null, so any existing gross issuance is fatal.
-- During later read/decisions/issue/retrieve, at most this case's own
-- issuance is permitted; this allows exact idempotent readback after issue.
create function private.attendance_v2_ordinary_payroll_unissued_evidence(
  c private.attendance_v2_ordinary_payroll_cases,p_previous uuid
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_ordinary_payroll_cases%rowtype;
  historical private.attendance_v2_ordinary_payroll_results%rowtype;
  historical_release uuid; lineage jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  select * into p from private.attendance_v2_ordinary_payroll_cases b where b.case_id=p_previous
    and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.period_start,b.period_end,
         b.binding_version,b.payroll_version,b.rate_version,b.mode_version)
      =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start,c.period_end,
        c.binding_version,c.payroll_version,c.rate_version,c.mode_version)
    and (b.classification,b.nonwork_pay,b.other_pay)=(c.classification,c.nonwork_pay,c.other_pay)
    and b.close_result_version<c.close_result_version;
  if not found
    or exists(select 1 from private.attendance_v2_ordinary_payroll_revisions r where r.case_id=p.case_id)
    or exists(select 1 from private.attendance_v2_ordinary_payroll_unissued_replacements r
      where r.previous_case_id=p.case_id and r.case_id is distinct from c.case_id) then return null; end if;
  select * into historical from private.attendance_v2_ordinary_payroll_results r
    where (r.case_id,r.close_result_version,r.rate_version)=(p.case_id,p.close_result_version,p.rate_version);
  if not found then return null; end if;
  select l.review_id into historical_release from private.attendance_v2_ordinary_payroll_releases l where l.case_id=p.case_id;

  -- No other gross output for this exact payroll scope/period, including
  -- one issued but never retrieved. No assumption of payroll/payment state.
  if exists(
    select 1 from private.attendance_v2_ordinary_payroll_cases b
    join private.attendance_v2_ordinary_payroll_issuances i on i.case_id=b.case_id
    where (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.period_start)
      =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start)
      and b.case_id is distinct from c.case_id
  ) then return null; end if;

  -- Multiple unissued corrections are permitted only along one immutable
  -- chain of previous finalized cases. Unlinked, forked or unknown older
  -- frozen results cause a hold. UNION (not ALL) also bounds corrupt cycles.
  if exists(
    with recursive ancestors(case_id) as (
      select p.case_id
      union
      select r.previous_case_id from private.attendance_v2_ordinary_payroll_unissued_replacements r
      join ancestors a on a.case_id=r.case_id
    )
    select 1 from private.attendance_v2_ordinary_payroll_cases b
    join private.attendance_v2_ordinary_payroll_results r on r.case_id=b.case_id
    where (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.period_start)
      =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start)
      and b.case_id is distinct from c.case_id
      and not exists(select 1 from ancestors a where a.case_id=b.case_id)
  ) then return null; end if;

  lineage:=private.read_attendance_v2_resealed_month_lineage(
    c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start,p.close_result_version,c.close_result_version);
  if lineage is null or lineage->'prior' is distinct from p.closure or lineage->'current' is distinct from c.closure
    or (lineage->>'reopenReference')::uuid is null
    or (lineage->>'approvalVersion')::bigint is null
    or (lineage->>'approvalVersion')::bigint not between 1 and 9007199254740991
    or (lineage->>'correctedWorkDate')::date is null
    or (lineage->>'correctedWorkDate')::date<c.period_start
    or (lineage->>'correctedWorkDate')::date>=c.period_end
    or (p.closure->>'confirmedWorkedSeconds')::integer is distinct from historical.worked_seconds then return null; end if;

  return pg_catalog.jsonb_build_object(
    'priorRecordId',historical.record_id,'priorReleaseReviewId',historical_release,
    'priorWorkedSeconds',historical.worked_seconds,'priorHourlyYen',historical.hourly_yen,'priorGrossYen',historical.gross_yen,
    'reopenReference',(lineage->>'reopenReference')::uuid,'approvalVersion',(lineage->>'approvalVersion')::bigint,
    'correctedWorkDate',(lineage->>'correctedWorkDate')::date);
exception when data_exception or serialization_failure or deadlock_detected then return null;
end
$$;

-- Explicit maintenance intake: never automatically pick a prior case and
-- never reinterpret the already-issued adjustment route as initial output.
-- The same separately checked classification/custody source and current
-- actor authority required by #230 are required anew. The three ordinary
-- human decisions and separate issuer/retriever remain downstream.
create function private.record_attendance_v2_ordinary_payroll_unissued_replacement(
  p_org uuid,p_employer uuid,p_office uuid,p_staff uuid,p_binding bigint,p_payroll bigint,
  p_period_start date,p_previous_case_id uuid,p_close_version bigint,p_rate_version bigint,
  p_classification text,p_nonwork_pay text,p_other_pay text,p_source_id uuid,p_fingerprint text,
  p_review_actor uuid,p_final_actor uuid,p_release_actor uuid,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare created uuid; c private.attendance_v2_ordinary_payroll_cases%rowtype;
  e jsonb; pclose bigint; before_intake jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_previous_case_id is null then return null; end if;
  perform 1 from private.attendance_v2_identity_employers w where w.employer_id=p_employer for no key update;
  if not found then return null; end if;
  select p.close_result_version into pclose from private.attendance_v2_ordinary_payroll_cases p
    where (p.organization_id,p.employer_id,p.office_id,p.staff_id,p.period_start,p.case_id)
      =(p_org,p_employer,p_office,p_staff,p_period_start,p_previous_case_id)
    and p.close_result_version<p_close_version;
  if not found then return null; end if;
  select o.state_version into c.mode_version from private.attendance_v2_office_controls o
    where o.organization_id=p_org and o.mode='formal' for share;
  if c.mode_version is null then return null; end if;
  c.organization_id:=p_org;c.employer_id:=p_employer;c.office_id:=p_office;c.staff_id:=p_staff;
  c.binding_version:=p_binding;c.payroll_version:=p_payroll;c.period_start:=p_period_start;
  c.period_end:=(p_period_start+interval '1 month')::date;c.close_result_version:=p_close_version;c.rate_version:=p_rate_version;
  c.classification:=p_classification;c.nonwork_pay:=p_nonwork_pay;c.other_pay:=p_other_pay;
  c.closure:=private.read_attendance_v2_confirmed_month_artifact(p_org,p_employer,p_office,p_staff,p_period_start,p_close_version);
  before_intake:=private.attendance_v2_ordinary_payroll_unissued_evidence(c,p_previous_case_id);
  if before_intake is null then return null; end if;
  created:=private.record_attendance_v2_ordinary_payroll_case_core(
    p_org,p_employer,p_office,p_staff,p_binding,p_payroll,p_period_start,p_close_version,p_rate_version,
    p_classification,p_nonwork_pay,p_other_pay,p_source_id,p_fingerprint,p_review_actor,p_final_actor,p_release_actor,p_expires);
  if created is null then return null; end if;
  select * into c from private.attendance_v2_ordinary_payroll_cases b where b.case_id=created;
  e:=private.attendance_v2_ordinary_payroll_unissued_evidence(c,p_previous_case_id);
  if e is distinct from before_intake or pg_catalog.clock_timestamp()>=c.expires_at then raise check_violation; end if;
  insert into private.attendance_v2_ordinary_payroll_unissued_replacements(
    case_id,previous_case_id,previous_close_version,current_close_version,evidence,recorded_at)
    values(created,p_previous_case_id,pclose,c.close_result_version,e,pg_catalog.clock_timestamp());
  if private.attendance_v2_ordinary_payroll_line(c) is null or pg_catalog.clock_timestamp()>=c.expires_at
    then raise check_violation; end if;
  return created;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end
$$;

-- Same #260 guard for ordinary and issued-adjustment paths. Only this
-- separate recorded relation opens the new initial CSV path, not an inferred
-- payment flag or a different rate. An old superseded case is always held.
create or replace function private.attendance_v2_ordinary_payroll_revision_source_current(c private.attendance_v2_ordinary_payroll_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare revision private.attendance_v2_ordinary_payroll_revisions%rowtype;
  replacement private.attendance_v2_ordinary_payroll_unissued_replacements%rowtype;
begin
  if exists(select 1 from private.attendance_v2_ordinary_payroll_unissued_replacements r
    where r.previous_case_id=c.case_id) then return false; end if;
  select * into revision from private.attendance_v2_ordinary_payroll_revisions d where d.case_id=c.case_id;
  if found then
    return revision.current_close_version=c.close_result_version and
      private.attendance_v2_ordinary_payroll_revision_evidence(c,revision.previous_case_id) is not distinct from revision.evidence;
  end if;
  select * into replacement from private.attendance_v2_ordinary_payroll_unissued_replacements d where d.case_id=c.case_id;
  if found then
    return replacement.current_close_version=c.close_result_version and
      private.attendance_v2_ordinary_payroll_unissued_evidence(c,replacement.previous_case_id) is not distinct from replacement.evidence;
  end if;
  return not exists (
    select 1 from private.attendance_v2_ordinary_payroll_cases other_case
    join private.attendance_v2_ordinary_payroll_results r on r.case_id=other_case.case_id
    where other_case.case_id<>c.case_id
      and (other_case.organization_id,other_case.employer_id,other_case.office_id,other_case.staff_id,other_case.period_start)
        =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start));
end
$$;

revoke all on function private.attendance_v2_ordinary_payroll_unissued_evidence(private.attendance_v2_ordinary_payroll_cases,uuid),
  private.record_attendance_v2_ordinary_payroll_unissued_replacement(uuid,uuid,uuid,uuid,bigint,bigint,date,uuid,bigint,bigint,text,text,text,uuid,text,uuid,uuid,uuid,timestamptz),
  private.attendance_v2_ordinary_payroll_revision_source_current(private.attendance_v2_ordinary_payroll_cases)
from public,anon,authenticated,service_role,mcp_import;
