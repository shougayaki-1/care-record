-- #292/#455: an issued ordinary-payroll result is retained. A corrected seal
-- may authorize one separate verification-only payroll revision, never a second
-- full-gross CSV or an inferred payment, deduction, or offset.
create table private.attendance_v2_ordinary_payroll_revisions (
  case_id uuid primary key references private.attendance_v2_ordinary_payroll_cases(case_id),
  previous_case_id uuid not null references private.attendance_v2_ordinary_payroll_issuances(case_id),
  previous_close_version bigint not null check (previous_close_version between 1 and 9007199254740991),
  current_close_version bigint not null check (current_close_version between 1 and 9007199254740991),
  evidence jsonb not null check (pg_catalog.jsonb_typeof(evidence)='object'),
  recorded_at timestamptz not null,
  unique(previous_case_id,current_close_version),
  check (previous_case_id<>case_id and previous_close_version<current_close_version)
);
alter table private.attendance_v2_ordinary_payroll_revisions enable row level security;
alter table private.attendance_v2_ordinary_payroll_revisions force row level security;
revoke all on table private.attendance_v2_ordinary_payroll_revisions from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_payroll_revision_immutable before update or delete or truncate
  on private.attendance_v2_ordinary_payroll_revisions for each statement
  execute function private.attendance_v2_privilege_immutable();

-- Caller takes the existing employer lock. This is a data/lineage guard only;
-- never an authorization, payroll release, or proof of actual payment.
create function private.attendance_v2_ordinary_payroll_revision_evidence(
  c private.attendance_v2_ordinary_payroll_cases,p_previous uuid
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_ordinary_payroll_cases%rowtype;
  historical private.attendance_v2_ordinary_payroll_results%rowtype;
  file_event private.attendance_v2_ordinary_payroll_issuances%rowtype;
  lineage jsonb;
begin
  select * into p from private.attendance_v2_ordinary_payroll_cases b where b.case_id=p_previous
    and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.period_start,b.period_end,
         b.binding_version,b.payroll_version,b.rate_version,b.mode_version)
      =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start,c.period_end,
        c.binding_version,c.payroll_version,c.rate_version,c.mode_version)
    and (b.classification,b.nonwork_pay,b.other_pay)=(c.classification,c.nonwork_pay,c.other_pay)
    and b.close_result_version<c.close_result_version;
  if not found or exists (select 1 from private.attendance_v2_ordinary_payroll_revisions x where x.case_id=p.case_id)
    then return null; end if;

  select * into historical from private.attendance_v2_ordinary_payroll_results r where (r.case_id,r.close_result_version,r.rate_version)
    =(p.case_id,p.close_result_version,p.rate_version);
  if not found then return null; end if;
  select * into file_event from private.attendance_v2_ordinary_payroll_issuances i where i.case_id=p.case_id
    and i.template_revision='ordinary-payroll-seconds-v1';
  if not found then return null; end if;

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
    'priorRecordId',historical.record_id,'priorIssuanceId',file_event.issuance_id,
    'priorWorkedSeconds',historical.worked_seconds,'priorHourlyYen',historical.hourly_yen,'priorGrossYen',historical.gross_yen,
    'reopenReference',(lineage->>'reopenReference')::uuid,'approvalVersion',(lineage->>'approvalVersion')::bigint,
    'correctedWorkDate',(lineage->>'correctedWorkDate')::date);
exception when data_exception then return null;
end
$$;

create function private.attendance_v2_ordinary_payroll_revision_source_current(c private.attendance_v2_ordinary_payroll_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare revision private.attendance_v2_ordinary_payroll_revisions%rowtype;
begin
  select * into revision from private.attendance_v2_ordinary_payroll_revisions d where d.case_id=c.case_id;
  if found then
    return revision.current_close_version=c.close_result_version and
      private.attendance_v2_ordinary_payroll_revision_evidence(c,revision.previous_case_id) is not distinct from revision.evidence;
  end if;
  -- Any other frozen result for this scope/period requires a confirmed lineage.
  -- New input or a replacement rate alone never justifies another gross export.
  return not exists (
    select 1 from private.attendance_v2_ordinary_payroll_cases other_case
    join private.attendance_v2_ordinary_payroll_results r on r.case_id=other_case.case_id
    where other_case.case_id<>c.case_id
      and (other_case.organization_id,other_case.employer_id,other_case.office_id,other_case.staff_id,other_case.period_start)
        =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start));
end
$$;

-- Preserve the existing authority and exact case intake in one private core.
-- The ordinary admission path cannot reserve the same scope under a newer
-- seal or rate. Only the explicit lineage path below admits such a successor.
alter function private.record_attendance_v2_ordinary_payroll_case(
  uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,bigint,text,text,text,uuid,text,uuid,uuid,uuid,timestamptz
) rename to record_attendance_v2_ordinary_payroll_case_core;

create function private.record_attendance_v2_ordinary_payroll_case(
  p_org uuid,p_employer uuid,p_office uuid,p_staff uuid,p_binding bigint,p_payroll bigint,
  p_period_start date,p_close_version bigint,p_rate_version bigint,
  p_classification text,p_nonwork_pay text,p_other_pay text,p_source_id uuid,p_fingerprint text,
  p_review_actor uuid,p_final_actor uuid,p_release_actor uuid,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found or exists(
    select 1 from private.attendance_v2_ordinary_payroll_cases c
    join private.attendance_v2_ordinary_payroll_results r on r.case_id=c.case_id
    where (c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start)
       =(p_org,p_employer,p_office,p_staff,p_period_start)
  ) then return null; end if;
  return private.record_attendance_v2_ordinary_payroll_case_core(
    p_org,p_employer,p_office,p_staff,p_binding,p_payroll,p_period_start,p_close_version,p_rate_version,
    p_classification,p_nonwork_pay,p_other_pay,p_source_id,p_fingerprint,p_review_actor,p_final_actor,p_release_actor,p_expires);
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end
$$;

revoke all on function
  private.record_attendance_v2_ordinary_payroll_case_core(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,bigint,text,text,text,uuid,text,uuid,uuid,uuid,timestamptz),
  private.record_attendance_v2_ordinary_payroll_case(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,bigint,text,text,text,uuid,text,uuid,uuid,uuid,timestamptz)
from public,anon,authenticated,service_role,mcp_import;

create function private.record_attendance_v2_ordinary_payroll_revision(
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
  before_intake:=private.attendance_v2_ordinary_payroll_revision_evidence(c,p_previous_case_id);
  if before_intake is null then return null; end if;
  created:=private.record_attendance_v2_ordinary_payroll_case_core(
    p_org,p_employer,p_office,p_staff,p_binding,p_payroll,p_period_start,p_close_version,p_rate_version,
    p_classification,p_nonwork_pay,p_other_pay,p_source_id,p_fingerprint,p_review_actor,p_final_actor,p_release_actor,p_expires);
  if created is null then return null; end if;
  select * into c from private.attendance_v2_ordinary_payroll_cases b where b.case_id=created;
  e:=private.attendance_v2_ordinary_payroll_revision_evidence(c,p_previous_case_id);
  if e is distinct from before_intake or pg_catalog.clock_timestamp()>=c.expires_at then raise check_violation; end if;
  insert into private.attendance_v2_ordinary_payroll_revisions(case_id,previous_case_id,previous_close_version,current_close_version,evidence,recorded_at)
    values(created,p_previous_case_id,pclose,c.close_result_version,e,pg_catalog.clock_timestamp());
  if private.attendance_v2_ordinary_payroll_line(c) is null or pg_catalog.clock_timestamp()>=c.expires_at
    then raise check_violation; end if;
  return created;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end
$$;

revoke all on function
  private.attendance_v2_ordinary_payroll_revision_evidence(private.attendance_v2_ordinary_payroll_cases,uuid),
  private.attendance_v2_ordinary_payroll_revision_source_current(private.attendance_v2_ordinary_payroll_cases),
  private.record_attendance_v2_ordinary_payroll_revision(uuid,uuid,uuid,uuid,bigint,bigint,date,uuid,bigint,bigint,text,text,text,uuid,text,uuid,uuid,uuid,timestamptz)
from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_ordinary_payroll_line(p private.attendance_v2_ordinary_payroll_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare line jsonb; rate private.attendance_v2_ordinary_payroll_rates%rowtype;
  t timestamptz; d record; next_day date; seconds integer; total bigint:=0; numerator bigint;
begin
  if p.case_id is not null and not private.attendance_v2_ordinary_payroll_revision_source_current(p) then return null; end if;
  line:=private.read_attendance_v2_confirmed_month_artifact(p.organization_id,p.employer_id,p.office_id,p.staff_id,
    p.period_start,p.close_result_version);
  if line is null or (line->>'modeVersion')::bigint is distinct from p.mode_version
    or (line->>'periodEndExclusive')::date is distinct from p.period_end
    or line is distinct from p.closure then return null; end if;

  t:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_ordinary_payroll_setup_is_current(p.organization_id,p.employer_id,p.office_id,p.staff_id,
    p.payroll_version,p.binding_version,p.rate_version,null::bigint,p.mode_version,p.period_start,p.period_end,t) then return null; end if;
  select * into rate from private.attendance_v2_ordinary_payroll_rates r
    where (r.version,r.organization_id,r.employer_id,r.office_id,r.staff_id,r.payroll_version)=
      (p.rate_version,p.organization_id,p.employer_id,p.office_id,p.staff_id,p.payroll_version)
      and r.effective_from<=p.period_start and r.effective_until>=p.period_end and not exists(
        select 1 from private.attendance_v2_ordinary_payroll_rates s where s.replaces_version=r.version);
  if not found or not private.attendance_v2_privilege_binding_is_current(p.binding_version,t)
    or not exists (select 1 from private.attendance_v2_privilege_bindings b where b.version=p.binding_version
      and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,b.payroll_version)=
        (p.organization_id,p.employer_id,p.office_id,p.staff_id,rate.assignment_version,rate.employment_version,rate.payroll_version))
    or pg_catalog.jsonb_typeof(line->'days') is distinct from 'array'
    or pg_catalog.jsonb_array_length(line->'days')<>(p.period_end-p.period_start)
    or (p.classification,p.nonwork_pay,p.other_pay) is distinct from ('ordinary-only','none-confirmed','none-confirmed') then return null; end if;

  next_day:=p.period_start;
  for d in select x.value entry from pg_catalog.jsonb_array_elements(line->'days') with ordinality x(value,n) order by x.n loop
    seconds:=(d.entry->>'confirmedWorkedSeconds')::integer;
    if (d.entry->>'day')::date is distinct from next_day or seconds is null or seconds not between 0 and 86400
      or (d.entry->>'assignmentVersion')::bigint is distinct from rate.assignment_version
      or (d.entry->>'employmentVersion')::bigint is distinct from rate.employment_version
      or not coalesce(case d.entry->>'state' when 'work' then seconds>0
        when 'confirmed-nonwork' then seconds=0 and (d.entry->>'nonworkKind') in ('confirmed-holiday','confirmed-no-work')
        else false end,false) then return null; end if;
    total:=total+seconds;
    next_day:=next_day+1;
  end loop;
  if total<=0 or total is distinct from (line->>'confirmedWorkedSeconds')::bigint then return null; end if;
  numerator:=total*rate.hourly_yen::bigint;
  if numerator%3600<>0 then return null; end if;
  return pg_catalog.jsonb_build_object('confirmedWorkedSeconds',total,'hourlyYen',rate.hourly_yen,'grossYen',numerator/3600);
exception when data_exception then return null;
end
$$;

create or replace function private.attendance_v2_ordinary_payroll_decision(
  c private.attendance_v2_ordinary_payroll_cases,p_view jsonb
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare step text; action_id uuid; step_id uuid; person uuid; capability jsonb;
begin
  if p_view is null or pg_catalog.clock_timestamp()>=c.expires_at then return null; end if;
  if auth.uid()=c.review_actor and not exists(select 1 from private.attendance_v2_ordinary_payroll_reviews r where r.case_id=c.case_id) then
    step:='review'; action_id:=c.review_action_id;step_id:=c.review_id;person:=c.review_person;
  elsif auth.uid()=c.final_actor and exists(select 1 from private.attendance_v2_ordinary_payroll_reviews r where r.case_id=c.case_id)
    and not exists(select 1 from private.attendance_v2_ordinary_payroll_results r where r.case_id=c.case_id) then
    step:='finalize';action_id:=c.case_id;step_id:=c.final_id;person:=c.final_person;
  elsif auth.uid()=c.release_actor
    and not exists (select 1 from private.attendance_v2_ordinary_payroll_revisions d where d.case_id=c.case_id)
    and exists(select 1 from private.attendance_v2_ordinary_payroll_results r where r.case_id=c.case_id)
    and not exists(select 1 from private.attendance_v2_ordinary_payroll_releases r where r.case_id=c.case_id) then
    step:='release';action_id:=c.release_action_id;step_id:=c.release_id;person:=c.release_person;
  else return null; end if;
  capability:=private.attendance_v2_ordinary_payroll_use(c,case when step='release' then 'payroll-export-formal' else 'payroll-finalize' end);
  if capability is null or (capability->>'personId')::uuid is distinct from person
    or (p_view->>'personId')::uuid is distinct from person or pg_catalog.clock_timestamp()>=c.expires_at then return null; end if;
  return pg_catalog.jsonb_build_object('stage',step,'proofActionId',action_id,'reviewId',step_id,
    'expiresAt',c.expires_at,'canReauthenticateWithPassword',public.current_user_has_password());
end
$$;

create or replace function private.attendance_v2_ordinary_payroll_release_current(p private.attendance_v2_ordinary_payroll_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare l private.attendance_v2_ordinary_payroll_releases%rowtype; t timestamptz;
begin
  if exists (select 1 from private.attendance_v2_ordinary_payroll_revisions d where d.case_id=p.case_id) then return false; end if;
  select * into l from private.attendance_v2_ordinary_payroll_releases w where w.case_id=p.case_id;
  if not found or (l.actor_id,l.person_id) is distinct from (p.release_actor,p.release_person) then return false; end if;
  perform 1 from public.organization_members m where m.organization_id=p.organization_id and m.user_id=l.actor_id for share;
  perform 1 from auth.users u where u.id=l.actor_id for share;
  t:=pg_catalog.clock_timestamp();
  return
    (private.attendance_v2_ordinary_payroll_authority(p,l.actor_id,'payroll-export-formal',t)->>'grantVersion')::bigint
      is not distinct from l.export_grant_version and
    (private.attendance_v2_ordinary_payroll_authority(p,l.actor_id,'payroll-view-simulation',t)->>'grantVersion')::bigint
      is not distinct from l.view_grant_version;
end
$$;


-- Read comparison only for users allowed to view both exact payroll versions.
-- Issuance/retrieval grants never disclose the amount through this endpoint.
create function public.read_attendance_v2_ordinary_payroll_revision(
  p_organization_id uuid,p_case_id uuid
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; p private.attendance_v2_ordinary_payroll_cases%rowtype;
  d private.attendance_v2_ordinary_payroll_revisions%rowtype; r private.attendance_v2_ordinary_payroll_results%rowtype;
  active_view jsonb; previous_view jsonb; amount jsonb; calc jsonb; stage jsonb;
  seconds integer; rate integer; gross bigint; prior_seconds integer; prior_gross bigint;
begin
  c:=private.attendance_v2_ordinary_payroll_lock(p_organization_id,p_case_id,false);
  if c.case_id is null then return '{"status":"denied"}'::jsonb; end if;
  active_view:=private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation');
  if active_view is null then return '{"status":"denied"}'::jsonb; end if;
  select * into d from private.attendance_v2_ordinary_payroll_revisions w where w.case_id=c.case_id;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  select * into p from private.attendance_v2_ordinary_payroll_cases w where w.case_id=d.previous_case_id
    and (w.organization_id,w.employer_id,w.office_id,w.staff_id,w.period_start,w.binding_version,w.payroll_version,w.rate_version,w.mode_version)
      =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start,c.binding_version,c.payroll_version,c.rate_version,c.mode_version);
  if not found then return '{"status":"held"}'::jsonb; end if;
  previous_view:=private.attendance_v2_ordinary_payroll_use(p,'payroll-view-simulation');
  if previous_view is null or previous_view->>'personId' is distinct from active_view->>'personId'
    then return '{"status":"denied"}'::jsonb; end if;
  amount:=private.attendance_v2_ordinary_payroll_line(c);
  if amount is null then return '{"status":"held"}'::jsonb; end if;

  seconds:=(amount->>'confirmedWorkedSeconds')::integer;
  rate:=(amount->>'hourlyYen')::integer;
  gross:=(amount->>'grossYen')::bigint;
  prior_seconds:=(d.evidence->>'priorWorkedSeconds')::integer;
  prior_gross:=(d.evidence->>'priorGrossYen')::bigint;
  if (d.evidence->>'priorHourlyYen')::integer is distinct from rate or prior_seconds is null or prior_gross is null
    then return '{"status":"held"}'::jsonb; end if;

  select * into r from private.attendance_v2_ordinary_payroll_results w where w.case_id=c.case_id;
  if r.case_id is null then
    calc:=private.attendance_v2_ordinary_payroll_use(c,'payroll-simulate');
    stage:=private.attendance_v2_ordinary_payroll_decision(c,active_view);
    if calc is null and (stage is null or stage->>'stage' not in ('review','finalize')) then return '{"status":"held"}'::jsonb; end if;
  elsif (r.close_result_version,r.rate_version,r.worked_seconds,r.hourly_yen,r.gross_yen) is distinct from
    (c.close_result_version,c.rate_version,seconds,rate,gross) then return '{"status":"held"}'::jsonb; end if;

  if private.attendance_v2_ordinary_payroll_line(c) is distinct from amount
    or private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from active_view
    or private.attendance_v2_ordinary_payroll_use(p,'payroll-view-simulation') is distinct from previous_view
    or (calc is not null and private.attendance_v2_ordinary_payroll_use(c,'payroll-simulate') is distinct from calc)
    or (stage is not null and private.attendance_v2_ordinary_payroll_decision(c,active_view) is distinct from stage)
    then return '{"status":"held"}'::jsonb; end if;

  return pg_catalog.jsonb_build_object(
    'status',case when r.case_id is null then 'unfinalized' else 'finalized' end,
    'caseId',c.case_id,'periodStart',c.period_start,'correctedWorkDate',(d.evidence->>'correctedWorkDate')::date,
    'priorCloseVersion',d.previous_close_version,'attendanceCloseVersion',d.current_close_version,'rateRevision',c.rate_version,
    'hourlyYen',rate,'priorWorkedSeconds',prior_seconds,'priorGrossYen',prior_gross,
    'confirmedWorkedSeconds',seconds,'grossYen',gross,'workedSecondsDifference',seconds-prior_seconds,
    'grossYenDifference',gross-prior_gross);
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;

revoke all on function public.read_attendance_v2_ordinary_payroll_revision(uuid,uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_ordinary_payroll_revision(uuid,uuid) to authenticated;

create or replace function public.read_attendance_v2_ordinary_payroll(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_ordinary_payroll_cases%rowtype; outcome private.attendance_v2_ordinary_payroll_results%rowtype;
  v jsonb; calc jsonb; issue jsonb; retr jsonb; stage jsonb; amount jsonb; pins jsonb;
  put_ready boolean:=false; id_to_get uuid; live_release boolean; is_revision boolean; adjustment_available boolean;
begin
  c:=private.attendance_v2_ordinary_payroll_lock(p_organization_id,p_case_id,false);
  if c.case_id is null then return '{"status":"denied"}'::jsonb; end if;
  v:=private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation');
  if v is not null then calc:=private.attendance_v2_ordinary_payroll_use(c,'payroll-simulate'); end if;
  issue:=private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal');
  retr:=private.attendance_v2_ordinary_payroll_use(c,'payroll-retrieve-output');
  stage:=private.attendance_v2_ordinary_payroll_decision(c,v);
  if v is null and issue is null and retr is null then return '{"status":"denied"}'::jsonb; end if;
  select * into outcome from private.attendance_v2_ordinary_payroll_results r where r.case_id=c.case_id;
  pins:=pg_catalog.jsonb_build_object('periodStart',c.period_start,'attendanceCloseVersion',c.close_result_version,'rateRevision',c.rate_version);
  amount:=private.attendance_v2_ordinary_payroll_line(c);
  if amount is null then
    if outcome.case_id is not null and v is not null and
      private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is not distinct from v then
      return pg_catalog.jsonb_build_object('status','historical','confirmedWorkedSeconds',outcome.worked_seconds,
        'hourlyYen',outcome.hourly_yen,'grossYen',outcome.gross_yen)||pins;
    end if;
    return '{"status":"held"}'::jsonb;
  end if;
  if outcome.case_id is null and (v is null or (calc is null and stage is null)) then return '{"status":"held"}'::jsonb; end if;
  if outcome.case_id is not null then
    live_release:=private.attendance_v2_ordinary_payroll_release_current(c);
    if live_release and issue is not null and auth.uid()<>c.release_actor and (issue->>'personId')::uuid<>c.release_person then
      put_ready:=not exists(select 1 from private.attendance_v2_ordinary_payroll_issuances i where i.case_id=c.case_id);
    end if;
    if live_release and retr is not null then
      select i.issuance_id into id_to_get from private.attendance_v2_ordinary_payroll_issuances i where i.case_id=c.case_id
        and i.actor_id<>auth.uid() and i.person_id<>(retr->>'personId')::uuid
        and c.release_actor<>auth.uid() and c.release_person<>(retr->>'personId')::uuid;
    end if;
  end if;
  is_revision:=exists(select 1 from private.attendance_v2_ordinary_payroll_revisions d where d.case_id=c.case_id);
  adjustment_available:=is_revision and outcome.case_id is not null and (issue is not null or retr is not null);
  if not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
    or (v is not null and private.attendance_v2_ordinary_payroll_use(c,'payroll-view-simulation') is distinct from v)
    or (calc is not null and private.attendance_v2_ordinary_payroll_use(c,'payroll-simulate') is distinct from calc)
    or ((put_ready or (adjustment_available and issue is not null))
      and private.attendance_v2_ordinary_payroll_use(c,'payroll-export-formal') is distinct from issue)
    or ((id_to_get is not null or (adjustment_available and retr is not null))
      and private.attendance_v2_ordinary_payroll_use(c,'payroll-retrieve-output') is distinct from retr)
    or private.attendance_v2_ordinary_payroll_line(c) is distinct from amount then return '{"status":"held"}'::jsonb; end if;
  return pg_catalog.jsonb_build_object('status',case when outcome.case_id is null then 'unfinalized' else 'finalized' end,
    'caseId',c.case_id,'amount',case when v is null then null::jsonb else amount end,
    'decision',stage,'canIssue',put_ready,'downloadableIssuanceId',id_to_get)||pins||
    case when v is not null and is_revision then '{"revisionAvailable":true}'::jsonb else '{}'::jsonb end ||
    case when adjustment_available then '{"adjustmentAvailable":true}'::jsonb else '{}'::jsonb end;
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;
