-- #292. Keep the original seal, its single reopening, and every subsequent
-- declaration and decision. Never reopen the head twice. Only an observed
-- change to the V1 source admits a new visit chain during a reopening.
create table private.attendance_v2_reopen_visit_steps (
  source_revision bigint primary key references private.attendance_v2_visit_duty_declarations(revision),
  prior_review bigint not null unique references private.attendance_v2_visit_duty_reviews(revision),
  reopen_reference uuid not null references private.attendance_v2_month_reopen_events(reference_id),
  organization_id uuid not null,
  work_date date not null,
  check (source_revision > prior_review)
);
create index attendance_v2_reopen_visit_steps_month
  on private.attendance_v2_reopen_visit_steps(reopen_reference,work_date,source_revision desc);

-- A month can require another review while still reopened. Each approval
-- binds all days, the whole time dependency set and its preceding generation.
create table private.attendance_v2_reopen_recoveries (
  version bigint primary key default pg_catalog.nextval('private.attendance_v2_gate_version'::regclass),
  previous_version bigint unique references private.attendance_v2_reopen_recoveries(version),
  reopen_reference uuid not null references private.attendance_v2_month_reopen_events(reference_id),
  organization_id uuid not null,
  decision_id uuid not null unique,
  latest_source bigint not null references private.attendance_v2_reopen_visit_steps(source_revision),
  change_pin text not null check (change_pin ~ '^[a-f0-9]{64}$'),
  dependency_pin text not null check (dependency_pin ~ '^[a-f0-9]{64}$'),
  actor_id uuid not null,
  read_grant_version bigint not null,
  reopen_grant_version bigint not null,
  reason text not null check (reason=pg_catalog.btrim(reason) and char_length(reason) between 1 and 500
    and octet_length(reason)<=2000 and reason !~ '[[:cntrl:]]'),
  recorded_at timestamptz not null,
  check (version>latest_source and version>coalesce(previous_version,0) and read_grant_version<>reopen_grant_version)
);
create unique index attendance_v2_recovery_first
  on private.attendance_v2_reopen_recoveries(reopen_reference) where previous_version is null;
create index attendance_v2_recovery_latest
  on private.attendance_v2_reopen_recoveries(reopen_reference,version desc);
alter table private.attendance_v2_reopen_visit_steps enable row level security;
alter table private.attendance_v2_reopen_visit_steps force row level security;
alter table private.attendance_v2_reopen_recoveries enable row level security;
alter table private.attendance_v2_reopen_recoveries force row level security;
revoke all on private.attendance_v2_reopen_visit_steps,private.attendance_v2_reopen_recoveries
  from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_reopen_visit_steps_immutable before update or delete or truncate
  on private.attendance_v2_reopen_visit_steps for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_reopen_recoveries_immutable before update or delete or truncate
  on private.attendance_v2_reopen_recoveries for each statement execute function private.attendance_v2_privilege_immutable();

-- Call only while holding the #391/#392 employer lock. Scope the lookup by
-- the actual declaration, never by a client-supplied month or staff id.
create function private.attendance_v2_visit_open_month(d private.attendance_v2_visit_duty_declarations)
returns private.attendance_v2_month_reopen_events language sql stable security invoker set search_path='' as $$
  select e.* from private.attendance_v2_month_reopen_events e
    join private.attendance_v2_close_heads h on
      (h.organization_id,h.staff_id,h.period_start,h.period_end_exclusive,h.head_version,h.last_sealed_result_version)
       =(e.organization_id,e.worker_id,e.period_start,e.period_end_exclusive,e.reopened_head_version,e.prior_result_version)
    where (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.mode_version)
      =(d.organization_id,d.employer_id,d.office_id,d.worker_id,d.mode_version)
      and h.close_kind='attendance' and h.state='reopened'
      and e.period_start<=d.work_date and d.work_date<e.period_end_exclusive
$$;

-- The opening anchor for this day is the exact approval observed at reopen,
-- including #700 additional days. For an unchanged day use the original seal.
create function private.attendance_v2_visit_recovery_anchor(
  e private.attendance_v2_month_reopen_events,p_day date
) returns bigint language sql stable strict security invoker set search_path='' as $$
  select case when p_day=e.corrected_work_date then e.visit_approval_version
    when x.work_date is not null then x.visit_approval_version
    else (a.days->(p_day-e.period_start)->>'approvedRevision')::bigint end
  from private.attendance_v2_month_close_artifacts a
  left join private.attendance_v2_month_reopen_additional_days x
    on (x.reopen_reference,x.organization_id,x.work_date)=(e.reference_id,e.organization_id,p_day)
  where (a.result_version,a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,a.mode_version)
    =(e.prior_result_version,e.organization_id,e.employer_id,e.office_id,e.worker_id,e.period_start,e.period_end_exclusive,e.mode_version)
    and a.days->(p_day-e.period_start)->>'sourceKind'='visit-duty'
    and a.days->(p_day-e.period_start)->>'day'=p_day::text
$$;

-- Both the self read and the immutable declaration guard use this test.
-- No partial source, pre-existing pending declaration, settings change, or
-- ordinary edit is a way to resume a month. A returned recovery can be
-- resubmitted, and further V1 changes require a fresh independent review.
create function private.attendance_v2_visit_recovery_allowed(
  e private.attendance_v2_month_reopen_events,d private.attendance_v2_visit_duty_declarations,
  a jsonb,source jsonb
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare
  r private.attendance_v2_visit_duty_reviews%rowtype;
  tip bigint; sealed_day jsonb;
begin
  if e.reference_id is null or d.declaration_id is null or d.actor_id is distinct from auth.uid()
    or e.binding_version<>d.binding_version or (a->>'binding')::bigint is distinct from d.binding_version
    or private.attendance_v2_visit_duty_matches(d,a) is not true
    or d.source_observed is not true or source->>'status' is distinct from 'observed'
    or source->>'revisionPin' is null or private.attendance_v2_reseal_legacy_reserved(e.prior_result_version) is not false
  then return false; end if;
  select b.days->(d.work_date-e.period_start) into sealed_day
    from private.attendance_v2_month_close_artifacts b where b.result_version=e.prior_result_version;
  if private.attendance_v2_visit_change_settings_match(sealed_day,a->'scope'->'selection') is not true
  then return false; end if;
  select * into r from private.attendance_v2_visit_duty_reviews x where x.declaration_id=d.declaration_id;
  if not found or r.organization_id<>e.organization_id or r.actor_id=d.actor_id
    or r.reviewer_person_id=d.subject_person_id or r.evidence_pins<>d.evidence_pins then return false; end if;
  select s.source_revision into tip from private.attendance_v2_reopen_visit_steps s
    where (s.reopen_reference,s.organization_id,s.work_date)=(e.reference_id,e.organization_id,d.work_date)
    order by s.source_revision desc limit 1;
  if tip is null then
    if r.revision is distinct from private.attendance_v2_visit_recovery_anchor(e,d.work_date)
      or r.recorded_at>e.reopened_at or r.outcome<>'confirmed' then return false; end if;
  elsif tip<>d.revision then return false;
  end if;
  return (r.outcome='confirmed' and r.source_pin=d.source_pin and d.source_pin<>source->>'revisionPin')
    or (r.outcome='returned' and tip=d.revision);
end $$;

-- #675 admission still suppresses the submit grant for every unrelated day.
create or replace function public.read_attendance_v2_own_visit_duty_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb;s jsonb;source jsonb;d private.attendance_v2_visit_duty_declarations%rowtype;
 old private.attendance_v2_visit_duty_declarations%rowtype;current_view jsonb;prior_view jsonb;waiting boolean;
begin
 v:=private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-view-own',false);
 if v is null then return '{"status":"denied"}'::jsonb;end if;
 s:=private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-submit-own',false);
 if not private.attendance_v2_visit_duty_same_subject(v,s) then s:=null;end if;
 source:=private.attendance_v2_visit_duty_source_snapshot(v,p_work_date,pg_catalog.clock_timestamp());
 if source is null then return '{"status":"held"}'::jsonb;end if;
 d:=private.attendance_v2_visit_duty_head(v,p_work_date);
 if d.declaration_id is not null and not private.attendance_v2_visit_duty_matches(d,v) then return '{"status":"held"}'::jsonb;end if;
 current_view:=private.attendance_v2_visit_duty_projection(d,source,false);
 select x.* into old from private.attendance_v2_visit_duty_declarations x join private.attendance_v2_visit_duty_reviews r on r.declaration_id=x.declaration_id and r.outcome='confirmed'
 where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date)=(d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date)
  and x.revision<d.revision and private.attendance_v2_visit_duty_matches(x,v) order by x.revision desc limit 1;
 prior_view:=private.attendance_v2_visit_duty_projection(old,source,true);
 -- The existing #391 read holds a shared lock on the employer. Never
 -- disclose why a grant is absent to a reader without submission rights.
 waiting:=s is not null and (private.attendance_v2_correction_waits_for_month(p_organization_id,
  (v->>'employer')::uuid,(v->>'office')::uuid,(v->>'worker')::uuid,p_work_date,(v->>'mode')::bigint)
  or private.attendance_v2_visit_correction_source_held(p_organization_id,(s->>'employer')::uuid,
   (s->>'office')::uuid,(s->>'worker')::uuid,p_work_date,(s->>'mode')::bigint,(s->>'binding')::bigint,
   source->>'status'='observed',source->>'revisionPin'));
 if waiting and private.attendance_v2_visit_recovery_allowed(
    private.attendance_v2_visit_open_month(d),d,s,source) is true then waiting:=false; end if;
 if private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-view-own',false) is distinct from v
  or (s is not null and private.attendance_v2_visit_duty_own(p_organization_id,p_work_date,'attendance-visit-duty-submit-own',false) is distinct from s)
  or source is distinct from private.attendance_v2_visit_duty_source_snapshot(v,p_work_date,pg_catalog.clock_timestamp())
  or private.attendance_v2_visit_duty_head(v,p_work_date) is distinct from d
  or private.attendance_v2_visit_duty_projection(d,source,false) is distinct from current_view then return '{"status":"held"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','workDate',p_work_date,'modeVersion',(v->>'mode')::bigint,'viewGrant',(v->>'grant')::bigint,
  'submitGrant',case when not waiting then (s->>'grant')::bigint end,'source',source,'current',current_view,'previousConfirmed',prior_view)
  ||case when waiting then '{"heldForReseal":true}'::jsonb else '{}'::jsonb end;
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end$$;

create or replace function private.attendance_v2_guard_visit_declaration()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
  e private.attendance_v2_month_reopen_events%rowtype;
  prior private.attendance_v2_visit_duty_declarations%rowtype;
  a jsonb; source jsonb;
begin
  -- Keep #600's serialization even for an insert outside the normal RPC.
  perform 1 from private.attendance_v2_identity_employers i where i.employer_id=new.employer_id for no key update;
  if not found or pg_catalog.current_setting('transaction_isolation')<>'read committed' then
    raise check_violation using message='attendance visit write unavailable';
  end if;
  e:=private.attendance_v2_visit_open_month(new);
  if e.reference_id is null then
    perform private.attendance_v2_guard_visit_reseal(new.organization_id,new.employer_id,new.office_id,
      new.worker_id,new.work_date,new.mode_version);
    if private.attendance_v2_correction_waits_for_month(new.organization_id,new.employer_id,new.office_id,
      new.worker_id,new.work_date,new.mode_version)
      or private.attendance_v2_visit_correction_source_held(new.organization_id,new.employer_id,new.office_id,
        new.worker_id,new.work_date,new.mode_version,new.binding_version,new.source_observed,new.source_pin) then
      raise check_violation using message='attendance visit month awaiting reseal';
    end if;
    return new;
  end if;
  if not new.complete or not new.source_observed or new.revision_reason<>'correction'
    or new.actor_id is distinct from auth.uid() or new.recorded_at<e.reopened_at
    or new.revision<=e.reopened_head_version then
    raise check_violation using message='attendance visit month awaiting reseal';
  end if;
  a:=private.attendance_v2_visit_duty_own(new.organization_id,new.work_date,'attendance-visit-duty-submit-own',true);
  prior:=private.attendance_v2_visit_duty_head(a,new.work_date);
  if a is null or new.previous_id is distinct from prior.declaration_id or prior.declaration_id is null
    or (new.organization_id,new.employer_id,new.office_id,new.worker_id,new.binding_version,new.mode_version)
      is distinct from (prior.organization_id,prior.employer_id,prior.office_id,prior.worker_id,prior.binding_version,prior.mode_version)
    or private.attendance_v2_visit_duty_matches(new,a) is not true
    or (a->>'grant')::bigint is distinct from new.submit_grant_version then
    raise check_violation using message='attendance visit month awaiting reseal';
  end if;
  source:=private.attendance_v2_visit_duty_source_snapshot(a,new.work_date,pg_catalog.clock_timestamp());
  if source->>'revisionPin' is distinct from new.source_pin
    or private.attendance_v2_visit_recovery_allowed(e,prior,a,source) is not true
    or private.attendance_v2_visit_duty_eligible(
      private.attendance_v2_visit_duty_payload(new.duty_kind,new.intervals,new.complete),source) is not true
  then raise check_violation using message='attendance visit month awaiting reseal'; end if;
  return new;
end $$;

-- Take the exact prior decision from the locked immutable declaration, not
-- from the browser. #391 records the ordinary submission audit and repeats
-- the complete live observation after both triggers, in this transaction.
create function private.attendance_v2_record_reopen_visit_step()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare e private.attendance_v2_month_reopen_events%rowtype;
begin
  e:=private.attendance_v2_visit_open_month(new);
  if e.reference_id is null then return new; end if;
  insert into private.attendance_v2_reopen_visit_steps
    (source_revision,prior_review,reopen_reference,organization_id,work_date)
    select new.revision,r.revision,e.reference_id,e.organization_id,new.work_date
      from private.attendance_v2_visit_duty_reviews r
      where r.declaration_id=new.previous_id and r.organization_id=e.organization_id;
  if not found then raise check_violation; end if;
  return new;
end $$;
create trigger attendance_v2_reopen_visit_step after insert on private.attendance_v2_visit_duty_declarations
  for each row execute function private.attendance_v2_record_reopen_visit_step();

create or replace function private.attendance_v2_guard_visit_review()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
  d private.attendance_v2_visit_duty_declarations%rowtype;
  e private.attendance_v2_month_reopen_events%rowtype;
begin
  select x.* into d from private.attendance_v2_visit_duty_declarations x
    where (x.declaration_id,x.organization_id)=(new.declaration_id,new.organization_id);
  if not found then raise check_violation using message='attendance visit change source scope mismatch'; end if;
  perform 1 from private.attendance_v2_identity_employers i where i.employer_id=d.employer_id for no key update;
  if not found or pg_catalog.current_setting('transaction_isolation')<>'read committed' then
    raise check_violation using message='attendance visit write unavailable';
  end if;
  e:=private.attendance_v2_visit_open_month(d);
  if e.reference_id is null then
    perform private.attendance_v2_guard_visit_reseal(d.organization_id,d.employer_id,d.office_id,
      d.worker_id,d.work_date,d.mode_version);
  elsif new.actor_id is distinct from auth.uid() or new.actor_id=d.actor_id
    or new.reviewer_person_id=d.subject_person_id or new.evidence_pins<>d.evidence_pins
    or not exists(select 1 from private.attendance_v2_reopen_visit_steps s
      where (s.reopen_reference,s.organization_id,s.work_date,s.source_revision)
        =(e.reference_id,e.organization_id,d.work_date,d.revision))
  then raise check_violation using message='attendance visit month awaiting reseal'; end if;
  -- #392 independently checks the assigned reviewer, latest declaration,
  -- full current source and permitted confirmation/return at commit.
  return new;
end $$;

revoke all on function
  private.attendance_v2_visit_open_month(private.attendance_v2_visit_duty_declarations),
  private.attendance_v2_visit_recovery_anchor(private.attendance_v2_month_reopen_events,date),
  private.attendance_v2_visit_recovery_allowed(private.attendance_v2_month_reopen_events,private.attendance_v2_visit_duty_declarations,jsonb,jsonb),
  private.attendance_v2_guard_visit_declaration(),
  private.attendance_v2_record_reopen_visit_step(),
  private.attendance_v2_guard_visit_review(),
  public.read_attendance_v2_own_visit_duty_day(uuid,date)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_own_visit_duty_day(uuid,date) to authenticated;

-- Confirm that the first step on each changed day starts at the approved
-- opening anchor and that every intervening submission received a real,
-- independent decision. The current manifest is obtained by #412.
create function private.attendance_v2_recovery_approvals_match(
  e private.attendance_v2_month_reopen_events,changes jsonb
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare
  pair jsonb; item jsonb; work_day date; anchor bigint; path bigint[];
  prior private.attendance_v2_visit_duty_declarations%rowtype;
  d private.attendance_v2_visit_duty_declarations%rowtype;
  r private.attendance_v2_visit_duty_reviews%rowtype;
  step private.attendance_v2_reopen_visit_steps%rowtype;
  expected_days date[]; seen_days date[]:=array[]::date[];
begin
  if e.reference_id is null or pg_catalog.jsonb_typeof(changes) is distinct from 'array'
    or pg_catalog.jsonb_array_length(changes) not between 1 and 31 then return false; end if;
  select pg_catalog.array_agg(x.day order by x.day) into expected_days from (
    select e.corrected_work_date as day
    union select a.work_date from private.attendance_v2_month_reopen_additional_days a where a.reopen_reference=e.reference_id
    union select s.work_date from private.attendance_v2_reopen_visit_steps s where s.reopen_reference=e.reference_id
  ) x;
  for pair in select value from pg_catalog.jsonb_array_elements(changes) loop
    item:=pair->'current';
    work_day:=(item->>'day')::date;
    seen_days:=pg_catalog.array_append(seen_days,work_day);
    if not exists(select from private.attendance_v2_reopen_visit_steps s
      where s.reopen_reference=e.reference_id and s.work_date=work_day) then
      if work_day=e.corrected_work_date then
        if private.attendance_v2_reseal_matches_event(pair,e) is not true then return false; end if;
      elsif not exists(select from private.attendance_v2_month_reopen_additional_days a
          where (a.reopen_reference,a.organization_id,a.work_date)=(e.reference_id,e.organization_id,work_day)
            and a.change_pin=private.attendance_v2_month_close_hash(pair)
            and coalesce(a.approval_version,a.visit_approval_version)=(item->>'approvedRevision')::bigint)
      then return false; end if;
      continue;
    end if;
    anchor:=private.attendance_v2_visit_recovery_anchor(e,work_day);
    select x.* into r from private.attendance_v2_visit_duty_reviews x where x.revision=anchor;
    if not found or r.outcome<>'confirmed' or r.recorded_at>e.reopened_at then return false; end if;
    select x.* into prior from private.attendance_v2_visit_duty_declarations x where x.declaration_id=r.declaration_id;
    if not found or prior.source_pin<>r.source_pin or prior.binding_version<>e.binding_version
      or (prior.organization_id,prior.employer_id,prior.office_id,prior.worker_id,prior.work_date,prior.mode_version)
        is distinct from (e.organization_id,e.employer_id,e.office_id,e.worker_id,work_day,e.mode_version)
    then return false; end if;
    path:=array[prior.revision];
    for step in select s.* from private.attendance_v2_reopen_visit_steps s
        where s.reopen_reference=e.reference_id and s.work_date=work_day order by s.source_revision loop
      select x.* into d from private.attendance_v2_visit_duty_declarations x where x.revision=step.source_revision;
      if not found or step.prior_review<>r.revision or step.organization_id<>e.organization_id
        or d.previous_id is distinct from prior.declaration_id or d.revision_reason<>'correction'
        or d.revision<=e.reopened_head_version or d.recorded_at<e.reopened_at or d.recorded_at<r.recorded_at
        or not d.complete or not d.source_observed or (r.outcome='confirmed' and d.source_pin=prior.source_pin)
        or (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version,d.actor_id,
            d.subject_person_id,d.binding_version,d.assignment_version,d.employment_version,d.evidence_pins)
          is distinct from
           (prior.organization_id,prior.employer_id,prior.office_id,prior.worker_id,prior.work_date,prior.mode_version,prior.actor_id,
            prior.subject_person_id,prior.binding_version,prior.assignment_version,prior.employment_version,prior.evidence_pins)
      then return false; end if;
      select x.* into r from private.attendance_v2_visit_duty_reviews x where x.declaration_id=d.declaration_id;
      if not found or r.organization_id<>d.organization_id or r.actor_id=d.actor_id or r.reviewer_person_id=d.subject_person_id
        or r.evidence_pins<>d.evidence_pins or r.revision<=d.revision or r.recorded_at<d.recorded_at
        or (r.source_pin<>d.source_pin) is distinct from coalesce(r.reason='source-changed',false)
      then return false; end if;
      prior:=d;
      path:=pg_catalog.array_append(path,d.revision);
    end loop;
    if r.outcome<>'confirmed' or item->>'sourceKind' is distinct from 'visit-duty'
      or (item->'sourceRevision',item->'approvedRevision') is distinct from (to_jsonb(prior.revision),to_jsonb(r.revision))
      or private.attendance_v2_visit_successor_grants(path) is not true
    then return false; end if;
  end loop;
  return seen_days=expected_days;
exception when data_exception then return false;
end $$;

-- An authorized recovery is a new immutable generation, not a replacement
-- for the original reopen event. Historical payroll replay must NOT consult
-- today's dependency set. Live preparation and sealing check it separately.
create function private.attendance_v2_latest_recovery(e private.attendance_v2_month_reopen_events)
returns private.attendance_v2_reopen_recoveries language sql stable security invoker set search_path='' as $$
  select r.* from private.attendance_v2_reopen_recoveries r
    where r.reopen_reference=e.reference_id and r.organization_id=e.organization_id
    order by r.version desc limit 1
$$;
create function private.attendance_v2_recovery_dependency(e private.attendance_v2_month_reopen_events)
returns text language plpgsql volatile security invoker set search_path='' as $$
declare dep jsonb;
begin
  dep:=private.attendance_v2_dependency_snapshot(e.organization_id,e.employer_id,e.office_id,e.worker_id,
    e.period_start,e.period_end_exclusive,'time');
  if dep->>'status' is distinct from 'observed' or (dep->>'modeVersion')::bigint is distinct from e.mode_version
  then return null; end if;
  return dep->>'pin';
end $$;
create function private.attendance_v2_recovery_current(
  e private.attendance_v2_month_reopen_events,prepared_at timestamptz
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare approved private.attendance_v2_reopen_recoveries%rowtype;
begin
  if not exists(select from private.attendance_v2_reopen_visit_steps s where s.reopen_reference=e.reference_id)
  then return true; end if;
  approved:=private.attendance_v2_latest_recovery(e);
  return approved.version is not null and (prepared_at is null or prepared_at>=approved.recorded_at)
    and private.attendance_v2_recovery_dependency(e) is not distinct from approved.dependency_pin;
end $$;

create or replace function private.attendance_v2_reseal_changes_match(
  p_changes jsonb,e private.attendance_v2_month_reopen_events
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare n integer; tip bigint; approved private.attendance_v2_reopen_recoveries%rowtype;
begin
  select max(s.source_revision) into tip from private.attendance_v2_reopen_visit_steps s
    where s.reopen_reference=e.reference_id;
  if tip is not null then
    approved:=private.attendance_v2_latest_recovery(e);
    return approved.latest_source is not distinct from tip
      and approved.change_pin is not distinct from private.attendance_v2_month_close_hash(p_changes)
      and private.attendance_v2_recovery_approvals_match(e,p_changes) is true;
  end if;
  -- Original #700 path for closures without a V1 change during reopening.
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

-- Identify the exact decision to be reauthenticated. Only the role already
-- authorized to reopen can issue this receipt. #455 can invalidate a draft
-- without changing any hours, including after a previous recovery.
create function private.attendance_v2_recovery_proposal(
  e private.attendance_v2_month_reopen_events,changes jsonb
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  latest private.attendance_v2_reopen_recoveries%rowtype;
  tip bigint; dep text; pin text; decision uuid;
begin
  select max(s.source_revision) into tip from private.attendance_v2_reopen_visit_steps s
    where s.reopen_reference=e.reference_id;
  if tip is null or private.attendance_v2_reseal_legacy_reserved(e.prior_result_version) is not false
    or private.attendance_v2_recovery_approvals_match(e,changes) is not true then return null; end if;
  latest:=private.attendance_v2_latest_recovery(e);
  dep:=private.attendance_v2_recovery_dependency(e);
  pin:=private.attendance_v2_month_close_hash(changes);
  if dep is null or pin is null or (latest.latest_source,latest.dependency_pin,latest.change_pin)
    is not distinct from (tip,dep,pin) then return null; end if;
  decision:=extensions.uuid_generate_v5(e.reference_id,private.attendance_v2_month_close_hash(
    pg_catalog.jsonb_build_array('visit-recovery',e.reopened_head_version,latest.version,tip,dep,pin)));
  return pg_catalog.jsonb_build_object('decisionId',decision,'dependency',dep,'tip',tip,
    'previous',latest.version,'changePin',pin);
end $$;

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
    if not exists(select from private.attendance_v2_reopen_visit_steps s where s.reopen_reference=ev.reference_id)
    then return pg_catalog.jsonb_build_object('status','reopened','periodStart',c.period_start,'referenceId',ev.reference_id); end if;
    if p_write then perform private.attendance_v2_dependency_lock(p_org); end if;
    manifest:=private.attendance_v2_month_close_manifest(c);
    if manifest->>'missingDays' is distinct from '0' then return '{"status":"held"}'::jsonb; end if;
    changes:=private.attendance_v2_reseal_changes(old.days,manifest->'days');
    if changes is null then return '{"status":"held"}'::jsonb; end if;
    if private.attendance_v2_reseal_changes_match(changes,ev) is true
      and private.attendance_v2_recovery_current(ev,null) is true
    then return pg_catalog.jsonb_build_object('status','reopened','periodStart',c.period_start,'referenceId',ev.reference_id); end if;
    decision_id:=(private.attendance_v2_recovery_proposal(ev,changes)->>'decisionId')::uuid;
    if decision_id is null then return '{"status":"held"}'::jsonb; end if;
    ready:=pg_catalog.jsonb_build_object('recovery',true,'decisionId',decision_id,
      'changes',private.attendance_v2_reseal_summary(changes));
  else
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
  ev private.attendance_v2_month_reopen_events%rowtype;
  proposal jsonb; generation bigint;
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
  if reopen_receipt->'recovery'='true'::jsonb then
    -- No UPDATE to the head and no second reopen event. The normal
    -- independent reauth above covers the entire pending recovery.
    select x.* into strict ev from private.attendance_v2_month_reopen_events x
      where x.reopened_head_version=(reopen_receipt->>'headVersion')::bigint
        and x.prior_result_version=(reopen_receipt->>'resultVersion')::bigint
        and x.organization_id=p_organization_id;
    proposal:=private.attendance_v2_recovery_proposal(ev,changes);
    if proposal->>'decisionId' is distinct from p_decision_id::text
      or reopen_receipt->'changes' is distinct from summary then raise check_violation; end if;
    insert into private.attendance_v2_reopen_recoveries
      (previous_version,reopen_reference,organization_id,decision_id,latest_source,change_pin,dependency_pin,
       actor_id,read_grant_version,reopen_grant_version,reason,recorded_at)
    values ((proposal->>'previous')::bigint,ev.reference_id,p_organization_id,p_decision_id,
      (proposal->>'tip')::bigint,proposal->>'changePin',proposal->>'dependency',auth.uid(),
      (scope_pin->>'readVersion')::bigint,(scope_pin->>'actionVersion')::bigint,p_reason,pg_catalog.clock_timestamp())
    returning version into generation;
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_organization_id,auth.uid(),'attendance_v2.month_close.recovery_approved','attendance_v2_month_close_case',
      c.case_id::text,auth.jwt()->>'session_id',p_decision_id::text,'success',
      pg_catalog.jsonb_build_object('reopenReference',ev.reference_id,'recoveryVersion',generation,
        'priorResultVersion',ev.prior_result_version,'changedDayCount',pg_catalog.jsonb_array_length(changes)));
    if prior_manifest is distinct from private.attendance_v2_month_close_manifest(c)
      or private.attendance_v2_reseal_changes_match(changes,ev) is not true
      or private.attendance_v2_recovery_current(ev,null) is not true
      or private.attendance_v2_month_revision_scope(c,'attendance-reopen') is distinct from scope_pin
      or private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) is not true
    then raise check_violation; end if;
    return pg_catalog.jsonb_build_object('status','recovered','referenceId',p_decision_id);
  end if;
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
  old_days jsonb; manifest jsonb; changes jsonb; valid_after timestamptz;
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
  valid_after:=e.reopened_at;
  if exists(select from private.attendance_v2_reopen_visit_steps s where s.reopen_reference=e.reference_id) then
    perform private.attendance_v2_dependency_lock(p_organization_id);
    if private.attendance_v2_recovery_current(e,null) is not true then return held; end if;
    valid_after:=(private.attendance_v2_latest_recovery(e)).recorded_at;
  end if;
  t:=pg_catalog.clock_timestamp();
  select x.case_id into new_case from private.attendance_v2_month_close_cases x
    where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.binding_version,x.mode_version,x.operator_id,x.read_grant,x.finalize_grant)
      =(p_organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,c.binding_version,c.mode_version,auth.uid(),
        (scope_pin->>'readVersion')::bigint,(scope_pin->>'actionVersion')::bigint)
      and x.expires_at>t and x.recorded_at>=valid_after order by x.recorded_at desc limit 1;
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
  if private.attendance_v2_recovery_current(e,null) is not true
    or private.attendance_v2_month_revision_scope(c,'attendance-finalize') is distinct from scope_pin
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then raise check_violation; end if;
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
  if exists(select from private.attendance_v2_reopen_visit_steps s where s.reopen_reference=e.reference_id) then
    perform private.attendance_v2_dependency_lock(e.organization_id);
    if not exists(select from private.attendance_v2_month_close_cases c
      where c.case_id=new.case_id and c.organization_id=e.organization_id
        and private.attendance_v2_recovery_current(e,c.recorded_at) is true) then raise check_violation; end if;
  end if;
  insert into private.attendance_v2_month_reseal_links(result_version,reopen_reference,organization_id,employer_id,office_id,worker_id,period_start)
  values(new.result_version,e.reference_id,new.organization_id,new.employer_id,new.office_id,new.worker_id,new.period_start);
  return new;
end $$;

-- Use the same operation for cursor validation, the current candidate and
-- month discovery. Never present a finalize-only grant as recovery authority.
create function private.attendance_v2_revision_role(p_case uuid,p_state text)
returns text language plpgsql volatile security invoker set search_path='' as $$
declare e private.attendance_v2_month_reopen_events%rowtype; latest bigint;
begin
  if p_state='finalized' then return 'attendance-reopen'; end if;
  if p_state is distinct from 'reopened' then return null; end if;
  select x.* into e from private.attendance_v2_month_reopen_events x
    join private.attendance_v2_month_close_artifacts b on b.result_version=x.prior_result_version
    where b.case_id=p_case;
  if not found then return null; end if;
  select max(s.source_revision) into latest from private.attendance_v2_reopen_visit_steps s
    where s.reopen_reference=e.reference_id;
  if latest is not null and ((private.attendance_v2_latest_recovery(e)).latest_source is distinct from latest
      or private.attendance_v2_recovery_current(e,null) is not true)
  then return 'attendance-reopen'; end if;
  return 'attendance-finalize';
end $$;

create or replace function private.attendance_v2_month_revision_queue_page(p_org uuid,p_period_start date,p_after_case_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare k record; c private.attendance_v2_month_close_cases%rowtype;
  scope_pin jsonb; role_name text; opts jsonb:='[]'::jsonb;
  admitted integer:=0; authorized boolean:=false; finish date; today date; worker_label text;
  cursor_employer uuid; cursor_state text; last_admitted uuid; next_case uuid;
begin
  if p_period_start is null or p_period_start not between date '1000-01-01' and date '9999-11-01' or extract(day from p_period_start)<>1
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  finish:=(p_period_start+interval '1 month')::date;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  if finish>today then return null; end if;

  -- A cursor is valid only for a currently authorized case in this exact
  -- workspace/month. Never accept arbitrary org/employer ordering markers.
  if p_after_case_id is not null then
    select x.* into c from private.attendance_v2_month_close_cases x
      where (x.organization_id,x.period_start,x.case_id)=(p_org,p_period_start,p_after_case_id);
    if not found then return null; end if;
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
    if not found then return null; end if;
    select h.state into cursor_state from private.attendance_v2_month_close_artifacts a
      join private.attendance_v2_close_heads h on
        (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
        =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
      where (a.case_id,a.organization_id,a.employer_id,a.period_start)=(c.case_id,p_org,c.employer_id,p_period_start)
        and h.state in ('finalized','reopened');
    if not found then return null; end if;
    role_name:=private.attendance_v2_revision_role(c.case_id,cursor_state);
    if role_name is null or private.attendance_v2_month_revision_scope(c,role_name) is null then return null; end if;
    cursor_employer:=c.employer_id;
    authorized:=true;
  end if;

  -- The sorted candidate cursor is internal. Acquire employer locks in
  -- increasing order and check current exact detail AND action authority
  -- before counting a candidate. Stale or out-of-scope candidates do not
  -- contribute to a page, continuation, result or count.
  for k in select a.case_id,a.employer_id,h.state,a.result_version from private.attendance_v2_month_close_artifacts a
    join private.attendance_v2_close_heads h on
      (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
      =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
    join private.attendance_v2_month_close_cases registered on registered.case_id=a.case_id
    where a.organization_id=p_org and a.period_start=p_period_start and h.state in ('finalized','reopened')
      and (p_after_case_id is null or (a.employer_id,a.case_id)>(cursor_employer,p_after_case_id))
      and exists(select 1 from private.attendance_v2_privilege_events g where
        (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.relation)
        =(a.organization_id,a.employer_id,registered.binding_version,auth.uid(),'grant','other')
        and g.active and g.operation=private.attendance_v2_revision_role(a.case_id,h.state)
        and p_period_start>=g.scope_from and finish<=g.scope_until and today>=g.valid_from and today<g.valid_until
        and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version))
    order by a.employer_id,a.case_id loop

    select * into strict c from private.attendance_v2_month_close_cases x where x.case_id=k.case_id;
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
    if not found then continue; end if;
    -- The ordered candidate SELECT may predate this employer lock. Verify
    -- its exact active lineage and role again before counting or paging it.
    perform 1 from private.attendance_v2_month_close_artifacts a
      join private.attendance_v2_close_heads h on
        (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.last_sealed_result_version)
        =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version)
      where (a.case_id,a.organization_id,a.employer_id,a.period_start,a.result_version,h.state)
        =(k.case_id,p_org,c.employer_id,p_period_start,k.result_version,k.state);
    if not found then continue; end if;
    role_name:=private.attendance_v2_revision_role(c.case_id,k.state);
    scope_pin:=private.attendance_v2_month_revision_scope(c,role_name);
    if role_name is null or scope_pin is null then continue; end if;
    authorized:=true;
    admitted:=admitted+1;
    -- Only verified candidates consume the 20-case page budget; at most 20
    -- expensive day-manifest checks per page. The returned continuation is
    -- the last verified candidate, not the raw lookahead or an unauthorized ID.
    if admitted>20 then next_case:=last_admitted; exit; end if;
    last_admitted:=c.case_id;
    if role_name='attendance-reopen' then
      if private.attendance_v2_month_reopen_state(p_org,c.case_id,false)->>'status' is distinct from 'ready' then continue; end if;
    elsif not exists(select 1 from private.attendance_v2_month_reopen_events e
      join private.attendance_v2_close_heads h on h.head_version=e.reopened_head_version and h.state='reopened'
      where e.prior_result_version=k.result_version) then continue; end if;
    select pg_catalog.btrim(st.name) into worker_label from private.attendance_v2_privilege_bindings b
      join private.attendance_v2_identity_revisions ar on ar.version=b.assignment_version
      join public.staffs st on (st.organization_id,st.id)=(p_org,ar.legacy_staff_id)
      where b.version=c.binding_version and st.deleted_at is null and st.archived_at is null for share of st;
    if worker_label is null or char_length(worker_label) not between 1 and 100 or worker_label ~ '[[:cntrl:]]'
      or private.attendance_v2_month_revision_scope(c,role_name) is distinct from scope_pin then return null; end if;
    opts:=opts||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('caseId',c.case_id,'workerLabel',worker_label,'officeLabel',c.office_label,
      'operation',case when k.state='finalized' then 'reopen' when role_name='attendance-reopen' then 'recover' else 'reclose' end));
  end loop;
  if not authorized or not private.attendance_v2_manual_revision_browser(p_org)
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','cases',opts,'nextCaseId',next_case);
exception when data_exception or no_data_found or serialization_failure or deadlock_detected then return null;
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
    role_name:=private.attendance_v2_revision_role(c.case_id,active_state);
    if role_name is null or private.attendance_v2_month_revision_scope(c,role_name) is null then return null; end if;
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
        and g.active and g.operation=private.attendance_v2_revision_role(a.case_id,h.state)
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
    role_name:=private.attendance_v2_revision_role(c.case_id,k.state);
    scope_pin:=private.attendance_v2_month_revision_scope(c,role_name);
    if role_name is null or scope_pin is null then continue; end if;
    authorized:=true; admitted:=admitted+1;
    if admitted>20 then next_case:=last_admitted; exit; end if;
    last_admitted:=c.case_id;

    if role_name='attendance-reopen' then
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

revoke all on function
  private.attendance_v2_recovery_approvals_match(private.attendance_v2_month_reopen_events,jsonb),
  private.attendance_v2_latest_recovery(private.attendance_v2_month_reopen_events),
  private.attendance_v2_recovery_dependency(private.attendance_v2_month_reopen_events),
  private.attendance_v2_recovery_current(private.attendance_v2_month_reopen_events,timestamptz),
  private.attendance_v2_reseal_changes_match(jsonb,private.attendance_v2_month_reopen_events),
  private.attendance_v2_recovery_proposal(private.attendance_v2_month_reopen_events,jsonb),
  private.attendance_v2_month_reopen_state(uuid,uuid,boolean),private.attendance_v2_record_reseal_link(),
  private.attendance_v2_revision_role(uuid,text),
  private.attendance_v2_month_revision_queue_page(uuid,date,uuid),
  private.attendance_v2_month_revision_discovery_page(uuid,uuid),
  public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text),
  public.prepare_attendance_v2_month_reseal(uuid,uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.confirm_attendance_v2_month_reopen(uuid,uuid,uuid,text,text,text),
  public.prepare_attendance_v2_month_reseal(uuid,uuid) to authenticated;

create or replace function private.attendance_v2_month_close_state(p_org uuid,p_case uuid,p_writing boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype; h private.attendance_v2_close_heads%rowtype;
  reopening private.attendance_v2_month_reopen_events%rowtype;
  approved_changes jsonb;
  v jsonb; auth_pin jsonb; finish date; label text; display_days jsonb;
begin
  if not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  select * into c from private.attendance_v2_month_close_cases q
    where (q.organization_id,q.case_id,q.operator_id)=(p_org,p_case,auth.uid());
  if not found then return null; end if;
  if p_writing then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return null; end if;
  auth_pin:=private.attendance_v2_month_close_grants(c);
  if auth_pin is null then return null; end if;
  finish:=(c.period_start+interval '1 month')::date;
  select * into h from private.attendance_v2_close_heads x where
    (x.organization_id,x.staff_id,x.close_kind,x.period_start,x.period_end_exclusive)
      =(p_org,c.worker_id,'attendance',c.period_start,finish);
  -- #203's primary key predates an office/employer column. Never adopt an
  -- unknown prior scope or disclose a result that belongs to another office.
  if h.head_version is not null and
    (h.last_sealed_result_version is null or not exists(select 1 from private.attendance_v2_month_close_artifacts x where
      (x.result_version,x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.period_end_exclusive)
        =(h.last_sealed_result_version,c.organization_id,c.employer_id,c.office_id,c.worker_id,c.period_start,finish)))
  then return '{"status":"held"}'::jsonb; end if;
  if h.state='finalized' then
    if private.read_attendance_v2_confirmed_month_artifact(p_org,c.employer_id,c.office_id,c.worker_id,c.period_start,h.active_result_version)
      is null or private.attendance_v2_month_close_grants(c) is distinct from auth_pin then return '{"status":"held"}'::jsonb; end if;
    return '{"status":"finalized"}'::jsonb;
  end if;
  if pg_catalog.clock_timestamp()>=c.expires_at then return '{"status":"held"}'::jsonb; end if;
  v:=private.attendance_v2_month_close_manifest(c);
  if v is null then return '{"status":"held"}'::jsonb; end if;
  -- A ticket prepared before the new review may still have time left.
  -- Do not display a ready action (or consume a proof) on that ticket.
  if h.state='reopened' then
    select e.* into reopening from private.attendance_v2_month_reopen_events e
      where e.reopened_head_version=h.head_version and e.prior_result_version=h.last_sealed_result_version
        and (e.organization_id,e.employer_id,e.office_id,e.worker_id,e.mode_version)
          =(c.organization_id,c.employer_id,c.office_id,c.worker_id,c.mode_version);
    if found and exists(select from private.attendance_v2_reopen_visit_steps s
        where s.reopen_reference=reopening.reference_id) then
      select private.attendance_v2_reseal_changes(a.days,v->'days') into approved_changes
        from private.attendance_v2_month_close_artifacts a where a.result_version=reopening.prior_result_version;
      if v->>'missingDays' is distinct from '0' or approved_changes is null
        or private.attendance_v2_reseal_changes_match(approved_changes,reopening) is not true
        or private.attendance_v2_recovery_current(reopening,c.recorded_at) is not true
      then return '{"status":"held"}'::jsonb; end if;
    end if;
  end if;
  select pg_catalog.btrim(s.name) into label from private.attendance_v2_privilege_bindings b
    join private.attendance_v2_identity_revisions ar on ar.version=b.assignment_version
    join public.staffs s on (s.organization_id,s.id)=(c.organization_id,ar.legacy_staff_id)
    where b.version=c.binding_version and s.deleted_at is null and s.archived_at is null;
  if label is null or char_length(label) not between 1 and 100 or label ~ '[[:cntrl:]]'
    or private.attendance_v2_month_close_grants(c) is distinct from auth_pin
    or pg_catalog.clock_timestamp()>=c.expires_at then return '{"status":"held"}'::jsonb; end if;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('day',d->'day','state',d->'state',
    'confirmedWorkedSeconds',d->'confirmedWorkedSeconds') order by ord) into display_days
    from pg_catalog.jsonb_array_elements(v->'days') with ordinality days(d,ord);
  return pg_catalog.jsonb_build_object('status',case when v->>'missingDays'='0' then 'ready' else 'incomplete' end,
    'caseId',c.case_id,'reviewId',c.review_id,'periodStart',c.period_start,'periodEndExclusive',finish,
    'workerLabel',label,'officeLabel',c.office_label,'expiresAt',c.expires_at,'days',display_days,
    'missingDays',v->'missingDays','confirmedWorkedSeconds',v->'confirmedWorkedSeconds',
    'candidateRevision',case when v->>'missingDays'='0' then
      private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(c.case_id,c.mode_version,h.head_version,auth_pin,v)) end,
    'canReauthenticateWithPassword',public.current_user_has_password());
exception when serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.attendance_v2_month_close_state(uuid,uuid,boolean)
  from public,anon,authenticated,service_role,mcp_import;
