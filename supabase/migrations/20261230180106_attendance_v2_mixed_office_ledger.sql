-- #288. The evidence-producing visit workflow may operate on one
-- assignment in a multi-office day. It does not certify employer coverage.
-- Leave #380, #393 and every formal close reader on their original
-- single-office gates. Reject an ambiguous employment or local assignment.
create function private.attendance_v2_local_visit_scope(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,
 p_day date,p_mode_version bigint,p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_identity_revisions%rowtype; e private.attendance_v2_identity_revisions%rowtype;
 subject_actor uuid; person record; subject_person uuid; office jsonb; selection jsonb;
begin
 if p_day is null or p_day not between date '1000-01-01' and date '9999-11-30'
  or p_day>=(p_at at time zone 'Asia/Tokyo')::date or p_assignment is null or p_employment is null or p_mode_version is null
  or p_org is null or p_employer is null or p_office is null or p_worker is null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null;end if;
 select x.person_id into subject_person from private.attendance_v2_identity_staff x
  where (x.employer_id,x.staff_id)=(p_employer,p_worker);
 if not found then return null;end if;
 select x.* into strict a from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) x
  where (x.kind,x.version,x.organization_id,x.staff_id)=('assignment',p_assignment,p_org,p_worker)
   and x.effective_from<=p_day and (x.effective_until is null or x.effective_until>=(p_day+1));
 select x.* into strict e from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) x
  where (x.kind,x.version,x.entity_id,x.staff_id)=('employment',p_employment,a.employment_contract_id,p_worker)
   and x.effective_from<=p_day and (x.effective_until is null or x.effective_until>=(p_day+1));
 if e.version is distinct from p_employment then return null; end if;
 if exists(select 1 from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) x
   where (x.kind='employment' and x.version<>p_employment or
      x.kind='assignment' and x.version<>p_assignment and
       (x.organization_id=p_org or x.employment_contract_id is distinct from e.entity_id))
    and x.effective_from<p_day+1 and (x.effective_until is null or x.effective_until>p_day)) then return null;end if;
 select s.user_id into subject_actor from public.staffs s where (s.organization_id,s.id)=(p_org,a.legacy_staff_id)
  and s.deleted_at is null and s.archived_at is null;
 if subject_actor is null or not private.attendance_v2_ordinary_active_member(p_org,subject_actor,p_at) then return null;end if;
 select * into person from private.attendance_v2_actual_source_person_day(p_org,a.legacy_staff_id,subject_actor,p_day,p_at);
 if not found or (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint,(person.version_pins->>'employment')::bigint)
   is distinct from (p_employer,p_worker,p_assignment,p_employment) then return null;end if;
 -- Existing #211 resolver requires one current employer-office setting
 -- binding over this day. Do not enumerate or disclose other workplaces.
 office:=private.attendance_v2_office_source_scope(p_org,p_employer,p_day,p_day+1);
 if office->>'officeId' is distinct from p_office::text then return null;end if;
 selection:=private.resolve_attendance_v2_office_source_selection(p_org,p_employer,p_office,p_day,p_day+1,p_mode_version);
 if selection->>'status' is distinct from 'configured' then return null;end if;
 return pg_catalog.jsonb_build_object('person',subject_person,'actor',subject_actor,'legacyStaff',a.legacy_staff_id,
  'personPins',person.version_pins-'authorizationDate','office',office,'selection',selection);
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;
-- Preserve the holder, operation, mode, self/other, historical binding,
-- membership, provenance and locking checks of #391 on both reads.
create or replace function private.attendance_v2_visit_duty_authority(p_org uuid,p_day date,p_operation text,p_grant bigint,p_writer boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=pg_catalog.clock_timestamp();today date:=(t at time zone 'Asia/Tokyo')::date;rel text;
 g private.attendance_v2_privilege_events%rowtype; b private.attendance_v2_privilege_bindings%rowtype;
 issuer private.attendance_v2_privilege_events%rowtype;scope_pin jsonb;proof jsonb;subject_actor uuid; expected_members int; locked_members int;
begin
 rel:=case when p_operation in ('attendance-visit-duty-submit-own','attendance-visit-duty-view-own') then 'own'
  when p_operation='attendance-visit-duty-confirm' then 'other' end;
 if rel is null or auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_org is null or p_day is null
  or p_day not between date '1000-01-01' and least(today-1,date '9999-11-30') or not private.attendance_v2_manual_initial_session_at(t) then return null;end if;
 g:=private.attendance_v2_privilege_current_event(p_grant,t);
 if g.version is null or (g.organization_id,g.holder_actor_id,g.operation,g.relation,g.kind) is distinct from (p_org,auth.uid(),p_operation,rel,'grant')
  or p_day<g.scope_from or p_day>=g.scope_until then return null;end if;
 if (select count(*) from private.attendance_v2_privilege_events x where (x.organization_id,x.holder_actor_id,x.operation,x.relation,x.kind)=(p_org,auth.uid(),p_operation,rel,'grant')
   and (rel='own' or (x.employer_id,x.subject_person_id)=(g.employer_id,g.subject_person_id))
   and x.scope_from<=p_day and x.scope_until>p_day and (private.attendance_v2_privilege_current_event(x.version,t)).version=x.version)<>1 then return null;end if;
 -- Reject wrong workspace, mode or unprotected/inactive native purpose
 -- before acquiring an employer lock. All proof is repeated under lock.
 if not exists(select 1 from public.profiles x where x.id=auth.uid() and x.last_organization_id=p_org and x.deleted_at is null)
  or not exists(select 1 from private.attendance_v2_office_controls x where (x.organization_id,x.state_version,x.mode)=(p_org,g.mode_version,'formal'))
  or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),t)
  or not coalesce(private.attendance_v2_ordinary_grant_provenance(g.version,t),false)
  or not coalesce(private.attendance_v2_independent_worker_binding_current(g.binding_version,t),false) then return null;end if;
 if p_writer then perform 1 from private.attendance_v2_identity_employers x where x.employer_id=g.employer_id for no key update;
 else perform 1 from private.attendance_v2_identity_employers x where x.employer_id=g.employer_id for share;end if;
 if not found then return null;end if;
 select x.* into b from private.attendance_v2_privilege_bindings x where (x.organization_id,x.employer_id,x.version,x.binding_kind)=(p_org,g.employer_id,g.binding_version,'worker');
 if not found then return null;end if;
 perform 1 from private.attendance_v2_identity_staff x where (x.employer_id,x.staff_id,x.person_id)=(g.employer_id,b.staff_id,g.subject_person_id) for share;
 if not found then return null;end if;
 proof:=private.attendance_v2_privilege_read_candidate(p_org,g.employer_id,g.version,b.version,p_operation,rel,p_day,p_day+1,g.mode_version,today);
 if proof is null or (proof->>'designationVersion')::bigint is distinct from g.basis_version
  or not coalesce(private.attendance_v2_ordinary_grant_provenance(g.version,pg_catalog.clock_timestamp()),false)
  or not coalesce(private.attendance_v2_independent_worker_binding_current(b.version,pg_catalog.clock_timestamp()),false) then return null;end if;
 scope_pin:=private.attendance_v2_local_visit_scope(p_org,g.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,p_day,g.mode_version,pg_catalog.clock_timestamp());
 if scope_pin is null or scope_pin->>'person' is distinct from g.subject_person_id::text or scope_pin->'selection'->>'sourceSelection' is distinct from 'care_records' then return null;end if;
 subject_actor:=(scope_pin->>'actor')::uuid;
 if subject_actor is null or (rel='own') is distinct from (subject_actor=auth.uid()) then return null;end if;
 issuer:=private.attendance_v2_privilege_current_event(g.basis_version,pg_catalog.clock_timestamp());
 if issuer.holder_actor_id is null then return null;end if;
 perform 1 from public.profiles x where x.id=auth.uid() and x.last_organization_id=p_org and x.deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from public.organizations x where x.id=p_org and x.deleted_at is null for share;
 if not found then return null;end if;
 -- FOR SHARE, not UPDATE: V1 provider/report saves must not wait on this.
 perform 1 from public.staffs x where (x.organization_id,x.id,x.user_id)=(p_org,(scope_pin->>'legacyStaff')::uuid,subject_actor)
  and x.deleted_at is null and x.archived_at is null for share;
 if not found then return null;end if;
 select count(distinct q.actor) into expected_members from unnest(array[auth.uid(),subject_actor,issuer.holder_actor_id]) q(actor);
 perform 1 from auth.users x where x.id in(auth.uid(),subject_actor,issuer.holder_actor_id) order by x.id for share;
 get diagnostics locked_members=row_count;if locked_members<>expected_members then return null;end if;
 perform 1 from public.organization_members x where x.organization_id=p_org and x.user_id in(auth.uid(),subject_actor,issuer.holder_actor_id) order by x.user_id for share;
 get diagnostics locked_members=row_count;if locked_members<>expected_members then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if (t at time zone 'Asia/Tokyo')::date is distinct from today or not private.attendance_v2_manual_initial_session_at(t)
  or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),t) or not private.attendance_v2_ordinary_active_member(p_org,subject_actor,t)
  or not private.attendance_v2_ordinary_active_member(p_org,issuer.holder_actor_id,t)
  or (private.attendance_v2_office_grant_issuer(p_org,b.office_id,issuer.holder_actor_id,t)).version is distinct from g.basis_version
  or (select count(*) from private.attendance_v2_privilege_events x where (x.organization_id,x.holder_actor_id,x.operation,x.relation,x.kind)=(p_org,auth.uid(),p_operation,rel,'grant')
   and (rel='own' or (x.employer_id,x.subject_person_id)=(g.employer_id,g.subject_person_id)) and x.scope_from<=p_day and x.scope_until>p_day
   and (private.attendance_v2_privilege_current_event(x.version,t)).version=x.version)<>1
  or not coalesce(private.attendance_v2_ordinary_grant_provenance(g.version,t),false)
  or not coalesce(private.attendance_v2_independent_worker_binding_current(b.version,t),false)
  or proof is distinct from private.attendance_v2_privilege_read_candidate(p_org,g.employer_id,g.version,b.version,p_operation,rel,p_day,p_day+1,g.mode_version,today)
  or scope_pin is distinct from private.attendance_v2_local_visit_scope(p_org,g.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,p_day,g.mode_version,t)
 then return null;end if;
 return pg_catalog.jsonb_build_object('organization',p_org,'employer',g.employer_id,'office',b.office_id,'worker',b.staff_id,'person',g.subject_person_id,
  'actorPerson',g.holder_person_id,'subjectActor',subject_actor,'grant',g.version,'binding',b.version,'mode',g.mode_version,
  'assignment',b.assignment_version,'employment',b.employment_version,'scope',scope_pin,'proof',proof);
end$$;

-- Produce only the authorized local contribution. Check its exact native
-- review and source version again. A stale or pending service record cannot
-- fall back to manual time, to the schedule, or to zero.
create function private.attendance_v2_multi_office_visit(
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
 if not found or not d.source_observed or d.duty_kind<>'work' or not d.complete or d.recorded_at>p_at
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
 v record; office_visit jsonb;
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
   and not exists(select from private.attendance_v2_nonwork_withdrawals w where w.case_id=x.case_id))
   then return null;end if;
 for a in select x.* from private.attendance_v2_identity_live_revisions(p_employer,p_worker,t) x
  where x.kind='assignment' and x.staff_id=p_worker and x.effective_from<=p_day
    and (x.effective_until is null or x.effective_until>p_day) order by x.organization_id,x.version
 loop
  if a.employment_contract_id is distinct from contract or a.organization_id=any(orgs) then return null;end if;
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
 if n<2 or n<>cardinality(orgs) or not (p_org=any(orgs)) then return null;end if;
 return rows_json;
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;

-- Use the same refresh path for a new visit decision as for a manual
-- revision. A new version never inherits a previously issued permit.
create or replace function private.attendance_v2_refresh_assigned_day()
returns trigger language plpgsql security invoker set search_path='' as $$
declare s record;
 c private.attendance_v2_month_close_cases%rowtype; t private.attendance_v2_multi_office_tasks%rowtype;
 src jsonb; head bigint; v bigint;
begin
 if tg_table_name='attendance_v2_visit_duty_reviews' then
  select employer_id,worker_id,work_date into strict s from private.attendance_v2_visit_duty_declarations
    where declaration_id=new.declaration_id;
 else
  select employer_id,worker_id,work_date into strict s from private.attendance_v2_manual_initial_submissions
    where revision=new.initial_revision;
 end if;
 for t in select a.* from private.attendance_v2_multi_office_tasks a
  join private.attendance_v2_month_close_cases b using(case_id)
  where (b.employer_id,b.worker_id,a.work_date)=(s.employer_id,s.worker_id,s.work_date)
   and b.expires_at>clock_timestamp() order by a.case_id
 loop
  select * into strict c from private.attendance_v2_month_close_cases where case_id=t.case_id;
  perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
  src:=private.attendance_v2_multi_office_sources(c.organization_id,c.employer_id,c.worker_id,t.work_date);
  if private.attendance_v2_multi_office_authority(c,t,src) is not true then continue;end if;
  select version into head from private.attendance_v2_multi_office_days
   where (organization_id,employer_id,worker_id,work_date)=(c.organization_id,c.employer_id,c.worker_id,t.work_date)
   order by version desc limit 1;
  v:=private.attendance_v2_refresh_multi_office_day(c.organization_id,c.employer_id,c.worker_id,t.work_date,head,src);
  if v is null then continue;end if;
  insert into private.attendance_v2_multi_office_revocations(decision_id)
   select p.decision_id from private.attendance_v2_multi_office_permits p
    join private.attendance_v2_multi_office_days d on d.version=p.result_version
   where p.case_id=c.case_id and d.work_date=t.work_date and d.version<>v
    and not exists(select from private.attendance_v2_multi_office_revocations r where r.decision_id=p.decision_id);
 end loop;
 return new;
end$$;
create trigger refresh_multi_office_visit after insert on private.attendance_v2_visit_duty_reviews
 for each row when (new.outcome='confirmed') execute function private.attendance_v2_refresh_assigned_day();

revoke all on function private.attendance_v2_local_visit_scope(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz),
 private.attendance_v2_visit_duty_authority(uuid,date,text,bigint,boolean),
 private.attendance_v2_multi_office_visit(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz),
 private.attendance_v2_multi_office_sources(uuid,uuid,uuid,date),
 private.attendance_v2_refresh_assigned_day()
from public,anon,authenticated,service_role,mcp_import;
