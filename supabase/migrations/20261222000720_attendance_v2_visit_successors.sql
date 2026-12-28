-- #291 / #292. Admission before a multi-day reopen (#700) is per day.
-- Preserve the append-only observations, both unique event references,
-- FKs and FORCE RLS. Only the index for the primary key is replaced.
alter table private.attendance_v2_visit_source_changes
  drop constraint attendance_v2_visit_source_changes_pkey,
  add constraint attendance_v2_visit_source_changes_pkey primary key(result_version,origin_revision);

create or replace function private.attendance_v2_correction_waits_for_month(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_day date,p_mode bigint
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare
  seal bigint;
  reopened boolean; legacy boolean;
  first_day date;
  end_day date;
begin
  -- All callers already hold the employer lock (#262, #391, #600).
  -- The active close, manual events and visit declarations all allocate
  -- from attendance_v2_gate_version (CACHE 1, NO CYCLE) under that lock.
  -- Compare versions, never clocks, and start over after each new seal.
  select a.result_version,h.state='reopened',a.period_start,a.period_end_exclusive
    into seal,reopened,first_day,end_day
  from private.attendance_v2_close_heads h
  join private.attendance_v2_month_close_artifacts a
    on (a.result_version,a.organization_id,a.worker_id,a.period_start,a.period_end_exclusive)=
       (h.last_sealed_result_version,h.organization_id,h.staff_id,h.period_start,h.period_end_exclusive)
  where (h.organization_id,h.staff_id,h.close_kind)=(p_org,p_worker,'attendance')
    and (a.employer_id,a.office_id,a.mode_version)=(p_employer,p_office,p_mode)
    and a.period_start<=p_day and p_day<a.period_end_exclusive
    and (h.state='reopened' or (h.state='finalized'
      and (h.active_result_version,h.head_version)=(a.result_version,a.head_version)));
  if not found then return false; end if;
  if reopened then return true; end if;

  -- A #230 reservation still uses the single-day #260/#264 proof.
  -- Keep #670 for that seal. Otherwise a pending declaration holds
  -- only its own day. Check confirmed visits against the source below.
  legacy:=private.attendance_v2_reseal_legacy_reserved(seal) is not false;
  if not legacy then first_day:=p_day; end_day:=p_day+1; end if;
  if exists(
    select 1 from private.attendance_v2_visit_duty_declarations d
    left join private.attendance_v2_visit_duty_reviews r
      on (r.organization_id,r.declaration_id)=(d.organization_id,d.declaration_id)
    where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.mode_version)=
      (p_org,p_employer,p_office,p_worker,p_mode)
      and d.work_date>=first_day and d.work_date<end_day and d.revision>seal
      and (r.outcome is null or (legacy and (d.work_date<>p_day or r.outcome<>'returned')))
  ) then return true; end if;

  -- Pending manual requests already disallow same-day resubmission.
  -- Keep their review/withdrawal and a same-day remand resubmission open.
  -- A withdrawal frees the month only if no newer approval remains.
  return exists(
    select 1 from private.attendance_v2_manual_initial_submissions s
    cross join lateral (
      select e.action from private.attendance_v2_manual_revision_events e
      where e.initial_revision=s.revision and e.version>seal order by e.version desc limit 1
    ) tip
    where (s.organization_id,s.employer_id,s.office_id,s.worker_id,s.mode_version)=
      (p_org,p_employer,p_office,p_worker,p_mode)
      and s.work_date>=first_day and s.work_date<end_day
      and ((s.work_date<>p_day and tip.action in ('submit','remand'))
        or exists(select 1 from private.attendance_v2_manual_revision_events e
          where e.initial_revision=s.revision and e.version>seal and e.action='approve'))
  );
end $$;

-- The original submission/return and its actor, request, session and audit
-- are atomic with this evidence. #391/#392 hold the employer lock, repeat
-- their live source and authorization checks after this trigger, and roll
-- back the entire operation on a mismatch. Reject a second change.
create or replace function private.attendance_v2_record_visit_source_change()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
  d private.attendance_v2_visit_duty_declarations%rowtype;
  r private.attendance_v2_visit_duty_reviews%rowtype;
  prior private.attendance_v2_visit_duty_declarations%rowtype;
  authority jsonb; source jsonb; expected_pin text; seal bigint; sealed_day jsonb;
  reviewing boolean:=tg_relid='private.attendance_v2_visit_duty_reviews'::regclass;
begin
  if reviewing then
    select * into strict r from private.attendance_v2_visit_duty_reviews x where x.declaration_id=new.declaration_id;
    if r.reason is distinct from 'source-changed' then return new; end if;
  end if;
  select * into strict d from private.attendance_v2_visit_duty_declarations x where x.declaration_id=new.declaration_id;
  if d.previous_id is null then return new; end if;
  select a.result_version,a.days->(d.work_date-a.period_start) into seal,sealed_day
    from private.attendance_v2_month_close_artifacts a
    join private.attendance_v2_close_heads h
      on (h.active_result_version,h.last_sealed_result_version,h.head_version,h.organization_id,h.staff_id,
          h.period_start,h.period_end_exclusive)=
         (a.result_version,a.result_version,a.head_version,a.organization_id,a.worker_id,
          a.period_start,a.period_end_exclusive)
    where (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.mode_version)=
      (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.mode_version)
      and h.close_kind='attendance' and h.state='finalized'
      and d.work_date>=a.period_start and d.work_date<a.period_end_exclusive;
  if not found then return new; end if;
  select x.* into strict prior from private.attendance_v2_visit_duty_declarations x
    where x.revision=(sealed_day->>'sourceRevision')::bigint;
  -- The first new source may appear on a later submission. If a
  -- declaration or review already observed that exact source for this
  -- day, the BEFORE guard has verified the chain. Never mint it twice.
  if not reviewing and (d.source_pin=prior.source_pin or exists(
    select 1 from private.attendance_v2_visit_source_changes t
    where (t.result_version,t.origin_revision,t.organization_id,t.observed_pin)=
          (seal,prior.revision,d.organization_id,d.source_pin)
  )) then return new; end if;
  if (prior.organization_id,prior.employer_id,prior.office_id,prior.worker_id,prior.work_date,
      prior.mode_version,prior.actor_id,prior.binding_version,prior.evidence_pins) is distinct from
     (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,
      d.mode_version,d.actor_id,d.binding_version,d.evidence_pins)
    or not d.source_observed or not prior.source_observed or d.revision<=seal
  then raise check_violation; end if;

  if reviewing then
    if r.outcome<>'returned' or r.actor_id is distinct from auth.uid()
      or d.source_pin<>prior.source_pin or r.source_pin=d.source_pin
    then raise check_violation; end if;
    authority:=private.attendance_v2_visit_duty_authority(
      d.organization_id,d.work_date,'attendance-visit-duty-confirm',r.confirm_grant_version,true);
    expected_pin:=r.source_pin;
  else
    if d.actor_id is distinct from auth.uid() then raise check_violation; end if;
    authority:=private.attendance_v2_visit_duty_authority(
      d.organization_id,d.work_date,'attendance-visit-duty-submit-own',d.submit_grant_version,true);
    expected_pin:=d.source_pin;
  end if;
  if authority is null or private.attendance_v2_visit_duty_matches(d,authority) is not true
    or (authority->>'binding')::bigint is distinct from d.binding_version
    or private.attendance_v2_visit_change_settings_match(sealed_day,authority->'scope'->'selection') is not true
    or (d.assignment_version,d.employment_version) is distinct from (prior.assignment_version,prior.employment_version)
  then raise check_violation; end if;
  source:=private.attendance_v2_visit_duty_source_snapshot(authority,d.work_date,pg_catalog.clock_timestamp());
  if source->>'status' is distinct from 'observed' or source->>'revisionPin' is distinct from expected_pin
    or (not reviewing and private.attendance_v2_visit_duty_eligible(
      private.attendance_v2_visit_duty_payload(d.duty_kind,d.intervals,d.complete),source) is not true)
  then raise check_violation; end if;
  insert into private.attendance_v2_visit_source_changes
    (result_version,organization_id,origin_revision,declaration_revision,return_revision,observed_pin)
    values(seal,d.organization_id,prior.revision,d.revision,r.revision,expected_pin);
  return new;
exception when no_data_found or too_many_rows then raise check_violation;
end $$;
revoke all on function private.attendance_v2_record_visit_source_change()
  from public,anon,authenticated,service_role,mcp_import;

-- Recover the transition only from the exact original seal and the actual
-- observation event. Identity, timestamps and every historical grant are
-- additionally replayed in #630 before an indirect reseal is accepted.
create or replace function private.attendance_v2_visit_observed_change(p_origin bigint,p_sealed_at timestamptz)
returns private.attendance_v2_visit_source_changes language sql stable strict security invoker set search_path='' as $$
  select t.* from private.attendance_v2_visit_source_changes t
    join private.attendance_v2_month_close_artifacts a on (a.result_version,a.organization_id)=(t.result_version,t.organization_id)
    join private.attendance_v2_visit_duty_declarations o on o.revision=t.origin_revision
    join private.attendance_v2_visit_duty_declarations d on d.revision=t.declaration_revision
    left join private.attendance_v2_visit_duty_reviews r
      on (r.declaration_id,r.revision,r.organization_id)=(d.declaration_id,t.return_revision,t.organization_id)
    where t.origin_revision=p_origin and a.sealed_at=p_sealed_at
      and (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.mode_version)=
          (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.mode_version)
      and (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.mode_version,o.work_date)=
          (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.mode_version,d.work_date)
      and o.work_date>=a.period_start and o.work_date<a.period_end_exclusive
      and a.days->(o.work_date-a.period_start)->>'sourceRevision'=o.revision::text
      and d.recorded_at>=a.sealed_at and o.source_observed and d.source_observed and o.source_pin<>t.observed_pin
      and ((t.return_revision is null and d.complete and d.source_pin=t.observed_pin
          and exists(select 1 from private.attendance_v2_visit_duty_declarations prev
            join private.attendance_v2_visit_duty_reviews pr on pr.declaration_id=prev.declaration_id
            where prev.declaration_id=d.previous_id and prev.revision>=o.revision and pr.revision<d.revision
              and prev.source_pin=o.source_pin and pr.source_pin=o.source_pin
              and (prev.organization_id,prev.employer_id,prev.office_id,prev.worker_id,prev.work_date)=
                  (o.organization_id,o.employer_id,o.office_id,o.worker_id,o.work_date)))
        or (t.return_revision is not null and r.outcome='returned' and r.reason='source-changed'
          and d.source_pin=o.source_pin and r.source_pin=t.observed_pin))
$$;
revoke all on function private.attendance_v2_visit_observed_change(bigint,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

-- Walk all day revisions, including pending ones, from the seal. With
-- p_next_source we are checking the prefix before another declaration.
-- With NULL we are checking the final indirect approval for #700.
create function private.attendance_v2_visit_successor_path(
  p_sealed bigint,p_current bigint,p_sealed_at timestamptz,p_at timestamptz,p_next_source text
) returns bigint[] language plpgsql stable security invoker set search_path='' as $$
declare
  origin private.attendance_v2_visit_duty_declarations%rowtype;
  d private.attendance_v2_visit_duty_declarations%rowtype;
  r private.attendance_v2_visit_duty_reviews%rowtype;
  transition private.attendance_v2_visit_source_changes%rowtype;
  edge bigint;
  previous_id uuid; previous_review bigint; previous_at timestamptz;
  path bigint[]:=array[]::bigint[];
begin
  if p_sealed is null or p_current is null or p_sealed_at is null or p_at is null
    or p_sealed>=p_current or not pg_catalog.isfinite(p_sealed_at) or not pg_catalog.isfinite(p_at)
    or p_sealed_at>p_at then return null; end if;
  select x.* into origin from private.attendance_v2_visit_duty_declarations x where x.revision=p_sealed;
  if not found then return null; end if;
  transition:=private.attendance_v2_visit_observed_change(p_sealed,p_sealed_at);
  edge:=coalesce(transition.return_revision,transition.declaration_revision);
  if edge is not null and (transition.declaration_revision>p_current
    or (p_next_source is not null and transition.observed_pin is distinct from p_next_source))
  then return null; end if;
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
          origin.employment_version,origin.evidence_pins,
          case when d.revision>=edge then transition.observed_pin else origin.source_pin end)
      or (r.organization_id,r.evidence_pins,r.source_pin) is distinct from
         (d.organization_id,d.evidence_pins,
          case when r.revision>=edge then transition.observed_pin else origin.source_pin end)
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
    if d.revision=p_sealed or (p_next_source is null and d.revision=p_current) then
      if not d.complete or r.outcome<>'confirmed' then return null; end if;
    elsif r.outcome='confirmed' then
      -- Only one approval may intervene. It must immediately precede
      -- the first declaration observing a changed source. Before INSERT
      -- this must be the current tip, still on the original source.
      if not d.complete or not (
        (p_next_source is not null and d.revision=p_current and edge is null and p_next_source<>origin.source_pin)
        or (transition.return_revision is null and exists(
          select 1 from private.attendance_v2_visit_duty_declarations n
          where n.revision=transition.declaration_revision and n.previous_id=d.declaration_id))
      ) then return null; end if;
    elsif r.outcome<>'returned' or r.reason is null or
        (case when r.revision=transition.return_revision then r.reason<>'source-changed'
          else r.reason not in ('incomplete','classification-unclear') end) then
      return null;
    end if;
    previous_id:=d.declaration_id; previous_review:=r.revision; previous_at:=r.recorded_at;
    path:=pg_catalog.array_append(path,d.revision);
  end loop;
  if pg_catalog.cardinality(path)<(case when p_next_source is null then 3 else 2 end)
    or path[pg_catalog.cardinality(path)] is distinct from p_current then return null; end if;
  return path;
end $$;

-- A structurally complete path grants nothing. Replay each of the three
-- exact protected grants on each version at the corresponding action time,
-- including returned drafts. Later revocation does not rewrite that history.
create function private.attendance_v2_visit_successor_grants(path bigint[])
returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
  if path is null or pg_catalog.cardinality(path)<2 then return false; end if;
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

create or replace function private.attendance_v2_visit_return_chain(
  p_sealed bigint,p_current bigint,p_sealed_at timestamptz,p_at timestamptz
) returns bigint[] language sql stable strict security invoker set search_path='' as $$
  select private.attendance_v2_visit_successor_path(p_sealed,p_current,p_sealed_at,p_at,null)
$$;

create or replace function private.attendance_v2_visit_returned_reseal_matches(
  p_sealed bigint,p_current bigint,p_sealed_at timestamptz,p_at timestamptz
) returns boolean language sql stable security invoker set search_path='' as $$
  select private.attendance_v2_visit_successor_grants(
    private.attendance_v2_visit_return_chain(p_sealed,p_current,p_sealed_at,p_at))
$$;

-- Same predicate for the worker's read and BEFORE INSERT (#675).
-- A new pin never grants admission on its own. For an indirect change
-- require a valid historical prefix and let #690's AFTER trigger prove
-- the live observation. The final approval and grants are replayed again.
create or replace function private.attendance_v2_visit_correction_source_held(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_day date,p_mode bigint,
  p_binding bigint,p_observed boolean,p_source text
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
  sealed jsonb; at_seal timestamptz;
  latest bigint; path bigint[];
  origin private.attendance_v2_visit_duty_declarations%rowtype;
begin
  select a.days->(p_day-a.period_start),a.sealed_at into sealed,at_seal
    from private.attendance_v2_month_close_artifacts a
    join private.attendance_v2_close_heads h
      on (h.active_result_version,h.last_sealed_result_version,h.head_version,h.organization_id,h.staff_id,
          h.period_start,h.period_end_exclusive)=
         (a.result_version,a.result_version,a.head_version,a.organization_id,a.worker_id,
          a.period_start,a.period_end_exclusive)
    where (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.mode_version)=
      (p_org,p_employer,p_office,p_worker,p_mode)
      and h.close_kind='attendance' and h.state='finalized'
      and p_day>=a.period_start and p_day<a.period_end_exclusive;
  if not found then return false; end if;
  if p_observed is not true or p_source is null
    or sealed->>'day' is distinct from p_day::text or sealed->>'sourceKind' is distinct from 'visit-duty'
    or pg_catalog.jsonb_typeof(sealed->'settingHeadVersion') is distinct from 'number'
    or exists(select 1 from private.attendance_v2_office_source_revisions s
      where (s.organization_id,s.employer_id,s.office_id)=(p_org,p_employer,p_office)
        and s.revision>(sealed->>'settingHeadVersion')::bigint)
  then return true; end if;

  select d.* into origin from private.attendance_v2_visit_duty_declarations d
    join private.attendance_v2_visit_duty_reviews r on r.declaration_id=d.declaration_id
    where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version,d.binding_version)=
      (p_org,p_employer,p_office,p_worker,p_day,p_mode,p_binding)
      and d.revision=(sealed->>'sourceRevision')::bigint and r.revision=(sealed->>'approvedRevision')::bigint
      and d.source_observed and r.outcome='confirmed' and r.source_pin=d.source_pin;
  if not found then return true; end if;

  select max(d.revision) into latest from private.attendance_v2_visit_duty_declarations d
    where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date)=
      (p_org,p_employer,p_office,p_worker,p_day);
  if latest=origin.revision then return false; end if;
  path:=private.attendance_v2_visit_successor_path(
    origin.revision,latest,at_seal,pg_catalog.clock_timestamp(),p_source);
  if path is null then return true; end if;
  return p_source<>origin.source_pin and not private.attendance_v2_visit_successor_grants(path);
exception when data_exception then return true;
end $$;

revoke all on function private.attendance_v2_correction_waits_for_month(uuid,uuid,uuid,uuid,date,bigint),
  private.attendance_v2_visit_correction_source_held(uuid,uuid,uuid,uuid,date,bigint,bigint,boolean,text),
  private.attendance_v2_visit_successor_path(bigint,bigint,timestamptz,timestamptz,text),
  private.attendance_v2_visit_successor_grants(bigint[]),
  private.attendance_v2_visit_return_chain(bigint,bigint,timestamptz,timestamptz),
  private.attendance_v2_visit_returned_reseal_matches(bigint,bigint,timestamptz,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;
