-- Third-wave private bridge into the existing #380 candidate reader.
-- An independently confirmed HUMAN whole-duty declaration is required; a
-- visit/reference alone never becomes work or nonwork. #212 author/reviewer
-- visibility checked at write time. On a later purpose-authorized reader,
-- internal exact source fingerprint verifies freshness without V1 disclosure.
create function private.attendance_v2_visit_duty_historical_grant(
 p_grant bigint,p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_subject uuid,p_actor uuid,p_actor_person uuid,
 p_mode bigint,p_assignment bigint,p_employment bigint,p_day date,p_operation text,p_relation text,p_at timestamptz
) returns boolean language sql stable security invoker set search_path='' as $$
 -- Prior role expiry/revoke does not rewrite the approved receipt. Verify
 -- actual independent protected issue/actor and prior to-action validity,
 -- exact original binding/source at grant issuance, and no earlier revoke.
 select coalesce(exists(select 1 from private.attendance_v2_privilege_events g
  join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
  join private.attendance_v2_worker_binding_case_applications ba on ba.binding_version=b.version
  join private.attendance_v2_worker_binding_cases bc on bc.case_id=ba.case_id
  join private.attendance_v2_worker_binding_case_confirmations bf on bf.case_id=bc.case_id
  join private.attendance_v2_ordinary_approval_cases c on c.case_id=g.decision_id
  join private.attendance_v2_ordinary_approval_confirmations f on f.case_id=c.case_id
  join private.attendance_v2_privilege_decisions d on d.decision_id=g.decision_id
  join private.attendance_v2_privilege_events i on i.version=g.basis_version
  join private.attendance_v2_privilege_bindings ib on ib.version=i.binding_version
  where g.version=p_grant and g.kind='grant' and g.active and b.payroll_version is null and b.binding_kind='worker' and b.active
   and (g.organization_id,g.employer_id,g.mode_version,g.holder_actor_id,g.holder_person_id,g.subject_person_id,g.operation,g.relation)
    =(p_org,p_employer,p_mode,p_actor,p_actor_person,p_subject,p_operation,p_relation)
   and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version)=(p_org,p_employer,p_office,p_worker,p_assignment,p_employment)
   and (g.holder_person_id=g.subject_person_id)=(p_relation='own')
   and g.scope_from<=p_day and g.scope_until>p_day and b.valid_from<=p_day and b.valid_until>p_day
   and g.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and g.valid_until>(p_at at time zone 'Asia/Tokyo')::date
   and b.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and b.valid_until>(p_at at time zone 'Asia/Tokyo')::date
   and g.recorded_at<=p_at and ba.recorded_at<=g.recorded_at
   and (bc.organization_id,bc.employer_id,bc.office_id,bc.worker_id,bc.worker_person_id,bc.assignment_version,bc.employment_version,bc.source_basis_id,bc.action)
    =(p_org,p_employer,p_office,p_worker,p_subject,p_assignment,p_employment,b.scope_basis_id,'issue')
   and ba.actor_id=bc.issuer_actor_id and bf.actor_id=bc.reviewer_actor_id and bc.issuer_actor_id<>bc.reviewer_actor_id
   and bc.recorded_at<=bf.confirmed_at and bf.confirmed_at<=ba.recorded_at and ba.recorded_at<bc.expires_at
   and not exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.case_id=bc.case_id)
   and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version and x.recorded_at<=p_at)
   and not exists(select 1 from private.attendance_v2_privilege_bindings x
     left join private.attendance_v2_worker_binding_case_applications z on z.binding_version=x.version
     where x.replaces_version=b.version and (z.recorded_at is null or z.recorded_at<=p_at))
   and c.protected_intake_required and c.action='issue' and d.action='issue'
   and (c.organization_id,c.employer_id,c.office_id,c.worker_id,c.worker_person_id,c.binding_version,c.mode_version,c.issuer_version,c.operation,
     c.target_actor_id,c.target_staff_id,c.scope_from,c.scope_until,c.valid_from,c.valid_until)
    =(p_org,p_employer,p_office,p_worker,p_subject,g.binding_version,p_mode,g.basis_version,p_operation,p_actor,g.holder_staff_id,g.scope_from,g.scope_until,g.valid_from,g.valid_until)
   and (g.holder_person_id,g.holder_account_version,g.holder_authority_version,g.holder_incident_version)
    is not distinct from ((c.target_pin->>'personId')::uuid,(c.target_pin->>'accountVersion')::bigint,
     (c.target_pin->>'actorAuthorityVersion')::bigint,(c.target_pin->>'incidentVersion')::bigint)
   and (d.organization_id,d.employer_id,d.binding_version,d.operation,d.relation,d.actor_id,d.actor_person_id,d.actor_staff_id,
     d.actor_account_version,d.actor_authority_version,d.actor_incident_version,d.target_actor_id,d.target_staff_id,d.target_person_id,
     d.target_account_version,d.target_authority_version,d.target_incident_version,d.subject_person_id,d.target_record_id,d.independent_source_id,d.expires_at,d.reason)
    is not distinct from (g.organization_id,g.employer_id,g.binding_version,g.operation,g.relation,c.issuer_actor_id,g.issued_by_person_id,i.holder_staff_id,
     i.holder_account_version,i.holder_authority_version,i.holder_incident_version,g.holder_actor_id,g.holder_staff_id,g.holder_person_id,
     g.holder_account_version,g.holder_authority_version,g.holder_incident_version,g.subject_person_id,g.record_id,c.evidence_id,c.expires_at,c.reason)
   and (i.kind,i.organization_id,i.employer_id,i.holder_actor_id,i.holder_person_id)=('responsible',p_org,p_employer,c.issuer_actor_id,g.issued_by_person_id)
   and i.active and i.holder_person_id<>p_subject and i.recorded_at<=g.recorded_at
   and i.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and i.valid_until>(p_at at time zone 'Asia/Tokyo')::date
   and g.scope_from>=i.scope_from and g.scope_until<=i.scope_until and g.valid_until<=i.valid_until
   and (ib.binding_kind,ib.organization_id,ib.employer_id,ib.office_id)=('office-settings',p_org,p_employer,p_office) and ib.active
   and ib.valid_from<=(p_at at time zone 'Asia/Tokyo')::date and ib.valid_until>(p_at at time zone 'Asia/Tokyo')::date
   and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=i.version and x.recorded_at<=p_at)
   and f.actor_id=c.reviewer_actor_id and c.reviewer_actor_id not in(c.issuer_actor_id,g.holder_actor_id)
   and (c.reviewer_pin->'identity'->>'personId')::uuid not in(g.issued_by_person_id,g.holder_person_id,c.worker_person_id)
   and c.recorded_at<=f.confirmed_at and f.confirmed_at<=g.recorded_at and g.recorded_at<c.expires_at
   and private.attendance_v2_ordinary_custody_current(c,g.recorded_at)
 ),false)
$$;

create function private.attendance_v2_visit_duty_approved_snapshot(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_assignment bigint,p_employment bigint,p_day date,p_mode bigint,p_at timestamptz,p_scope jsonb
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_visit_duty_declarations%rowtype;r private.attendance_v2_visit_duty_reviews%rowtype;root uuid;
 meta jsonb;source jsonb;source_pin text;payload jsonb;v_intervals jsonb;duties jsonb;evidence jsonb;result jsonb;
 first_second bigint;stop_second bigint;worked_seconds integer;
 held constant jsonb:='{"status":"held","reason":"visit-evidence-only"}'::jsonb;
begin
 -- Called only within the existing purpose-authorized #380 reader. No
 -- additional role inference or external API. Employer-day scope checked
 -- already and repeated by the parent wrapper; current actor is not the
 -- employee necessarily. Do NOT use V1 can_access_report to expose data
 -- or create a new V1 viewer entitlement in this formal source path.
 if p_scope is null or p_scope->'selection'->>'sourceSelection' is distinct from 'care_records'
  or p_scope is distinct from private.attendance_v2_approved_actual_day_scope(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode,p_at) then return held;end if;
 -- Competing old manual/nonwork from a conflicting source can never be
 -- hidden by selecting this new source. Hold without disclosing its detail.
 if exists(select 1 from private.attendance_v2_manual_initial_submissions x where (x.employer_id,x.worker_id,x.work_date)=(p_employer,p_worker,p_day))
  or exists(select 1 from private.attendance_v2_nonwork_cases x join private.attendance_v2_nonwork_confirmations f using(case_id)
   where (x.employer_id,x.worker_id,x.work_date)=(p_employer,p_worker,p_day)
    and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=x.case_id)) then return '{"status":"held","reason":"competing-source"}'::jsonb;end if;
 select x.* into d from private.attendance_v2_visit_duty_declarations x where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date)=(p_org,p_employer,p_office,p_worker,p_day)
  order by x.revision desc limit 1;
 if not found or not d.source_observed or not d.complete or d.recorded_at>p_at
  or (d.subject_person_id,d.actor_id,d.mode_version,d.assignment_version,d.employment_version)
   is distinct from ((p_scope->>'person')::uuid,(p_scope->>'actor')::uuid,p_mode,p_assignment,p_employment)
  or d.evidence_pins is distinct from p_scope->'personPins'
  or exists(select 1 from private.attendance_v2_visit_duty_declarations x where (x.employer_id,x.worker_id,x.work_date)=(p_employer,p_worker,p_day)
   and (x.organization_id,x.office_id,x.mode_version) is distinct from (p_org,p_office,p_mode)) then return held;end if;
 select x.* into r from private.attendance_v2_visit_duty_reviews x where x.declaration_id=d.declaration_id;
 if not found or r.outcome is distinct from 'confirmed' or r.organization_id is distinct from p_org or r.actor_id=d.actor_id or r.reviewer_person_id=d.subject_person_id
  or r.source_pin is distinct from d.source_pin or r.evidence_pins is distinct from d.evidence_pins or r.recorded_at<d.recorded_at or r.recorded_at>p_at
  or not exists(select 1 from private.attendance_v2_privilege_events x where (x.version,x.binding_version)=(d.submit_grant_version,d.binding_version))
  or not private.attendance_v2_visit_duty_historical_grant(d.view_grant_version,p_org,p_employer,p_office,p_worker,d.subject_person_id,d.actor_id,d.subject_person_id,
    p_mode,p_assignment,p_employment,p_day,'attendance-visit-duty-view-own','own',d.recorded_at)
  or not private.attendance_v2_visit_duty_historical_grant(d.submit_grant_version,p_org,p_employer,p_office,p_worker,d.subject_person_id,d.actor_id,d.subject_person_id,
    p_mode,p_assignment,p_employment,p_day,'attendance-visit-duty-submit-own','own',d.recorded_at)
  or not private.attendance_v2_visit_duty_historical_grant(r.confirm_grant_version,p_org,p_employer,p_office,p_worker,d.subject_person_id,r.actor_id,r.reviewer_person_id,
    p_mode,p_assignment,p_employment,p_day,'attendance-visit-duty-confirm','other',r.recorded_at) then return held;end if;
 if d.revision not between 1 and 9007199254740991 or r.revision not between 1 and 9007199254740991 then return held;end if;
 -- Current source meta only, no visible/raw V1 report result. The immutable
 -- declaration and review were each authorized V1 #212 snapshots with ALL
 -- metadata refs observed. Matching this exact privately computed digest
 -- proves same source, including new/deleted/changed report/assignment rows.
 meta:=private.attendance_v2_visit_duty_native_meta(p_org,(p_scope->>'legacyStaff')::uuid,p_day,p_at);
 if meta is null then return held;end if;
 source_pin:=private.attendance_v2_visit_duty_source_pin(p_org,p_employer,p_office,p_worker,p_mode,p_day,p_scope,'observed',meta->'fingerprint');
 if source_pin is distinct from d.source_pin then return '{"status":"held","reason":"source-unconfirmed"}'::jsonb;end if;
 first_second:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;stop_second:=first_second+86400;
 if exists(select 1 from pg_catalog.jsonb_array_elements(meta->'refs') x(v) where v->>'reportId' is null or v->>'sourceRevisionId' is null or v->>'approvalBearingRevisionId' is null
  or (v->>'startSecond')::bigint<first_second or (v->>'endSecond')::bigint>stop_second or (v->>'endSecond')::bigint<=(v->>'startSecond')::bigint) then return held;end if;
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('startSecond',(v->>'startSecond')::bigint-first_second,'endSecond',(v->>'endSecond')::bigint-first_second)
  order by (v->>'startSecond')::bigint,(v->>'endSecond')::bigint),'[]'::jsonb) into v_intervals from pg_catalog.jsonb_array_elements(meta->'refs') v;
 source:=pg_catalog.jsonb_build_object('status','observed','revisionPin',source_pin,'intervals',v_intervals);
 payload:=private.attendance_v2_visit_duty_payload(d.duty_kind,d.intervals,d.complete);
 if not private.attendance_v2_visit_duty_eligible(payload,source) then return held;end if;
 select x.declaration_id into strict root from private.attendance_v2_visit_duty_declarations x
 where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date)=(p_org,p_employer,p_office,p_worker,p_day) and x.previous_id is null and x.revision<=d.revision;
 if d.duty_kind='no-work' then worked_seconds:=0;duties:='[]';
 else
  select pg_catalog.sum((v->>'endSecond')::integer-(v->>'startSecond')::integer) filter(where v->>'kind'='work'),
   pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reference',d.revision::text||':'||r.revision::text||':'||i::text,
    'kind',case v->>'kind' when 'work' then 'confirmed-attendance' when 'break' then 'confirmed-break' end,
    'startSecond',first_second+(v->>'startSecond')::integer,'endSecond',first_second+(v->>'endSecond')::integer) order by i)
  into worked_seconds,evidence from pg_catalog.jsonb_array_elements(d.intervals) with ordinality x(v,i);
  if worked_seconds is null or worked_seconds not between 1 and 86400 or evidence is null then return held;end if;
  duties:=pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('dutyId',root,'dutyVersion',d.revision::text||':'||r.revision::text,
   'span',pg_catalog.jsonb_build_object('startSecond',first_second+(d.intervals->0->>'startSecond')::integer,'endSecond',first_second+(d.intervals->-1->>'endSecond')::integer),
   'evidence',evidence));
 end if;
 result:=pg_catalog.jsonb_build_object('status','confirmed','workDate',p_day,'sourceKind',case d.duty_kind when 'no-work' then 'confirmed-nonwork' else 'visit-duty' end,
  'sourceRevision',d.revision,'approvalRevision',r.revision,'assignmentVersion',p_assignment,'employmentVersion',p_employment,
  'duties',duties,'workedSeconds',worked_seconds,'explicitNonwork',d.duty_kind='no-work','employerCoverage','verified-single-office');
 return result||pg_catalog.jsonb_build_object('sourcePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_object('scope',p_scope,
  'visitSource',source_pin,'declarationId',d.declaration_id,'reviewId',r.review_id,'projection',result)));
exception when data_exception or no_data_found or too_many_rows then return held;
end$$;
revoke all on function private.attendance_v2_visit_duty_historical_grant(bigint,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,bigint,bigint,date,text,text,timestamptz),
 private.attendance_v2_visit_duty_approved_snapshot(uuid,uuid,uuid,uuid,bigint,bigint,date,bigint,timestamptz,jsonb)
 from public,anon,authenticated,service_role,mcp_import;

-- Preserve exact #380 manual/nonwork body, changing only care_records
-- clause to the independently confirmed current-source provider above.
create or replace function private.attendance_v2_approved_actual_day_snapshot(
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
 if selection->>'sourceSelection'='care_records' then return private.attendance_v2_visit_duty_approved_snapshot(p_org,p_employer,p_office,p_worker,p_assignment,p_employment,p_day,p_mode_version,p_at,scope_pin);end if;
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
