-- #291 / Q13. A new set of approved V1 visits is not the same source
-- as the sealed set. Record at most one fully observed transition for
-- that seal. Never infer an observation from a difference of two hashes:
-- the reviewer might only have lost visibility of the same record.
-- No historical backfill, service-role writer, source details or new RPC.
create table private.attendance_v2_visit_source_changes (
  result_version bigint primary key references private.attendance_v2_month_close_artifacts(result_version),
  organization_id uuid not null,
  origin_revision bigint not null references private.attendance_v2_visit_duty_declarations(revision),
  declaration_revision bigint not null unique references private.attendance_v2_visit_duty_declarations(revision),
  return_revision bigint unique references private.attendance_v2_visit_duty_reviews(revision),
  observed_pin text not null check(observed_pin~'^[a-f0-9]{64}$'),
  check(origin_revision<result_version and result_version<declaration_revision),
  check(return_revision is null or declaration_revision<return_revision)
);
alter table private.attendance_v2_visit_source_changes enable row level security;
alter table private.attendance_v2_visit_source_changes force row level security;
revoke all on private.attendance_v2_visit_source_changes from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_visit_source_changes before update or delete or truncate
  on private.attendance_v2_visit_source_changes for each statement
  execute function private.attendance_v2_privilege_immutable();

-- #390 hashes the entire scope. A later office setting, even one
-- for a future period, also changes this hash. #411 cannot re-seal
-- across a change of selection or head. Never certify it as a V1 edit.
create function private.attendance_v2_visit_change_settings_match(p_day jsonb,p_selection jsonb)
returns boolean language sql immutable security invoker set search_path='' as $$
  select coalesce(p_selection->>'status'='configured' and p_selection->>'sourceSelection'='care_records'
    and pg_catalog.jsonb_typeof(p_day->'settingRevision')='number'
    and pg_catalog.jsonb_typeof(p_day->'settingHeadVersion')='number'
    and p_day->'settingRevision'=p_selection->'selectionRevision'
    and p_day->'settingHeadVersion'=p_selection->'headVersion',false)
$$;
revoke all on function private.attendance_v2_visit_change_settings_match(jsonb,jsonb)
  from public,anon,authenticated,service_role,mcp_import;

-- The original submission/return and its actor, request, session and audit
-- are atomic with this evidence. #391/#392 hold the employer lock, repeat
-- their live source and authorization checks after this trigger, and roll
-- back the entire operation on a mismatch. Reject a second change.
create function private.attendance_v2_record_visit_source_change()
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
  if not reviewing and (d.previous_id<>prior.declaration_id or d.source_pin=prior.source_pin) then return new; end if;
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
create trigger attendance_v2_record_visit_source_change after insert
  on private.attendance_v2_visit_duty_declarations for each row
  execute function private.attendance_v2_record_visit_source_change();
create trigger attendance_v2_record_visit_source_change after insert
  on private.attendance_v2_visit_duty_reviews for each row
  execute function private.attendance_v2_record_visit_source_change();

-- Recover the transition only from the exact original seal and the actual
-- observation event. Identity, timestamps and every historical grant are
-- additionally replayed in #630 before an indirect reseal is accepted.
create function private.attendance_v2_visit_observed_change(p_origin bigint,p_sealed_at timestamptz)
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
      and ((t.return_revision is null and d.previous_id=o.declaration_id and d.complete and d.source_pin=t.observed_pin)
        or (t.return_revision is not null and r.outcome='returned' and r.reason='source-changed'
          and d.source_pin=o.source_pin and r.source_pin=t.observed_pin))
$$;
revoke all on function private.attendance_v2_visit_observed_change(bigint,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

-- No receipt means the same original V1 pin must still match every
-- submission and decision. A receipt admits exactly its observed pin
-- from that specific revision onward. Never accept another raw change.
create or replace function private.attendance_v2_visit_correction_source_held(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_day date,p_mode bigint,
  p_binding bigint,p_observed boolean,p_source text
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare
  sealed jsonb; at_seal timestamptz;
  transition private.attendance_v2_visit_source_changes%rowtype;
  edge bigint;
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

  transition:=private.attendance_v2_visit_observed_change(origin.revision,at_seal);
  edge:=coalesce(transition.return_revision,transition.declaration_revision);

  return exists(
    select 1 from private.attendance_v2_visit_duty_declarations d
    left join private.attendance_v2_visit_duty_reviews r on r.declaration_id=d.declaration_id
    where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date)=
      (p_org,p_employer,p_office,p_worker,p_day) and d.revision>origin.revision
      and (not d.source_observed or coalesce(transition.observed_pin,origin.source_pin)<>p_source
        or d.source_pin is distinct from
           case when d.revision>=edge then transition.observed_pin else origin.source_pin end
        or (d.binding_version,d.mode_version,d.evidence_pins) is distinct from
           (p_binding,p_mode,origin.evidence_pins)
        or r.source_pin is distinct from
           case when r.revision>=edge then transition.observed_pin else origin.source_pin end
        or r.evidence_pins is distinct from d.evidence_pins
        or r.outcome is distinct from 'returned'
        or (case when r.revision=transition.return_revision then r.reason='source-changed'
             else r.reason in ('incomplete','classification-unclear') end) is not true)
  );
exception when data_exception then return true;
end $$;

-- Keep the complete predecessor, time and independence walk from #630.
-- Its caller still verifies all three historical grants at each step.
create or replace function private.attendance_v2_visit_return_chain(
  p_sealed bigint,p_current bigint,p_sealed_at timestamptz,p_at timestamptz
) returns bigint[] language plpgsql stable strict security invoker set search_path='' as $$
declare
  origin private.attendance_v2_visit_duty_declarations%rowtype;
  d private.attendance_v2_visit_duty_declarations%rowtype;
  r private.attendance_v2_visit_duty_reviews%rowtype;
  transition private.attendance_v2_visit_source_changes%rowtype;
  edge bigint;
  previous_id uuid; previous_review bigint; previous_at timestamptz;
  path bigint[]:=array[]::bigint[];
begin
  if p_sealed>=p_current or not pg_catalog.isfinite(p_sealed_at) or not pg_catalog.isfinite(p_at)
    or p_sealed_at>p_at then return null; end if;
  select x.* into origin from private.attendance_v2_visit_duty_declarations x where x.revision=p_sealed;
  if not found then return null; end if;
  transition:=private.attendance_v2_visit_observed_change(p_sealed,p_sealed_at);
  edge:=coalesce(transition.return_revision,transition.declaration_revision);
  if edge is not null and edge>=p_current then return null; end if;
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
    if d.revision in (p_sealed,p_current) then
      if not d.complete or r.outcome<>'confirmed' then return null; end if;
    elsif r.outcome<>'returned' or r.reason is null or
        (case when r.revision=transition.return_revision then r.reason<>'source-changed'
          else r.reason not in ('incomplete','classification-unclear') end) then
      return null;
    end if;
    previous_id:=d.declaration_id; previous_review:=r.revision; previous_at:=r.recorded_at;
    path:=pg_catalog.array_append(path,d.revision);
  end loop;
  if pg_catalog.cardinality(path)<3 or path[pg_catalog.cardinality(path)] is distinct from p_current then return null; end if;
  return path;
end $$;

revoke all on function private.attendance_v2_visit_correction_source_held(uuid,uuid,uuid,uuid,date,bigint,bigint,boolean,text),
  private.attendance_v2_visit_return_chain(bigint,bigint,timestamptz,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;
