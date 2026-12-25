-- #288/#293, #281 §11: complete authoritative actual day for the private
-- ordinary calculation consumer. Only exact current manual approvals and an
-- explicitly independently confirmed non-work day can supply a complete day.
-- V1 visit times, planned shifts, missing intervals and external declarations
-- cannot be promoted to actual labour. No public RPC, role, grant or writer.
create function private.attendance_v2_approved_actual_day_scope(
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
 -- This is an employer-wide, single-office slice, never an office-only
 -- subtotal masquerading as the employer's whole day. #509 canonical
 -- person is unique per employer. Any concurrent other assignment or
 -- contract in ANY organization of this employer makes coverage unknown.
 select x.person_id into subject_person from private.attendance_v2_identity_staff x
  where (x.employer_id,x.staff_id)=(p_employer,p_worker);
 if not found then return null;end if;
 select x.* into strict a from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) x
  where (x.kind,x.version,x.organization_id,x.staff_id)=('assignment',p_assignment,p_org,p_worker)
   and x.effective_from<=p_day and (x.effective_until is null or x.effective_until>=(p_day+1));
 select x.* into strict e from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) x
  where (x.kind,x.version,x.entity_id,x.staff_id)=('employment',p_employment,a.employment_contract_id,p_worker)
   and x.effective_from<=p_day and (x.effective_until is null or x.effective_until>=(p_day+1));
 if exists(select 1 from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) x
   where x.kind in ('assignment','employment') and x.version not in (p_assignment,p_employment)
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

-- Independent storage snapshot. Not an authorization entry point; caller
-- must bind its exact native calculation-read purpose and browser session.
create function private.attendance_v2_approved_actual_day_snapshot(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,
 p_day date,p_mode_version bigint,p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare scope_pin jsonb; selection jsonb; actual jsonb; nonwork jsonb; payload jsonb; duties jsonb; evidence jsonb;
 raw_pin jsonb; d private.attendance_v2_manual_initial_submissions%rowtype; n private.attendance_v2_nonwork_cases%rowtype;
 source_revision bigint; approval_revision bigint; first_second bigint; last_second bigint; from_second bigint; until_second bigint;
 has_nonwork boolean; other_source boolean;
 held constant jsonb:='{"status":"held","reason":"source-unconfirmed"}'::jsonb;
begin
 scope_pin:=private.attendance_v2_approved_actual_day_scope(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode_version,p_at);
 if scope_pin is null then return '{"status":"held","reason":"coverage-unconfirmed"}'::jsonb;end if;
 selection:=scope_pin->'selection';
 if selection->>'sourceSelection'='care_records' then return '{"status":"held","reason":"visit-evidence-only"}'::jsonb;end if;
 if selection->>'sourceSelection' is distinct from 'manual' then return held;end if;
 -- No competing native work or nonwork across another binding/tenant may
 -- disappear by simply narrowing an employer's requested organization.
 select exists(select 1 from private.attendance_v2_manual_initial_submissions x
  where (x.employer_id,x.worker_id,x.work_date)=(p_employer,p_worker,p_day)
   and (x.organization_id,x.office_id,x.mode_version) is distinct from (p_org,p_office,p_mode_version))
  or exists(select 1 from private.attendance_v2_nonwork_cases x join private.attendance_v2_nonwork_confirmations f using(case_id)
   where (x.employer_id,x.worker_id,x.work_date)=(p_employer,p_worker,p_day)
    and (x.organization_id,x.office_id,x.mode_version) is distinct from (p_org,p_office,p_mode_version)
    and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=x.case_id)) into other_source;
 if other_source then return '{"status":"held","reason":"competing-source"}'::jsonb;end if;
 select exists(select 1 from private.attendance_v2_nonwork_cases x join private.attendance_v2_nonwork_confirmations f using(case_id)
   where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version)=(p_org,p_employer,p_office,p_worker,p_day,p_mode_version)
    and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=x.case_id)) into has_nonwork;
 actual:=private.read_attendance_v2_approved_manual_day(p_org,p_employer,p_office,p_worker,p_day,p_mode_version);
 if actual->>'status'='approved' then
  if has_nonwork then return '{"status":"held","reason":"competing-source"}'::jsonb;end if;
  -- Existing close-day parser independently maintains the exact current
  -- assignment/employment, positive seconds and source/approval versions.
  if private.attendance_v2_month_close_work_day(p_day,actual,p_assignment,p_employment) is null
   or actual->'selectionRevision' is distinct from selection->'selectionRevision'
   or actual->'selectionHeadVersion' is distinct from selection->'headVersion'
   or private.attendance_v2_manual_initial_interval_seconds(p_day,actual->'intervals') is distinct from (actual->>'workedSeconds')::integer
  then return held;end if;
  select x.* into strict d from private.attendance_v2_manual_initial_submissions x
   where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version)
    =(p_org,p_employer,p_office,p_worker,p_day,p_mode_version);
  if (d.actor_id,d.legacy_staff_id,d.selection_revision,d.selection_head_version,d.office_binding_version)
   is distinct from ((scope_pin->>'actor')::uuid,(scope_pin->>'legacyStaff')::uuid,(selection->>'selectionRevision')::bigint,
    (selection->>'headVersion')::bigint,(scope_pin->'office'->>'bindingVersion')::bigint)
   or d.person_pins-'authorizationDate' is distinct from scope_pin->'personPins' then return held;end if;
  source_revision:=(actual->>'sourceRevision')::bigint;approval_revision:=(actual->>'approvalVersion')::bigint;
  if source_revision not between 1 and 9007199254740991 or approval_revision not between 1 and 9007199254740991 then return held;end if;
  first_second:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;last_second:=first_second+86400;
  from_second:=(actual->'intervals'->0->>'startSecond')::bigint;
  until_second:=(actual->'intervals'->-1->>'endSecond')::bigint;
  -- The native manual submission explicitly holds one contiguous completed
  -- work+rest envelope per day. A boundary-touching envelope might be a
  -- continued shift across midnight; no duty ID/continuity inference.
  if from_second is null or until_second is null or from_second<=first_second or until_second>=last_second or from_second>=until_second
   then return '{"status":"held","reason":"cross-day-continuity-unconfirmed"}'::jsonb;end if;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reference',source_revision::text||':'||approval_revision::text||':'||x.i::text,
   'kind',case x.v->>'kind' when 'work' then 'confirmed-attendance' when 'break' then 'confirmed-break' end,
   'startSecond',x.v->'startSecond','endSecond',x.v->'endSecond') order by x.i) into evidence
  from pg_catalog.jsonb_array_elements(actual->'intervals') with ordinality x(v,i);
  if evidence is null then return held;end if;
  -- Native #214 receipt_id identifies the original actual submitted duty;
  -- a correction advances source+approval revisions, not its identity.
  duties:=pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('dutyId',d.receipt_id,
   'dutyVersion',source_revision::text||':'||approval_revision::text,
   'span',pg_catalog.jsonb_build_object('startSecond',from_second,'endSecond',until_second),'evidence',evidence));
  raw_pin:=pg_catalog.jsonb_build_object('native',actual,'receipt',d.receipt_id,'rootRevision',d.revision);
  payload:=pg_catalog.jsonb_build_object('status','confirmed','workDate',p_day,'sourceKind','manual',
   'sourceRevision',source_revision,'approvalRevision',approval_revision,'assignmentVersion',p_assignment,'employmentVersion',p_employment,
   'duties',duties,'workedSeconds',(actual->>'workedSeconds')::integer,'explicitNonwork',false,'employerCoverage','verified-single-office');
 else
  -- Pending/remanded/correction or uncertainty is not an empty workday.
  if private.has_attendance_v2_manual_day_evidence(p_org,p_employer,p_office,p_worker,p_day,p_mode_version) is distinct from false then return held;end if;
  nonwork:=private.read_attendance_v2_confirmed_nonwork_day(p_org,p_employer,p_office,p_worker,p_day,p_mode_version);
  if nonwork is null or nonwork->>'state' is distinct from 'confirmed-nonwork'
   or nonwork->'day' is distinct from pg_catalog.to_jsonb(p_day) or nonwork->>'confirmedWorkedSeconds' is distinct from '0'
   or nonwork->'assignmentVersion' is distinct from pg_catalog.to_jsonb(p_assignment)
   or nonwork->'employmentVersion' is distinct from pg_catalog.to_jsonb(p_employment)
   or nonwork->'settingRevision' is distinct from selection->'selectionRevision'
   or nonwork->'settingHeadVersion' is distinct from selection->'headVersion' then return held;end if;
  approval_revision:=(nonwork->>'approvedRevision')::bigint;
  if approval_revision is null or approval_revision not between 1 and 9007199254740991 then return held;end if;
  select x.* into strict n from private.attendance_v2_nonwork_cases x join private.attendance_v2_nonwork_confirmations f using(case_id)
   where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version,f.revision)
    =(p_org,p_employer,p_office,p_worker,p_day,p_mode_version,approval_revision)
    and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=x.case_id);
  if (n.worker_actor_id,n.legacy_staff_id) is distinct from ((scope_pin->>'actor')::uuid,(scope_pin->>'legacyStaff')::uuid)
    or n.pin->'worker' is distinct from scope_pin->'personPins' then return held;end if;
  -- #220 has one numeric confirmed revision and a separate immutable case
  -- UUID, not a separate numbered source revision. Alias the actual same
  -- confirmed revision for the normalized consumer, bind the real case UUID
  -- and evidence fingerprint in the private digest (do not invent a number).
  raw_pin:=pg_catalog.jsonb_build_object('native',nonwork,'case',n.case_id,'evidence',n.evidence_fingerprint);
  payload:=pg_catalog.jsonb_build_object('status','confirmed','workDate',p_day,'sourceKind','confirmed-nonwork',
   'sourceRevision',approval_revision,'approvalRevision',approval_revision,'assignmentVersion',p_assignment,'employmentVersion',p_employment,
   'duties','[]'::jsonb,'workedSeconds',0,'explicitNonwork',true,'employerCoverage','verified-single-office');
 end if;
 return payload||pg_catalog.jsonb_build_object('sourcePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_object(
  'org',p_org,'employer',p_employer,'office',p_office,'worker',p_worker,'mode',p_mode_version,
  'scope',scope_pin,'source',raw_pin,'projection',payload)));
exception when no_data_found or too_many_rows or data_exception then return held;
end$$;

-- A private consumer has to prove its OWN dedicated operation, current
-- binding, whole period, target, and result/adoption state before and after
-- using this reader. This guard also rejects OAuth, stale/unselected browser
-- workspace and invalid scope, but is not a grant issuer. No runtime role
-- may execute this function directly and no public wrapper is added here.
create function private.read_attendance_v2_approved_actual_day(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,p_day date,p_mode_version bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=pg_catalog.clock_timestamp();today date:=(t at time zone 'Asia/Tokyo')::date;
 scope_pin jsonb; v_before jsonb; v_after jsonb; subject_actor uuid;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or p_day is null or p_day not between date '1000-01-01' and date '9999-11-30' or p_day>=today
  or not private.attendance_v2_manual_initial_session_at(t) then return null;end if;
 perform 1 from private.attendance_v2_identity_employers x where x.employer_id=p_employer for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_identity_staff x where (x.employer_id,x.staff_id)=(p_employer,p_worker) for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_office_controls x where (x.organization_id,x.state_version,x.mode)=(p_org,p_mode_version,'formal') for share;
 if not found or not private.attendance_v2_privilege_lock_session() then return null;end if;
 perform 1 from public.profiles x where x.id=auth.uid() and x.last_organization_id=p_org and x.deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from public.organizations x where x.id=p_org and x.deleted_at is null for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 scope_pin:=private.attendance_v2_approved_actual_day_scope(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode_version,t);
 if scope_pin is null then return '{"status":"held","reason":"coverage-unconfirmed"}'::jsonb;end if;
 subject_actor:=(scope_pin->>'actor')::uuid;
 perform 1 from public.staffs x where (x.organization_id,x.id,x.user_id)=(p_org,(scope_pin->>'legacyStaff')::uuid,subject_actor)
  and x.deleted_at is null and x.archived_at is null for share;
 if not found then return null;end if;
 perform 1 from auth.users x where x.id in(auth.uid(),subject_actor) order by x.id for share;
 perform 1 from public.organization_members x where x.organization_id=p_org and x.user_id in(auth.uid(),subject_actor) order by x.user_id for share;
 t:=pg_catalog.clock_timestamp();
 if (t at time zone 'Asia/Tokyo')::date is distinct from today
  or not private.attendance_v2_manual_initial_session_at(t) or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),t)
  or not private.attendance_v2_ordinary_active_member(p_org,subject_actor,t)
  or scope_pin is distinct from private.attendance_v2_approved_actual_day_scope(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode_version,t)
 then return null;end if;
 v_before:=private.attendance_v2_approved_actual_day_snapshot(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode_version,t);
 t:=pg_catalog.clock_timestamp();
 v_after:=private.attendance_v2_approved_actual_day_snapshot(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode_version,t);
 t:=pg_catalog.clock_timestamp();
 if v_before is distinct from v_after or (t at time zone 'Asia/Tokyo')::date is distinct from today
  or not private.attendance_v2_manual_initial_session_at(t) or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),t)
  or not private.attendance_v2_ordinary_active_member(p_org,subject_actor,t)
  or scope_pin is distinct from private.attendance_v2_approved_actual_day_scope(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode_version,t)
 then return null;end if;
 return v_after;
exception when serialization_failure or deadlock_detected or data_exception then return null;
end$$;
revoke all on function private.attendance_v2_approved_actual_day_scope(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz),
 private.attendance_v2_approved_actual_day_snapshot(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz),
 private.read_attendance_v2_approved_actual_day(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint)
 from public,anon,authenticated,service_role,mcp_import;
