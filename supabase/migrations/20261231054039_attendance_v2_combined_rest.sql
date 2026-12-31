-- #281 / #288 / #293. Validate each assigned office independently. Zero
-- seconds require explicit evidence for every contributing assignment.
-- Source versions, #288 disclosure decisions and sealed results are immutable.
alter table private.attendance_v2_multi_office_days
 drop constraint attendance_v2_multi_office_days_worked_seconds_check,
 add constraint attendance_v2_multi_office_days_worked_seconds_check check (
   worked_seconds between 0 and 86400 and (worked_seconds>0 or
    (jsonb_array_length(sources)>=2 and not jsonb_path_exists(sources,
      '$[*] ? (!exists(@.actual.explicitNonwork) || @.actual.explicitNonwork != true || !exists(@.actual.workedSeconds) || @.actual.workedSeconds != 0)'))));

-- Never infer rest from a missing submission. Re-use #220's live approval
-- (including the reviewer, source and absence of conflicting evidence), or
-- the specific #299 whole-day approval at this workplace. One approval at A
-- is never evidence that B was off. A pending or withdrawn day is held.
create function private.attendance_v2_multi_office_rest(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,p_day date,p_mode bigint,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 scope jsonb; legacy uuid; day_proof jsonb; receipt uuid; leave_day jsonb; choice jsonb;
 source_kind text; approval bigint;
begin
 scope:=private.attendance_v2_local_visit_scope(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode,p_at);
 legacy:=(scope->>'legacyStaff')::uuid;choice:=scope->'selection';
 if legacy is null or coalesce(choice->>'sourceSelection','') not in ('manual','care_records')
    or (choice->>'sourceSelection'='manual' and
        private.has_attendance_v2_manual_day_evidence(p_org,p_employer,p_office,p_worker,p_day,p_mode) is distinct from false)
    or (choice->>'sourceSelection'='care_records' and
        (private.attendance_v2_visit_duty_native_meta(p_org,legacy,p_day,p_at)->'refs' is distinct from '[]'::jsonb
        or exists(select from private.attendance_v2_manual_initial_submissions x
           where (x.organization_id,x.employer_id,x.worker_id,x.work_date)=(p_org,p_employer,p_worker,p_day))))
    or private.attendance_v2_internal_day(p_org,legacy,p_day,p_at) is distinct from '{}'::jsonb
    or exists(select from private.attendance_v2_visit_duty_declarations v
      where (v.organization_id,v.employer_id,v.worker_id,v.work_date)=(p_org,p_employer,p_worker,p_day))
    or exists(select from public.report_actual_staffs x join public.reports r on r.id=x.report_id
      where x.staff_id=legacy and r.deleted_at is null
       and (r.service_date=p_day or (r.start_at<((p_day+1)::timestamp at time zone 'Asia/Tokyo')
        and (p_day::timestamp at time zone 'Asia/Tokyo')<r.end_at))) then return null;end if;
 if exists(select from private.attendance_v2_nonwork_cases c join private.attendance_v2_nonwork_confirmations f using(case_id)
    where (c.organization_id,c.employer_id,c.worker_id,c.work_date)=(p_org,p_employer,p_worker,p_day)
      and not exists(select from private.attendance_v2_nonwork_withdrawals w where w.case_id=c.case_id)) then
   if choice->>'sourceSelection'<>'manual' then return null;end if;
   day_proof:=private.read_attendance_v2_confirmed_nonwork_day(p_org,p_employer,p_office,p_worker,p_day,p_mode);
   if (day_proof->'assignmentVersion',day_proof->'employmentVersion',day_proof->'settingRevision',day_proof->'settingHeadVersion')
     is distinct from (to_jsonb(p_assignment),to_jsonb(p_employment),choice->'selectionRevision',choice->'headVersion')
     then return null;end if;
   approval:=(day_proof->>'approvedRevision')::bigint;
   select f.case_id into strict receipt from private.attendance_v2_nonwork_confirmations f
    join private.attendance_v2_nonwork_cases c using(case_id)
    where f.revision=approval and (c.organization_id,c.employer_id,c.office_id,c.worker_id,c.work_date,c.mode_version)=
      (p_org,p_employer,p_office,p_worker,p_day,p_mode);
   source_kind:='nonwork';
 else
   leave_day:=private.attendance_v2_leave_seconds(p_org,p_employer,p_worker,p_day);
   if leave_day->'fullDay' is distinct from 'true'::jsonb or leave_day->>'source' is null then return null;end if;
   select m.basis into strict receipt from private.attendance_v2_workflow_cases c
    join private.attendance_v2_leave_movements m using(ticket)
    join private.attendance_v2_workflow_applied a on (a.ticket,a.approval)=(c.ticket,m.basis)
    where (c.organization_id,c.employer_id,c.worker_id,c.assignment_version,c.mode_version,c.effective_day,c.source_version)
     =(p_org,p_employer,p_worker,p_assignment,p_mode,p_day,(leave_day->>'source')::uuid) and not m.reversed;
   source_kind:='leave';
 end if;
 return jsonb_build_object('organization',p_org,'office',p_office,'binding',scope#>'{office,bindingVersion}',
   'mode',p_mode,'receipt',receipt,'origin',source_kind,
   'actual',jsonb_build_object('status','approved','workDate',p_day,'assignmentVersion',p_assignment,
    'employmentVersion',p_employment,'selectionRevision',choice->'selectionRevision','selectionHeadVersion',choice->'headVersion',
    'approvalVersion',approval,'nonworkKind',coalesce(day_proof->>'nonworkKind','confirmed-no-work'),
    'leaveSource',leave_day->'source','explicitNonwork',true,'intervals','[]'::jsonb,'workedSeconds',0));
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_multi_office_rest(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;

-- Use the same #289 authorization and historical confirmation for a
-- no-work declaration. The #290 claim gate still wraps this reader.
create or replace function private.attendance_v2_multi_visit_before_claim(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,p_day date,p_mode bigint,p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 d private.attendance_v2_visit_duty_declarations%rowtype;r private.attendance_v2_visit_duty_reviews%rowtype;
 meta jsonb;source jsonb;source_pin text;payload jsonb;v_intervals jsonb;evidence jsonb;p_scope jsonb;
 first_second bigint;stop_second bigint;worked_seconds integer;
begin
 p_scope:=private.attendance_v2_local_visit_scope(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode,p_at);
 if p_scope->'selection'->>'sourceSelection' is distinct from 'care_records' then return null;end if;
 select x.* into d from private.attendance_v2_visit_duty_declarations x where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date)=(p_org,p_employer,p_office,p_worker,p_day)
  order by x.revision desc limit 1;
 if not found or not d.source_observed or d.duty_kind not in ('work','no-work') or not d.complete or d.recorded_at>p_at
  or (d.subject_person_id,d.actor_id,d.mode_version,d.assignment_version,d.employment_version)
   is distinct from ((p_scope->>'person')::uuid,(p_scope->>'actor')::uuid,p_mode,p_assignment,p_employment)
  or d.evidence_pins is distinct from p_scope->'personPins'
  or exists(select 1 from private.attendance_v2_visit_duty_declarations x where (x.organization_id,x.employer_id,x.worker_id,x.work_date)=(p_org,p_employer,p_worker,p_day)
   and (x.organization_id,x.office_id,x.mode_version) is distinct from (p_org,p_office,p_mode)) then return null;end if;
 select x.* into r from private.attendance_v2_visit_duty_reviews x where x.declaration_id=d.declaration_id;
 if not found or r.outcome is distinct from 'confirmed' or r.organization_id is distinct from p_org or r.actor_id=d.actor_id or r.reviewer_person_id=d.subject_person_id
  or r.source_pin is distinct from d.source_pin or r.evidence_pins is distinct from d.evidence_pins or r.recorded_at<d.recorded_at or r.recorded_at>p_at
  or not exists(select 1 from private.attendance_v2_privilege_events x where (x.version,x.binding_version)=(d.submit_grant_version,d.binding_version))
  or not private.attendance_v2_visit_duty_historical_grant(d.view_grant_version,p_org,p_employer,p_office,p_worker,d.subject_person_id,d.actor_id,d.subject_person_id,
    p_mode,p_assignment,p_employment,p_day,'attendance-visit-duty-view-own','own',d.recorded_at)
  or not private.attendance_v2_visit_duty_historical_grant(d.submit_grant_version,p_org,p_employer,p_office,p_worker,d.subject_person_id,d.actor_id,d.subject_person_id,
    p_mode,p_assignment,p_employment,p_day,'attendance-visit-duty-submit-own','own',d.recorded_at)
  or not private.attendance_v2_visit_duty_historical_grant(r.confirm_grant_version,p_org,p_employer,p_office,p_worker,d.subject_person_id,r.actor_id,r.reviewer_person_id,
    p_mode,p_assignment,p_employment,p_day,'attendance-visit-duty-confirm','other',r.recorded_at) then return null;end if;
 if d.revision not between 1 and 9007199254740991 or r.revision not between 1 and 9007199254740991 then return null;end if;
 -- Current source meta only, no visible/raw V1 report result. The immutable
 -- declaration and review were each authorized V1 #212 snapshots with ALL
 -- metadata refs observed. Matching this exact privately computed digest
 -- proves same source, including new/deleted/changed report/assignment rows.
 meta:=private.attendance_v2_visit_duty_native_meta(p_org,(p_scope->>'legacyStaff')::uuid,p_day,p_at);
 if meta is null then return null;end if;
 source_pin:=private.attendance_v2_visit_duty_source_pin(p_org,p_employer,p_office,p_worker,p_mode,p_day,p_scope,'observed',meta->'fingerprint');
 if source_pin is distinct from d.source_pin then return null;end if;
 first_second:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;stop_second:=first_second+86400;
 if exists(select 1 from pg_catalog.jsonb_array_elements(meta->'refs') x(v) where v->>'reportId' is null or v->>'sourceRevisionId' is null or v->>'approvalBearingRevisionId' is null
  or (v->>'startSecond')::bigint<first_second or (v->>'endSecond')::bigint>stop_second or (v->>'endSecond')::bigint<=(v->>'startSecond')::bigint) then return null;end if;
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('startSecond',(v->>'startSecond')::bigint-first_second,'endSecond',(v->>'endSecond')::bigint-first_second)
  order by (v->>'startSecond')::bigint,(v->>'endSecond')::bigint),'[]'::jsonb) into v_intervals from pg_catalog.jsonb_array_elements(meta->'refs') v;
 source:=pg_catalog.jsonb_build_object('status','observed','revisionPin',source_pin,'intervals',v_intervals);
 payload:=private.attendance_v2_visit_duty_payload(d.duty_kind,d.intervals,d.complete);
 if private.attendance_v2_visit_duty_eligible(payload,source) is not true then return null;end if;
 if d.duty_kind='no-work' then
   if d.intervals is distinct from '[]'::jsonb or meta->'refs' is distinct from '[]'::jsonb
     or private.attendance_v2_internal_day(p_org,(p_scope->>'legacyStaff')::uuid,p_day,p_at)
       is distinct from '{}'::jsonb then return null;end if;
   return jsonb_build_object('organization',p_org,'office',p_office,'binding',p_scope->'office'->'bindingVersion',
    'mode',p_mode,'receipt',d.declaration_id,'origin','care_records','review',r.review_id,'sourcePin',d.source_pin,
    'actual',jsonb_build_object('status','approved','workDate',p_day,'assignmentVersion',p_assignment,
     'employmentVersion',p_employment,'selectionRevision',p_scope->'selection'->'selectionRevision',
     'selectionHeadVersion',p_scope->'selection'->'headVersion','sourceRevision',d.revision,'approvalVersion',r.revision,
     'explicitNonwork',true,'nonworkKind','confirmed-visit-duty-no-work','intervals','[]'::jsonb,'workedSeconds',0));
 end if;
 select jsonb_agg(jsonb_build_object('kind',v->>'kind','startSecond',first_second+(v->>'startSecond')::integer,
     'endSecond',first_second+(v->>'endSecond')::integer) order by i)
 into evidence from jsonb_array_elements(d.intervals) with ordinality x(v,i);
 worked_seconds:=private.attendance_v2_manual_initial_interval_seconds(p_day,evidence);
 if worked_seconds is null then return null;end if;
 return jsonb_build_object('organization',p_org,'office',p_office,'binding',p_scope->'office'->'bindingVersion',
   'mode',p_mode,'receipt',d.declaration_id,'origin','care_records','review',r.review_id,'sourcePin',d.source_pin,
   'actual',jsonb_build_object('status','approved','workDate',p_day,'assignmentVersion',p_assignment,
    'employmentVersion',p_employment,'selectionRevision',p_scope->'selection'->'selectionRevision',
    'selectionHeadVersion',p_scope->'selection'->'headVersion','sourceRevision',d.revision,
    'approvalVersion',r.revision,'intervals',evidence,'workedSeconds',worked_seconds));
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;

create or replace function private.attendance_v2_multi_office_sources(
 p_org uuid,p_employer uuid,p_worker uuid,p_day date
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 v record; office_visit jsonb; rests int:=0;
 a record; d private.attendance_v2_manual_initial_submissions%rowtype;
 person record; office jsonb; selection jsonb; actual jsonb; rows_json jsonb:='[]'::jsonb;
 t timestamptz; n bigint; employment bigint; contract uuid; orgs uuid[]:='{}'::uuid[]; offices uuid[]:='{}'::uuid[];
begin
 if p_org is null or p_day is null or not pg_catalog.isfinite(p_day)
   or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if p_day >= (t at time zone 'Asia/Tokyo')::date then return null;end if;
 select x.version,x.entity_id into strict employment,contract
 from private.attendance_v2_identity_live_revisions(p_employer,p_worker,t) x
 where x.kind='employment' and x.staff_id=p_worker and x.effective_from<=p_day
   and (x.effective_until is null or x.effective_until>p_day);
 if exists(select from private.attendance_v2_nonwork_cases x join private.attendance_v2_nonwork_confirmations c using(case_id)
   where (x.employer_id,x.worker_id,x.work_date)=(p_employer,p_worker,p_day)
   and not exists(select from private.attendance_v2_nonwork_withdrawals w where w.case_id=x.case_id)
   and not exists(select from private.attendance_v2_identity_live_revisions(p_employer,p_worker,t) z
      where z.kind='assignment' and z.organization_id=x.organization_id and z.effective_from<=p_day
      and (z.effective_until is null or z.effective_until>p_day)))
   then return null;end if;
 for a in select x.* from private.attendance_v2_identity_live_revisions(p_employer,p_worker,t) x
  where x.kind='assignment' and x.staff_id=p_worker and x.effective_from<=p_day
    and (x.effective_until is null or x.effective_until>p_day) order by x.organization_id,x.version
 loop
  if a.employment_contract_id is distinct from contract or a.organization_id=any(orgs) then return null;end if;
  if exists(select from private.attendance_v2_nonwork_cases x join private.attendance_v2_nonwork_confirmations f using(case_id)
     where (x.organization_id,x.employer_id,x.worker_id,x.work_date)=(a.organization_id,p_employer,p_worker,p_day)
      and not exists(select from private.attendance_v2_nonwork_withdrawals w where w.case_id=x.case_id))
    or (not exists(select from private.attendance_v2_manual_initial_submissions s
      where (s.organization_id,s.employer_id,s.worker_id,s.work_date)=(a.organization_id,p_employer,p_worker,p_day))
     and not exists(select from private.attendance_v2_visit_duty_declarations q
      where (q.organization_id,q.employer_id,q.worker_id,q.work_date)=(a.organization_id,p_employer,p_worker,p_day))) then
   select h.state_version,(private.attendance_v2_office_source_scope(a.organization_id,p_employer,p_day,p_day+1)->>'officeId')::uuid as site
     into strict v from private.attendance_v2_office_controls h
     where h.organization_id=a.organization_id and h.mode='formal' for share;
   if v.site is null or v.site=any(offices) then return null;end if;
   office_visit:=private.attendance_v2_multi_office_rest(a.organization_id,p_employer,v.site,p_worker,a.version,
      employment,p_day,v.state_version,t);
   if office_visit is null then return null;end if;
   rows_json:=rows_json||jsonb_build_array(office_visit); rests:=rests+1;
   orgs:=array_append(orgs,a.organization_id);offices:=array_append(offices,v.site);
   continue;
  end if;
  if exists(select from private.attendance_v2_visit_duty_declarations q
    where (q.organization_id,q.employer_id,q.worker_id,q.work_date)=(a.organization_id,p_employer,p_worker,p_day)) then
   if exists(select from private.attendance_v2_manual_initial_submissions s
    where (s.organization_id,s.employer_id,s.worker_id,s.work_date)=(a.organization_id,p_employer,p_worker,p_day)) then return null;end if;
   select h.state_version,(private.attendance_v2_office_source_scope(a.organization_id,p_employer,p_day,p_day+1)->>'officeId')::uuid as site
   into strict v from private.attendance_v2_office_controls h
   where h.organization_id=a.organization_id and h.mode='formal' for share;
   if v.site is null or v.site=any(offices) then return null;end if;
   office_visit:=private.attendance_v2_multi_office_visit(a.organization_id,p_employer,v.site,p_worker,a.version,
     employment,p_day,v.state_version,t);
   if office_visit is null then return null;end if;
   rows_json:=rows_json||jsonb_build_array(office_visit);
   orgs:=array_append(orgs,a.organization_id);offices:=array_append(offices,v.site);
   continue;
  end if;
  select s.* into strict d from private.attendance_v2_manual_initial_submissions s
   join private.attendance_v2_office_controls c on (c.organization_id,c.state_version,c.mode)=(s.organization_id,s.mode_version,'formal')
   join public.staffs f on (f.organization_id,f.id,f.user_id)=(s.organization_id,s.legacy_staff_id,s.actor_id)
    and f.deleted_at is null and f.archived_at is null
   where (s.organization_id,s.employer_id,s.worker_id,s.work_date,s.legacy_staff_id)
    =(a.organization_id,p_employer,p_worker,p_day,a.legacy_staff_id) for share of c,f;
  if d.office_id=any(offices) or private.attendance_v2_ordinary_active_member(d.organization_id,d.actor_id,t) is not true then return null;end if;
  select * into strict person from private.attendance_v2_actual_source_person_day(d.organization_id,d.legacy_staff_id,d.actor_id,p_day,t);
  if (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint,(person.version_pins->>'employment')::bigint)
    is distinct from (p_employer,p_worker,a.version,employment)
    or d.person_pins-'authorizationDate' is distinct from person.version_pins-'authorizationDate' then return null;end if;
  office:=private.attendance_v2_office_source_scope(d.organization_id,p_employer,p_day,p_day+1);
  if (office->>'officeId',(office->>'bindingVersion')::bigint) is distinct from (d.office_id::text,d.office_binding_version) then return null;end if;
  selection:=private.resolve_attendance_v2_office_source_selection(d.organization_id,p_employer,d.office_id,p_day,p_day+1,d.mode_version);
  if (selection->>'status',selection->>'sourceSelection',(selection->>'selectionRevision')::bigint,(selection->>'headVersion')::bigint)
    is distinct from ('configured','manual',d.selection_revision,d.selection_head_version) then return null;end if;
  actual:=private.read_attendance_v2_approved_manual_day(d.organization_id,p_employer,d.office_id,p_worker,p_day,d.mode_version);
  if private.attendance_v2_month_close_work_day(p_day,actual,a.version,employment) is null
    or actual->'selectionRevision' is distinct from selection->'selectionRevision'
    or actual->'selectionHeadVersion' is distinct from selection->'headVersion' then return null;end if;
  rows_json:=rows_json||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'organization',d.organization_id,'office',d.office_id,'binding',d.office_binding_version,
    'mode',d.mode_version,'receipt',d.receipt_id,'actual',actual));
  orgs:=array_append(orgs,d.organization_id); offices:=array_append(offices,d.office_id);
 end loop;
 select count(*) into n from private.attendance_v2_manual_initial_submissions s
  where (s.employer_id,s.worker_id,s.work_date)=(p_employer,p_worker,p_day);
 n:=n+(select count(distinct q.organization_id) from private.attendance_v2_visit_duty_declarations q
   where (q.employer_id,q.worker_id,q.work_date)=(p_employer,p_worker,p_day));
 n:=n+rests;
 if n<2 or n<>cardinality(orgs) or not (p_org=any(orgs)) then return null;end if;
 return rows_json;
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;

create or replace function private.attendance_v2_multi_office_seconds(p_day date,p_rows jsonb)
returns integer language plpgsql stable strict security invoker set search_path='' as $$
declare x jsonb; a jsonb; seconds integer; day_start bigint; seen uuid[]:='{}'::uuid[]; office uuid; receipts uuid[]:='{}'::uuid[];
begin
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)<2 then return null;end if;
 day_start:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;
 for x in select value from jsonb_array_elements(p_rows) loop
  a:=x->'actual'; office:=(x->>'office')::uuid;
  if jsonb_typeof(a->'intervals') is distinct from 'array' or office is null or office=any(seen) or (x->>'receipt')::uuid is null or (x->>'receipt')::uuid=any(receipts)
   then return null;end if;
  if a->'explicitNonwork'='true'::jsonb then
    if not coalesce(a->>'status'='approved' and a->'workDate'=to_jsonb(p_day)
      and a->'workedSeconds'='0'::jsonb and a->'intervals'='[]'::jsonb
      and (a->>'assignmentVersion')::bigint>0 and (a->>'employmentVersion')::bigint>0
      and (a->>'selectionRevision')::bigint>0 and (a->>'selectionHeadVersion')::bigint>0
      and case x->>'origin'
       when 'leave' then (a->>'leaveSource')::uuid is not null and a->>'nonworkKind'='confirmed-no-work'
       when 'nonwork' then (a->>'approvalVersion')::bigint>0 and a->>'nonworkKind' in ('confirmed-holiday','confirmed-no-work')
       when 'care_records' then (a->>'approvalVersion')::bigint>0 and (a->>'sourceRevision')::bigint>0
        and (x->>'review')::uuid is not null and x->>'sourcePin'~'^[a-f0-9]{64}$'
        and a->>'nonworkKind'='confirmed-visit-duty-no-work'
       else false end,false) then return null;end if;
  elsif private.attendance_v2_month_close_work_day(p_day,a,(a->>'assignmentVersion')::bigint,(a->>'employmentVersion')::bigint) is null
   or (a->>'approvalVersion')::bigint<=0 or (a->>'sourceRevision')::bigint<=0
   or private.attendance_v2_manual_initial_interval_seconds(p_day,a->'intervals') is distinct from (a->>'workedSeconds')::integer
   or (a->'intervals'->0->>'startSecond')::bigint<=day_start
   or (a->'intervals'->-1->>'endSecond')::bigint>=day_start+86400 then return null;end if;
  seen:=array_append(seen,office); receipts:=array_append(receipts,(x->>'receipt')::uuid);
 end loop;
 with merged as (
   select range_agg(int8range((i->>'startSecond')::bigint,(i->>'endSecond')::bigint,'[)')) as spans
   from jsonb_array_elements(p_rows) r cross join lateral jsonb_array_elements(r->'actual'->'intervals') i
   where i->>'kind'='work'
 ) select sum(upper(s)-lower(s)) into seconds from merged cross join lateral unnest(spans) s;
 if seconds is null and not exists(select from jsonb_array_elements(p_rows) r
   where r#>'{actual,explicitNonwork}' is distinct from 'true'::jsonb) then return 0;end if;
 return seconds;
exception when data_exception then return null;
end$$;

create or replace function private.attendance_v2_month_close_manifest(c private.attendance_v2_month_close_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 original jsonb; d date; row_value jsonb; facts jsonb; source jsonb; seal_at timestamptz;
 b private.attendance_v2_privilege_bindings; s private.attendance_v2_payroll_source_offers;
 authz private.attendance_v2_combined_payroll; revision bigint; total bigint:=0; missing int:=0;
 entries jsonb:='[]'::jsonb; found_multi boolean:=false;
begin
 original:=private.attendance_v2_local_month_manifest(c);
 if original is null then return null;end if;
 select sealed_at into seal_at from private.attendance_v2_month_close_artifacts where case_id=c.case_id;
 -- Preserve exact historical artifacts. Additional pay authority is never
 -- attached to a previously closed month by substituting newer information.
 if seal_at is not null and not exists(select from private.attendance_v2_month_close_artifacts x,
    jsonb_array_elements(x.days) y where x.case_id=c.case_id and y?'employerPin') then return original;end if;
 select * into strict b from private.attendance_v2_privilege_bindings where version=c.binding_version;
 select x.* into authz from private.attendance_v2_combined_payroll x
   join private.attendance_v2_statement_terms t using(mandate_id,organization_id)
   join private.attendance_v2_payroll_source_offers p on p.offer_id=t.source_id
   where (x.organization_id,p.employer_id,p.office_id,p.staff_id,p.mode_version)=
      (c.organization_id,c.employer_id,c.office_id,c.worker_id,c.mode_version)
    and x.scope_from<c.period_start+interval '1 month' and x.scope_until>c.period_start
    and not exists(select from private.attendance_v2_combined_withdrawals w where w.mandate_id=x.mandate_id)
    and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=x.mandate_id)
   order by x.approved_at desc limit 1;
 if not found then return original;end if;
 select p.* into strict s from private.attendance_v2_statement_terms t
    join private.attendance_v2_payroll_source_offers p on p.offer_id=t.source_id
    where t.mandate_id=authz.mandate_id;
 for row_value in select x from jsonb_array_elements(original->'days') with ordinality a(x,i) order by i loop
  d:=(row_value->>'day')::date;
  if exists(select from private.attendance_v2_identity_live_revisions(c.employer_id,c.worker_id,clock_timestamp()) a
    where a.kind='assignment' and a.version<>b.assignment_version and a.effective_from<=d
      and (a.effective_until is null or a.effective_until>d)) then
    found_multi:=true;
    facts:=private.attendance_v2_combined_day(s,authz,d);
    revision:=(facts->>'version')::bigint;
    source:=facts->'local';
    if facts->>'pin' is null then row_value:=null;
    else
     if source#>'{actual,explicitNonwork}'='true'::jsonb then
       -- #299 has a UUID approval. Preserve that approval in the private
       -- versioned source; its #288 revision is the numeric seal reference.
       row_value:=jsonb_build_object('day',d,'state','confirmed-nonwork',
         'approvedRevision',case when source->>'origin'='leave' then facts->'version'
            else source#>'{actual,approvalVersion}' end,
         'settingRevision',source#>'{actual,selectionRevision}','settingHeadVersion',source#>'{actual,selectionHeadVersion}',
         'assignmentVersion',b.assignment_version,'employmentVersion',b.employment_version,
         'confirmedWorkedSeconds',0,'nonworkKind',source#>'{actual,nonworkKind}');
       if source->>'origin'='care_records' then
         row_value:=row_value||jsonb_build_object('sourceRevision',source#>'{actual,sourceRevision}');
       end if;
     else
       row_value:=private.attendance_v2_month_close_work_day(d,source->'actual',b.assignment_version,b.employment_version);
     end if;
     if source->>'origin'='care_records' then
       row_value:=row_value||jsonb_build_object('sourceKind','visit-duty','sourcePin',source->'sourcePin');
     end if;
     row_value:=row_value||jsonb_build_object('employerPin',coalesce(facts->'elapsedPin',facts->'pin'),
       'employerVersion',revision,'mandate',authz.mandate_id);
    end if;
  end if;
  if row_value->>'confirmedWorkedSeconds' is null then
    missing:=missing+1;row_value:=jsonb_build_object('day',d,'state','unconfirmed');
  else total:=total+(row_value->>'confirmedWorkedSeconds')::int;end if;
  entries:=entries||jsonb_build_array(row_value);
 end loop;
 if not found_multi then return original;end if;
 return jsonb_build_object('days',entries,'missingDays',missing,
   'confirmedWorkedSeconds',case when missing=0 then total end);
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;

create or replace function private.attendance_v2_combined_intervals(facts jsonb,d date)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare
 ranges int8multirange:=(facts->>'spans')::int8multirange; span int8range;
 start_of_day bigint:=extract(epoch from d::timestamp at time zone 'Asia/Tokyo')::bigint;
 first_second bigint; previous bigint; worked int:=0; evidence jsonb:='[]'::jsonb;
begin
 if facts->'allocationPending' is distinct from 'false'::jsonb or facts->>'pin' is null then return null;end if;
 if facts->'workedSeconds'='0'::jsonb and facts->'localSeconds'='0'::jsonb
   and facts#>'{local,actual,explicitNonwork}'='true'::jsonb and facts#>'{local,actual,workDate}'=to_jsonb(d)
   and facts->>'version' is not null and (ranges is null or isempty(ranges)) then
   return jsonb_build_object('workDate',d,'sourcePin',facts->'pin','employerVersion',facts->'version',
    'sourceKind',case when facts#>>'{local,origin}'='care_records' then 'visit-duty-nonwork' else 'confirmed-nonwork' end,
    'explicitNonwork',true,'workedSeconds',0,'duties','[]'::jsonb);
 end if;
 if ranges is null then return null;end if;
 for span in select unnest(ranges) loop
   if lower(span)<=start_of_day or upper(span)>=start_of_day+86400 or lower_inf(span) or upper_inf(span)
      then return null;end if;
   if previous is not null then
     evidence:=evidence||jsonb_build_object('kind','between-duties','startSecond',previous,'endSecond',lower(span));
   end if;
   evidence:=evidence||jsonb_build_object('kind','confirmed-attendance','startSecond',lower(span),'endSecond',upper(span));
   first_second:=coalesce(first_second,lower(span));previous:=upper(span);
   worked:=worked+upper(span)-lower(span);
 end loop;
 if worked<=0 or worked is distinct from (facts->>'workedSeconds')::int or jsonb_array_length(evidence)>128 then return null;end if;
 return jsonb_build_object('workDate',d,'sourcePin',facts->'pin','employerVersion',facts->'version',
    'sourceKind',case when facts#>>'{local,origin}'='care_records' then 'visit-duty' else 'manual' end,
    'explicitNonwork',false,'workedSeconds',worked,'duties',jsonb_build_array(jsonb_build_object(
        'span',jsonb_build_object('startSecond',first_second,'endSecond',previous),'evidence',evidence)));
exception when data_exception then return null;
end$$;

-- Approval at the paying office is still necessary for leave pay. Never
-- offset the employee's verified work elsewhere with an absence. If a remote
-- interval intersects paid or unpaid absence, retain the sources and hold pay.
create function private.attendance_v2_combined_leave_clear(
 s private.attendance_v2_payroll_source_offers,d date,facts jsonb)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
 absence jsonb; excluded_time int8range; midnight bigint:=extract(epoch from d::timestamp at time zone 'Asia/Tokyo')::bigint;
begin
 absence:=private.attendance_v2_leave_seconds(s.organization_id,s.employer_id,s.staff_id,d);
 if absence is null then return false;end if;
 if absence->'source'='null'::jsonb then return true;end if;
 if absence->'payrollVersion' is distinct from to_jsonb(s.payroll_version) then return false;end if;
 if absence->'fullDay'='true'::jsonb then return facts->'workedSeconds'='0'::jsonb;end if;
 select int8range(midnight+60*case a.unit when 'hour' then a.start_minute when 'pm' then e.half_boundary else 0 end,
   midnight+60*case a.unit when 'hour' then a.end_minute when 'am' then e.half_boundary else 1440 end,'[)')
   into strict excluded_time from private.attendance_v2_workflow_cases c
   join private.attendance_v2_leave_applications a using(ticket)
   join private.attendance_v2_leave_entitlements e using(entitlement_id)
   where (c.organization_id,c.employer_id,c.worker_id,c.effective_day,c.source_version)=
     (s.organization_id,s.employer_id,s.staff_id,d,(absence->>'source')::uuid)
     and a.unit in ('hour','am','pm');
 return facts->'workedSeconds'='0'::jsonb or not (excluded_time && (facts->>'spans')::int8multirange);
exception when data_exception or no_data_found or too_many_rows then return false;
end$$;
revoke all on function private.attendance_v2_combined_leave_clear(private.attendance_v2_payroll_source_offers,date,jsonb)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_combined_card(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,ctx jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 id uuid:=(ctx->>'caseId')::uuid; org uuid:=s.organization_id;
 a private.attendance_v2_month_close_artifacts; authz private.attendance_v2_combined_payroll;
 grant_pin jsonb; external_grant jsonb; external_day jsonb; rules jsonb; cal jsonb; roster jsonb;
 b private.attendance_v2_privilege_bindings; bounds record; person uuid; legacy uuid; shift_pins jsonb;
 sealed jsonb; saved jsonb; row_value jsonb; day_key date; facts jsonb; total int:=0;
 actuals jsonb:='[]'::jsonb; other jsonb:='[]'::jsonb; local_days jsonb:='[]'::jsonb;
 frame jsonb; basis jsonb; money jsonb; approval jsonb; calendar_days jsonb; work_type text; duty jsonb; duty_rows jsonb; evidence_rows jsonb;
begin
 select * into authz from private.attendance_v2_combined_payroll x
   where x.mandate_id=t.mandate_id and x.organization_id=org for share;
 if not found then return public.read_attendance_v2_ordinary_payroll_candidate_case(org,id);end if;
 if (t.source_id,s.payroll_version,t.calculation) is distinct from (s.offer_id,authz.payroll_version,'ordinary')
   or clock_timestamp()>=authz.valid_until or not auth.uid()=any(t.actors)
   or exists(select from private.attendance_v2_combined_withdrawals where mandate_id=t.mandate_id)
   or ctx is distinct from private.attendance_v2_ordinary_payroll_candidate_context(org,id)
 then return null;end if;
 a:=private.attendance_v2_ordinary_calculation_sealed_case(org,id);
 if (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.mode_version,a.result_version)
    is distinct from (org,s.employer_id,s.office_id,s.staff_id,s.mode_version,(ctx->>'sealVersion')::bigint)
   then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings where version=s.binding_version;
 rules:=private.resolve_attendance_v2_ordinary_rule_version(org,s.employer_id,s.office_id,s.staff_id,
  b.assignment_version,b.employment_version,a.period_start,a.period_end_exclusive,s.mode_version,null);
 if rules->>'status' is distinct from 'resolved' or rules->>'regime' is distinct from 'ordinary' then return null;end if;
 select * into strict bounds from private.attendance_v2_period_bounds(a.period_start,a.period_start,
   (rules->>'weekStartsOn')::int,(rules#>>'{monthlyOvertimePeriod,startDay}')::int);
 if bounds.hi-bounds.lo not between 1 and 80 or bounds.hi>(clock_timestamp() at time zone 'Asia/Tokyo')::date
  or not exists(select from private.attendance_v2_identity_live_revisions(s.employer_id,s.staff_id,clock_timestamp()) r
   where r.kind='assignment' and r.version<>b.assignment_version and r.effective_from<bounds.hi
    and (r.effective_until is null or r.effective_until>bounds.lo))
 then return public.read_attendance_v2_ordinary_payroll_candidate_case(org,id);end if;
 grant_pin:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',bounds.lo,bounds.hi);
 external_grant:=private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',bounds.lo,bounds.hi);
 if grant_pin is null or external_grant is null
    or (grant_pin->>'assignmentVersion',grant_pin->>'employmentVersion')
      is distinct from (b.assignment_version::text,b.employment_version::text)
    or private.resolve_attendance_v2_ordinary_rule_version(org,s.employer_id,s.office_id,s.staff_id,
      b.assignment_version,b.employment_version,bounds.lo,bounds.hi,s.mode_version,(rules->>'ruleVersion')::bigint)
      is distinct from rules
    or exists(select from private.attendance_v2_identity_incident_state(s.employer_id,s.staff_id,bounds.lo,bounds.hi,clock_timestamp()) i where i.blocked)
 then return null;end if;
 sealed:=private.read_attendance_v2_confirmed_month_artifact(org,s.employer_id,s.office_id,s.staff_id,a.period_start,a.result_version);
 if sealed is null then return null;end if;
 select i.person_id,r.legacy_staff_id into strict person,legacy
    from private.attendance_v2_identity_revisions r join private.attendance_v2_identity_staff i
    on (i.employer_id,i.staff_id)=(r.employer_id,r.staff_id)
    where r.version=b.assignment_version and (r.organization_id,r.employer_id,r.staff_id)=(org,s.employer_id,s.staff_id);
 roster:=private.attendance_v2_complete_schedule_snapshot(org,s.employer_id,s.office_id,s.staff_id,
   person,b.assignment_version,b.employment_version,legacy,bounds.lo,bounds.hi,s.mode_version);
 cal:=private.resolve_attendance_v2_holiday_calendar(org,s.employer_id,s.office_id,s.staff_id,
   b.assignment_version,b.employment_version,bounds.lo,bounds.hi,s.mode_version,null);
 if cal->>'status' is distinct from 'approved' or cal->'ruleVersion' is distinct from rules->'ruleVersion'
   or roster->'versionPins' is null then return null;end if;
 select coalesce(jsonb_agg(x order by x->>'day'),'[]'::jsonb) into shift_pins
   from jsonb_array_elements(roster->'versionPins') x
   where exists(select from jsonb_array_elements(cal->'days') y
           where y->>'basis'='shift_designation' and y->'day'=x->'day');
 if cal->'scheduleApprovalPins' is distinct from shift_pins
  or jsonb_array_length(shift_pins)<>(select count(*) from jsonb_array_elements(cal->'days') y where y->>'basis'='shift_designation')
 then return null;end if;
 for day_key in select bounds.lo+i from generate_series(0,bounds.hi-bounds.lo-1) i loop
  saved:=null;facts:=null;
  if day_key>=a.period_start and day_key<a.period_end_exclusive then
   select x into strict saved from jsonb_array_elements(sealed->'days') x where x->'day'=to_jsonb(day_key);
  end if;
  if exists(select from private.attendance_v2_identity_live_revisions(s.employer_id,s.staff_id,clock_timestamp()) r
    where r.kind='assignment' and r.version<>b.assignment_version and r.effective_from<=day_key
    and (r.effective_until is null or r.effective_until>day_key)) then
    facts:=private.attendance_v2_combined_day(s,authz,day_key);
    row_value:=private.attendance_v2_combined_intervals(facts,day_key);
    if row_value is null or (saved is not null and
      ((saved->>'state'='confirmed-nonwork') is distinct from coalesce((facts#>>'{local,actual,explicitNonwork}')::boolean,false)))
      or (saved is not null and
      (saved->'employerPin',saved->'employerVersion',saved->'mandate',saved->'confirmedWorkedSeconds')
       is distinct from (coalesce(facts->'elapsedPin',facts->'pin'),facts->'version',to_jsonb(t.mandate_id),facts->'localSeconds'))
      or private.attendance_v2_combined_leave_clear(s,day_key,facts) is not true
    then return null;end if;
  else
    row_value:=private.read_attendance_v2_approved_actual_day(org,s.employer_id,s.office_id,s.staff_id,
      b.assignment_version,b.employment_version,day_key,s.mode_version);
    if row_value->>'status' is distinct from 'confirmed' or row_value->>'sourcePin' is null
       or (saved is not null and (saved->'confirmedWorkedSeconds',saved->'approvedRevision')
           is distinct from (row_value->'workedSeconds',row_value->'approvalRevision')) then return null;end if;
    work_type:=row_value->>'sourceKind';
    if work_type not in ('confirmed-nonwork','manual','visit-duty')
       or (work_type='manual' and saved is not null and (saved?'sourceKind' or saved->>'state' is distinct from 'work'
         or saved->'sourceRevision' is distinct from row_value->'sourceRevision'))
       or (work_type='visit-duty' and saved is not null and (saved->>'sourceKind' is distinct from 'visit-duty'
         or saved->'sourcePin' is distinct from row_value->'sourcePin')) then return null;end if;
    if work_type='confirmed-nonwork' and (saved?'sourceKind' or
       (row_value->'explicitNonwork'='true'::jsonb and private.resolve_attendance_v2_office_source_selection(
          org,s.employer_id,s.office_id,day_key,day_key+1,s.mode_version)->>'sourceSelection'='care_records'))
    then work_type:='visit-duty-nonwork';end if;
   duty_rows:='[]'::jsonb;
   for duty in select v from pg_catalog.jsonb_array_elements(row_value->'duties') x(v) loop
    select pg_catalog.jsonb_agg((x.v-'reference')||pg_catalog.jsonb_build_object('reference',
      private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(row_value->'sourcePin',x.v->'reference'))) order by x.i)
     into evidence_rows from pg_catalog.jsonb_array_elements(duty->'evidence') with ordinality x(v,i);
    duty_rows:=duty_rows||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
     'dutyId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(duty->'dutyId',row_value->'sourcePin')),
     'dutyVersion',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(duty->'dutyVersion',row_value->'sourcePin')),
     'span',duty->'span','evidence',evidence_rows));
   end loop;
    row_value:=jsonb_build_object('workDate',day_key,'workedSeconds',row_value->'workedSeconds','sourceKind',work_type,
      'sourcePin',row_value->'sourcePin','duties',duty_rows,'explicitNonwork',row_value->'explicitNonwork');
  end if;
  if saved is not null then
   total:=total+(row_value->>'workedSeconds')::int;
   local_days:=local_days||jsonb_build_array(row_value||jsonb_build_object('workedSeconds',saved->'confirmedWorkedSeconds',
     'explicitNonwork',coalesce(facts#>'{local,actual,explicitNonwork}',row_value->'explicitNonwork'),
     'sourceKind',case when facts#>'{local,actual,explicitNonwork}'='true'::jsonb then
       case when saved?'sourceKind' then 'visit-duty-nonwork' else 'confirmed-nonwork' end
       else row_value->>'sourceKind' end,
     'sourcePin',coalesce(facts#>'{local,sourcePin}',row_value->'sourcePin')));
  end if;
  actuals:=actuals||jsonb_build_array(row_value);
  external_day:=private.read_attendance_v2_external_work_confirmed_day(org,day_key,
      (external_grant->>'grantVersion')::bigint,(external_grant->>'bindingVersion')::bigint);
  if external_day->>'status' is distinct from 'confirmed-evidence' or external_day->'workDate' is distinct from to_jsonb(day_key)
   or external_day->>'kind' is distinct from 'no-external-work' or external_day->'intervals' is distinct from '[]'::jsonb
    then return null;end if;
  other:=other||jsonb_build_array(jsonb_build_object('workDate',day_key,'kind','no-external-work',
   'sourcePin',private.attendance_v2_month_close_hash(external_day)));
 end loop;
 -- Preserve the approval-time calendar including later compensatory rest
 -- (which does not move a statutory holiday).
  approval:=pg_catalog.jsonb_build_object(
    'employerId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(a.employer_id)),
    'workerId',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(a.employer_id,a.worker_id)),
    'calendarRevision',cal->'calendarVersionPin','ruleRevision',rules->>'ruleVersion',
    'scheduleRevision',roster->'scheduleRevision');
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('dateJst',x.v->'day','basis',x.v->'basis',
    'evidenceRef',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(cal->'calendarVersionPin',x.v->'day',x.v->'evidenceRef')),
    'statutoryHoliday',x.v->'statutoryHoliday','scheduledHoliday',x.v->'scheduledHoliday','publicHoliday',x.v->'publicHoliday',
    'officeHoliday',x.v->'officeHoliday','specialPremiumDay',x.v->'specialPremiumDay') order by x.i)
   into calendar_days from pg_catalog.jsonb_array_elements(cal->'days') with ordinality x(v,i);
 frame:=jsonb_build_object('caseId',id,'periodStart',a.period_start,'periodEndExclusive',a.period_end_exclusive,
    'sealVersion',a.result_version,'sealedWorkedSeconds',total,'mandate',t.mandate_id,
    'window',jsonb_build_object('startSecond',extract(epoch from bounds.lo::timestamp at time zone 'Asia/Tokyo')::bigint,
     'endSecond',extract(epoch from bounds.hi::timestamp at time zone 'Asia/Tokyo')::bigint),
    'actualDays',actuals,'externalDays',other,
   'rule',pg_catalog.jsonb_build_object('regime',rules->'regime','ruleVersion',rules->'ruleVersion','contextVersion',rules->'contextVersion',
    'weekStartsOn',rules->'weekStartsOn','dailyLimitSeconds',rules->'dailyLimitSeconds','weeklyLimitSeconds',rules->'weeklyLimitSeconds',
    'nightWindow',rules->'nightWindow','monthlyOvertimePeriod',rules->'monthlyOvertimePeriod',
    'crossWeekAllocation',rules->'crossWeekAllocation','payrollBoundaryAllocation',rules->'payrollBoundaryAllocation'),
    'calendar',jsonb_build_object('scope',approval,'state','approved','days',calendar_days,
      'adjustments',(select coalesce(jsonb_agg(jsonb_build_object('verification','trusted_adapter_verified','scope',approval,
       'kind',x->'kind','evidenceRef',private.attendance_v2_month_close_hash(x),'originalDateJst',x->'originalDay','replacementDateJst',x->'replacementDay',
       'originalDayRef',oa->'evidenceRef','replacementDayRef',ob->'evidenceRef',
       'decidedAtEpochMicroseconds',(extract(epoch from (x->>'decidedAt')::timestamptz)*1000000)::bigint::text,
       'originalDutyEndedAtEpochMicroseconds',(extract(epoch from (x->>'originalDutyEndedAt')::timestamptz)*1000000)::bigint::text)
        order by x->>'originalDay'),'[]'::jsonb)
       from jsonb_array_elements(cal->'adjustments') x
       join jsonb_array_elements(calendar_days) oa on oa->'dateJst'=x->'originalDay'
       join jsonb_array_elements(calendar_days) ob on ob->'dateJst'=x->'replacementDay')),
    'approvedBasis',private.attendance_v2_month_close_hash(jsonb_build_array(authz,cal->'versionPins',roster->'versionPins')));
 basis:=private.resolve_attendance_v2_payroll_ordinary_value(org,s.employer_id,s.office_id,s.staff_id,s.binding_version,
   s.payroll_version,s.contract_id,a.period_start,a.period_end_exclusive,null);
 if basis#>'{basis,closed}' is distinct from sealed or basis->'ruleVersion' is distinct from rules->'ruleVersion'
   or private.attendance_v2_payroll_evidence_matches_time_frame(sealed,frame||jsonb_build_object(
       'actualDays',local_days,'sealedWorkedSeconds',sealed->'confirmedWorkedSeconds'),basis->>'sourceFamily',
       basis->>'visitSealPin') is not true
   or jsonb_array_length(frame#>'{calendar,adjustments}') is distinct from jsonb_array_length(cal->'adjustments')
   or private.attendance_v2_complete_schedule_snapshot(org,s.employer_id,s.office_id,s.staff_id,person,b.assignment_version,
      b.employment_version,legacy,bounds.lo,bounds.hi,s.mode_version) is distinct from roster
   or private.resolve_attendance_v2_holiday_calendar(org,s.employer_id,s.office_id,s.staff_id,b.assignment_version,
      b.employment_version,bounds.lo,bounds.hi,s.mode_version,cal->'versionPins') is distinct from cal
   or private.attendance_v2_ordinary_calculation_grant(a,'attendance-ordinary-calculation-read',bounds.lo,bounds.hi) is distinct from grant_pin
   or private.attendance_v2_ordinary_calculation_grant(a,'attendance-external-work-view-confirmed',bounds.lo,bounds.hi) is distinct from external_grant
   or private.attendance_v2_ordinary_payroll_candidate_context(org,id) is distinct from ctx
   or clock_timestamp()>=authz.valid_until then return null;end if;
 money:=private.attendance_v2_verification_archived_money(basis);
 if money is null then return null;end if;
 return jsonb_build_object('status','ready','frame',frame,'money',money);
exception when data_exception or no_data_found or too_many_rows then return null;
end$$;

-- #220 names the employer signer and #509 has one issue per employer.
-- A secondary assignment can only use that same signer when the paying
-- office's mandate covers this precise worker/day, AND the signer has
-- both ordinary worker grants at the second site. This never changes
-- the general onboarding, settings or grant decision paths.
create function private.attendance_v2_nonwork_signer(
 c private.attendance_v2_nonwork_cases,stamp timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 home uuid; signer jsonb; assignment bigint; a private.attendance_v2_combined_payroll;
 views bigint; approvals bigint; b bigint; n int;
begin
 select organization_id into strict home from private.attendance_v2_identity_onboarding_issues
  where employer_id=c.employer_id;
 signer:=private.attendance_v2_office_grant_reviewer(home,c.employer_id,stamp);
 if home=c.organization_id or signer is null then return signer;end if;
 select version into strict assignment from private.attendance_v2_identity_live_revisions(c.employer_id,c.worker_id,stamp)
  where kind='assignment' and organization_id=c.organization_id and legacy_staff_id=c.legacy_staff_id
   and effective_from<=c.work_date and (effective_until is null or c.work_date<effective_until);
 select z.* into strict a from private.attendance_v2_combined_payroll z
   join private.attendance_v2_statement_terms t using(mandate_id,organization_id)
   join private.attendance_v2_payroll_source_offers p on p.offer_id=t.source_id
   where (z.organization_id,p.organization_id,p.employer_id,p.staff_id)=(home,home,c.employer_id,c.worker_id)
   and z.modes[array_position(z.assignments,assignment)]=c.mode_version
   and case when c.pin?'secondary' then z.mandate_id=(c.pin#>>'{secondary,mandate}')::uuid else true end
   and ((t.valid_until>stamp and private.attendance_v2_combined_designations(z,c.work_date,stamp))
      -- Withdrawal of a PAY mandate changes payable scope, not the
      -- fact the employee was off. Preserve the already verified day.
      -- The browser still requires a live mandate below.
      or exists(select from private.attendance_v2_nonwork_confirmations r
        where r.case_id=c.case_id and r.reviewer_actor_id=c.reviewer_actor_id
          and z.mandate_id=(c.pin#>>'{secondary,mandate}')::uuid
          and z.approved_at<=r.confirmed_at and r.confirmed_at<z.valid_until));
 select count(*),min(g.version) filter(where g.operation='attendance-view-detail'),
   min(g.version) filter(where g.operation='attendance-approve'),min(g.binding_version)
   into n,views,approvals,b
 from private.attendance_v2_privilege_events g
 join private.attendance_v2_privilege_bindings k on k.version=g.binding_version
 join private.attendance_v2_ordinary_approval_cases q on q.case_id=g.decision_id and q.action='issue'
 join private.attendance_v2_ordinary_approval_confirmations f on f.case_id=q.case_id and f.actor_id=q.reviewer_actor_id
 join private.attendance_v2_identity_staff w on (w.employer_id,w.staff_id)=(k.employer_id,k.staff_id)
 where (k.organization_id,k.employer_id,k.staff_id,k.office_id,k.binding_kind,k.assignment_version)
   =(c.organization_id,c.employer_id,c.worker_id,c.office_id,'worker',assignment)
   and (g.organization_id,g.employer_id,g.mode_version,g.holder_actor_id,g.holder_staff_id,g.relation,g.kind,g.subject_person_id)
   =(c.organization_id,c.employer_id,c.mode_version,(signer->>'actorId')::uuid,(signer->>'staffId')::uuid,'other','grant',w.person_id)
   and g.basis_version=a.designations[array_position(a.assignments,assignment)]
   and g.operation in ('attendance-view-detail','attendance-approve') and g.scope_from<=c.work_date and g.scope_until>c.work_date
   and k.valid_from<=c.work_date and c.work_date<k.valid_until
   and (private.attendance_v2_privilege_current_event(g.version,stamp)).version=g.version
   and private.attendance_v2_privilege_binding_is_current(k.version,stamp)
   and private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,
       g.holder_person_id,g.holder_account_version,g.holder_authority_version,g.holder_incident_version,stamp)
 having min(g.binding_version)=max(g.binding_version);
 if n is distinct from 2 or views is null or approvals is null then return null;end if;
 return signer||jsonb_build_object('secondary',jsonb_build_object('mandate',a.mandate_id,'binding',b,
    'viewGrantVersion',views,'approveGrantVersion',approvals));
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;
revoke all on function private.attendance_v2_nonwork_signer(private.attendance_v2_nonwork_cases,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_nonwork_document_pin(c private.attendance_v2_nonwork_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  t timestamptz; signer jsonb; settings jsonb; office jsonb; worker record;
  reviewer_source uuid; reviewer_assignment bigint; reviewer_staff uuid; signer_person uuid; worker_person uuid;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  if not found then return null; end if;
  perform 1 from public.organizations o where o.id=c.organization_id and o.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls x where (x.organization_id,x.state_version,x.mode)
    =(c.organization_id,c.mode_version,'formal') for share;
  if not found then return null; end if;
  reviewer_source:=private.attendance_v2_privilege_bootstrap_issuer_lock(
    (select organization_id from private.attendance_v2_identity_onboarding_issues where employer_id=c.employer_id),c.employer_id);
  if reviewer_source is null then return null; end if;
  perform 1 from auth.users u where u.id in (c.worker_actor_id,c.reviewer_actor_id,reviewer_source)
    order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=c.organization_id
    and m.user_id in (c.worker_actor_id,c.reviewer_actor_id) order by m.user_id for share;
  t:=pg_catalog.clock_timestamp();
  signer:=private.attendance_v2_nonwork_signer(c,t);
  signer_person:=(signer->'identity'->>'personId')::uuid;
  reviewer_staff:=(signer->>'staffId')::uuid;
  select s.person_id into worker_person from private.attendance_v2_identity_staff s
    where (s.employer_id,s.staff_id)=(c.employer_id,c.worker_id);
  if signer->>'actorId' is distinct from c.reviewer_actor_id::text or worker_person is null
    or signer_person is null or signer_person=worker_person then return null; end if;
  reviewer_assignment:=private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,
    reviewer_staff,c.reviewer_actor_id,t,false);
  select * into worker from private.attendance_v2_actual_source_person_day(
    c.organization_id,c.legacy_staff_id,c.worker_actor_id,c.work_date,t) w;
  if reviewer_assignment is null or not found
    or (worker.employer_id,worker.worker_id) is distinct from (c.employer_id,c.worker_id) then return null; end if;
  perform private.attendance_v2_privilege_bootstrap_lock_assignment_sources(c.organization_id,c.employer_id,
    reviewer_assignment,(worker.version_pins->>'assignment')::bigint);
  t:=pg_catalog.clock_timestamp();
  if c.work_date >= (t at time zone 'Asia/Tokyo')::date
    or (select count(*) from public.organization_members m where m.organization_id=c.organization_id
      and m.user_id in (c.worker_actor_id,c.reviewer_actor_id))<>2
    or (select count(*) from auth.users u where u.id in (c.worker_actor_id,c.reviewer_actor_id)
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=t))<>2
    or not exists(select 1 from public.staffs s where (s.organization_id,s.id,s.user_id)
      =(c.organization_id,c.legacy_staff_id,c.worker_actor_id) and s.deleted_at is null and s.archived_at is null)
    or private.attendance_v2_nonwork_signer(c,t) is distinct from signer
    or private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,reviewer_staff,
      c.reviewer_actor_id,t,false) is distinct from reviewer_assignment
  then return null; end if;
  select * into worker from private.attendance_v2_actual_source_person_day(
    c.organization_id,c.legacy_staff_id,c.worker_actor_id,c.work_date,t) w;
  if not found or (worker.employer_id,worker.worker_id) is distinct from (c.employer_id,c.worker_id) then return null; end if;
  office:=private.attendance_v2_office_source_scope(c.organization_id,c.employer_id,c.work_date,c.work_date+1);
  settings:=private.resolve_attendance_v2_office_source_selection(
    c.organization_id,c.employer_id,c.office_id,c.work_date,c.work_date+1,c.mode_version);
  if office->>'officeId' is distinct from c.office_id::text or settings->>'status' is distinct from 'configured'
    or settings->>'sourceSelection' is distinct from 'manual'
    or private.has_attendance_v2_manual_day_evidence(c.organization_id,c.employer_id,c.office_id,c.worker_id,c.work_date,c.mode_version)
      is distinct from false then return null; end if;
  return pg_catalog.jsonb_build_object('worker',worker.version_pins-'authorizationDate',
    'signer',(signer->'identity')-'authorizationDate','reviewerAssignment',reviewer_assignment,
    'officeBindingVersion',office->'bindingVersion','settingRevision',settings->'selectionRevision','settingHeadVersion',settings->'headVersion')||
    case when signer?'secondary' then jsonb_build_object('secondary',signer->'secondary') else '{}'::jsonb end;
end $$;

create or replace function private.record_attendance_v2_nonwork_case(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_legacy_staff uuid,p_actor uuid,
  p_day date,p_kind text,p_evidence uuid,p_fingerprint text,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare
  c private.attendance_v2_nonwork_cases%rowtype; t timestamptz; signer jsonb;
begin
  if p_org is null or p_employer is null or p_office is null or p_worker is null or p_legacy_staff is null or p_actor is null
    or p_day is null or p_day not between date '1000-01-01' and date '9999-12-30'
    or p_kind is null or p_kind not in ('confirmed-no-work','confirmed-holiday') or p_evidence is null
    or p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found then return null; end if;
  select x.state_version into c.mode_version from private.attendance_v2_office_controls x
    where (x.organization_id,x.mode)=(p_org,'formal');
  if c.mode_version is null then return null; end if;
  c.organization_id:=p_org; c.employer_id:=p_employer; c.office_id:=p_office; c.worker_id:=p_worker;
  c.legacy_staff_id:=p_legacy_staff; c.worker_actor_id:=p_actor; c.work_date:=p_day; c.kind:=p_kind;
  signer:=private.attendance_v2_nonwork_signer(c,pg_catalog.clock_timestamp());
  if signer is null then return null; end if;
  c.reviewer_actor_id:=(signer->>'actorId')::uuid;
  c.pin:=private.attendance_v2_nonwork_pin(c);
  t:=pg_catalog.clock_timestamp();
  if c.pin is null or p_expires is null or not pg_catalog.isfinite(p_expires)
    or p_expires<=t or p_expires>t+interval '30 minutes'
    or exists(select 1 from private.attendance_v2_nonwork_cases x join private.attendance_v2_nonwork_confirmations f using(case_id)
      where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version)
        =(p_org,p_employer,p_office,p_worker,p_day,c.mode_version)
      and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=x.case_id))
  then return null; end if;
  insert into private.attendance_v2_nonwork_cases(organization_id,employer_id,office_id,worker_id,legacy_staff_id,
    worker_actor_id,work_date,kind,evidence_id,evidence_fingerprint,reviewer_actor_id,pin,mode_version,recorded_by_role,recorded_at,expires_at)
    values(p_org,p_employer,p_office,p_worker,p_legacy_staff,p_actor,p_day,p_kind,p_evidence,p_fingerprint,
      c.reviewer_actor_id,c.pin,c.mode_version,session_user,t,p_expires) returning case_id into c.case_id;
  insert into public.audit_events(organization_id,action_type,resource_type,resource_id,outcome)
    values(p_org,'attendance_v2.nonwork.intake','attendance_v2_nonwork_case',c.case_id::text,'success');
  return c.case_id;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create or replace function private.attendance_v2_nonwork_case_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_nonwork_cases%rowtype; t timestamptz; person_label text; office_label text;
begin
  if not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  select * into c from private.attendance_v2_nonwork_cases q
    where (q.organization_id,q.case_id,q.reviewer_actor_id)=(p_org,p_case,auth.uid());
  if not found then return null; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return null; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls x where (x.organization_id,x.state_version,x.mode)
    =(p_org,c.mode_version,'formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
  -- A browser can belong to both organizations. Lock its actual selected
  -- workspace, without treating the selector as any business authority.
  perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org
    and p.deleted_at is null for share;
  if not found then return null; end if;
  if c.pin?'secondary' and not exists(select from private.attendance_v2_combined_payroll z
      where z.mandate_id=(c.pin#>>'{secondary,mandate}')::uuid
      and private.attendance_v2_combined_designations(z,c.work_date,clock_timestamp())) then return null;end if;
  if c.pin?'secondary' and private.attendance_v2_manual_review_grants(c.organization_id,c.employer_id,
      (c.pin#>>'{secondary,binding}')::bigint,c.work_date,c.mode_version)
       is distinct from ((c.pin->'secondary')-'mandate'-'binding') then return null;end if;
  if private.attendance_v2_nonwork_pin(c) is distinct from c.pin
    or exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=c.case_id)
  then return null; end if;
  t:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_privilege_session_at(t) then return null; end if;
  if exists(select 1 from private.attendance_v2_nonwork_confirmations f where (f.case_id,f.reviewer_actor_id)=(c.case_id,auth.uid()))
    then return '{"status":"confirmed"}'::jsonb; end if;
  -- The caller has already proved this ticket and holds the employer
  -- lock. Never reveal a different ticket, reviewer or confirmation.
  if t>=c.expires_at or private.attendance_v2_nonwork_day_confirmed(c) then return null; end if;
  select pg_catalog.btrim(s.name) into person_label from public.staffs s where s.id=c.legacy_staff_id;
  select d.office_label into office_label from private.attendance_v2_office_source_revisions r
    join private.attendance_v2_office_source_decisions d on d.decision_id=r.decision_id
    where (r.organization_id,r.employer_id,r.office_id,r.revision)
      =(c.organization_id,c.employer_id,c.office_id,(c.pin->>'settingRevision')::bigint);
  if c.expires_at<=pg_catalog.clock_timestamp()
    or person_label is null or char_length(person_label) not between 1 and 100 or person_label ~ '[[:cntrl:]]'
    or office_label is null then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','caseId',c.case_id,'reviewId',c.review_id,
    'workDate',c.work_date,'kind',c.kind,'workerLabel',person_label,'officeLabel',office_label,'expiresAt',c.expires_at,
    'canReauthenticateWithPassword',public.current_user_has_password());
end $$;
