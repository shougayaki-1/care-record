-- #509 / #510, #281 Q33–37. An ordinary employment binding has no payroll
-- contract, manual-submission grant, calendar permission, or consumer authority.
-- A checked protected source plus two distinct current employer roles is required.
create table private.attendance_v2_worker_binding_cases (
 case_id uuid primary key default pg_catalog.gen_random_uuid(),
 review_id uuid not null unique default pg_catalog.gen_random_uuid(),
 organization_id uuid not null, employer_id uuid not null, office_id uuid not null,
 mode_version bigint not null, issuer_version bigint not null, issuer_actor_id uuid not null,
 issuer_person_id uuid not null, reviewer_actor_id uuid not null, reviewer_pin jsonb not null,
 worker_id uuid not null, worker_person_id uuid not null, worker_actor_id uuid not null,
 worker_account_pin jsonb not null, assignment_version bigint not null,
 employment_version bigint not null, employment_contract_id uuid not null,
 action text not null check(action in ('issue','revoke')),
 prior_binding bigint references private.attendance_v2_privilege_bindings(version),
 binding_id uuid not null, valid_from date not null, valid_until date not null,
 source_basis_id uuid not null unique, fingerprint text not null unique check(fingerprint~'^[0-9a-f]{64}$'),
 reason text not null check(reason=btrim(reason) and length(reason) between 1 and 500 and reason!~'[[:cntrl:]]'),
 recorded_at timestamptz not null, expires_at timestamptz not null,
 check ((action='revoke')=(prior_binding is not null)),check(valid_from<valid_until),
 check(recorded_at<expires_at and expires_at<=recorded_at+interval '30 minutes'),
 check(issuer_actor_id<>reviewer_actor_id and worker_actor_id not in (issuer_actor_id,reviewer_actor_id)),
 check(issuer_person_id<>worker_person_id and (reviewer_pin->'identity'->>'personId')::uuid not in (issuer_person_id,worker_person_id))
);
create table private.attendance_v2_worker_binding_case_withdrawals (
 case_id uuid primary key references private.attendance_v2_worker_binding_cases(case_id),
 basis_id uuid not null unique, recorded_at timestamptz not null
);
create table private.attendance_v2_worker_binding_case_confirmations (
 case_id uuid primary key references private.attendance_v2_worker_binding_cases(case_id),
 actor_id uuid not null, confirmed_at timestamptz not null
);
create table private.attendance_v2_worker_binding_case_applications (
 case_id uuid primary key references private.attendance_v2_worker_binding_case_confirmations(case_id),
 binding_version bigint not null unique references private.attendance_v2_privilege_bindings(version),
 actor_id uuid not null, recorded_at timestamptz not null
);
do $$ declare t text; begin
 foreach t in array array['attendance_v2_worker_binding_cases','attendance_v2_worker_binding_case_withdrawals',
 'attendance_v2_worker_binding_case_confirmations','attendance_v2_worker_binding_case_applications'] loop
  execute pg_catalog.format('alter table private.%I enable row level security',t);
  execute pg_catalog.format('alter table private.%I force row level security',t);
  execute pg_catalog.format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute pg_catalog.format('create trigger immutable_worker_binding before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;

-- Protected admission resolves the explicit worker, employer and current
-- V1-assignment lookup against the canonical register. Scope is bounded by
-- approved employment/assignment, current direct office designation and the
-- original office binding. No data is inferred from a name, grant or V1 role.
create function private.attendance_v2_independent_worker_pin(
 p_org uuid,p_employer uuid,p_worker uuid,p_actor uuid,p_from date,p_until date,p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_identity_revisions%rowtype; e private.attendance_v2_identity_revisions%rowtype;
 v_today date:=(p_at at time zone 'Asia/Tokyo')::date; p jsonb; v_assignment bigint;
begin
 if p_from is null or p_until is null or not isfinite(p_from) or not isfinite(p_until)
 or p_from>v_today or p_until<=v_today
 or not private.attendance_v2_ordinary_active_member(p_org,p_actor,p_at) then return null;end if;
 v_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org,p_employer,p_worker,p_actor,p_at,false);
 if v_assignment is null then return null;end if;
 select * into strict a from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) x
 where x.version=v_assignment and (x.kind,x.state,x.organization_id,x.staff_id)=('assignment','approved',p_org,p_worker)
 and x.effective_from<=p_from and coalesce(x.effective_until,'infinity'::date)>=p_until;
 select * into strict e from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) x
 where (x.kind,x.state,x.entity_id,x.staff_id)=('employment','approved',a.employment_contract_id,p_worker)
 and x.effective_from<=p_from and coalesce(x.effective_until,'infinity'::date)>=p_until;
 if (select count(*) from private.attendance_v2_identity_live_revisions(p_employer,p_worker,p_at) r
  where (r.kind,r.entity_id) in (('employer',p_employer),('staff',p_worker))
  and r.effective_from<=p_from and coalesce(r.effective_until,'infinity'::date)>=p_until)<>2 then return null;end if;
 p:=private.resolve_attendance_v2_identity_person_at(p_employer,p_worker,p_actor,p_at);
 if p is null or exists(select 1 from private.attendance_v2_identity_incident_state(p_employer,p_worker,p_from,p_until,p_at) i where i.blocked)
  or not exists(select 1 from private.attendance_v2_identity_staff s where (s.employer_id,s.staff_id,s.person_id)=(p_employer,p_worker,(p->>'personId')::uuid))
 then return null;end if;
 return pg_catalog.jsonb_build_object('assignmentVersion',a.version,'employmentVersion',e.version,'employmentContractId',e.entity_id,
  'accountPin',p-'authorizationDate','personId',p->>'personId');
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;

-- Historical custody is checked at application; current binding and exact
-- canonical identity are separately checked at every use. The brief offer
-- expiry is not a limit on an already independently established binding.
create function private.attendance_v2_independent_worker_binding_current(p_binding bigint,p_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
 select coalesce(exists(
 select 1 from private.attendance_v2_privilege_bindings b
 join private.attendance_v2_worker_binding_case_applications x on x.binding_version=b.version
 join private.attendance_v2_worker_binding_cases c on c.case_id=x.case_id
 join private.attendance_v2_worker_binding_case_confirmations f on f.case_id=c.case_id
 where b.version=p_binding and b.binding_kind='worker' and b.payroll_version is null and c.action='issue'
 and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.binding_id,b.assignment_version,b.employment_version,b.scope_basis_id,b.valid_from,b.valid_until)
 is not distinct from(c.organization_id,c.employer_id,c.office_id,c.worker_id,c.binding_id,c.assignment_version,c.employment_version,c.source_basis_id,c.valid_from,c.valid_until)
 and x.actor_id=c.issuer_actor_id and f.actor_id=c.reviewer_actor_id
 and c.recorded_at<=f.confirmed_at and f.confirmed_at<=x.recorded_at and x.recorded_at<c.expires_at and x.recorded_at<=p_at
 and not exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.case_id=c.case_id)
 and private.attendance_v2_privilege_binding_is_current(b.version,p_at)
 and private.attendance_v2_independent_worker_pin(c.organization_id,c.employer_id,c.worker_id,c.worker_actor_id,c.valid_from,c.valid_until,p_at)
   is not distinct from pg_catalog.jsonb_build_object('assignmentVersion',c.assignment_version,'employmentVersion',c.employment_version,
      'employmentContractId',c.employment_contract_id,'accountPin',c.worker_account_pin,'personId',c.worker_person_id::text)
 and not exists(select 1 from private.attendance_v2_identity_incident_state(b.employer_id,b.staff_id,b.valid_from,b.valid_until,p_at) i where i.blocked)
 ),false)
$$;

create function private.attendance_v2_worker_binding_case_valid(c private.attendance_v2_worker_binding_cases,p_at timestamptz)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_issuer private.attendance_v2_privilege_events%rowtype; v_office private.attendance_v2_privilege_bindings%rowtype; v_pin jsonb;
begin
 if c.case_id is null or c.recorded_at>p_at or p_at>=c.expires_at or
 (c.recorded_at at time zone 'Asia/Tokyo')::date<>(p_at at time zone 'Asia/Tokyo')::date
 or exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals w where w.case_id=c.case_id)
 or not exists(select 1 from private.attendance_v2_office_controls m where
 (m.organization_id,m.state_version)=(c.organization_id,c.mode_version) and (m.mode='formal' or c.action='revoke'))
 then return false;end if;
 v_issuer:=private.attendance_v2_office_grant_issuer(c.organization_id,c.office_id,c.issuer_actor_id,p_at);
 if (v_issuer.version,v_issuer.employer_id,v_issuer.holder_person_id) is distinct from(c.issuer_version,c.employer_id,c.issuer_person_id)
 or not private.attendance_v2_ordinary_active_member(c.organization_id,c.issuer_actor_id,p_at)
 or private.attendance_v2_ordinary_reviewer_pin(c.organization_id,c.employer_id,p_at,false) is distinct from c.reviewer_pin
 then return false;end if;
 select * into strict v_office from private.attendance_v2_privilege_bindings b where b.version=v_issuer.binding_version;
 if c.action='revoke' then
  return exists(select 1 from private.attendance_v2_privilege_bindings b where b.version=c.prior_binding
    and (b.binding_id,b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,b.valid_from,b.valid_until)
      is not distinct from(c.binding_id,c.organization_id,c.employer_id,c.office_id,c.worker_id,c.assignment_version,c.employment_version,c.valid_from,c.valid_until)
    and private.attendance_v2_independent_worker_binding_current(b.version,p_at));
 end if;
 if c.valid_until>least(v_office.valid_until,v_issuer.scope_until,v_issuer.valid_until)
 or c.valid_from<greatest(v_office.valid_from,v_issuer.scope_from,v_issuer.valid_from)
 or c.valid_from>(p_at at time zone 'Asia/Tokyo')::date
 then return false;end if;
 v_pin:=private.attendance_v2_independent_worker_pin(c.organization_id,c.employer_id,c.worker_id,c.worker_actor_id,c.valid_from,c.valid_until,p_at);
 if v_pin is null or ((v_pin->>'assignmentVersion')::bigint,(v_pin->>'employmentVersion')::bigint,
 (v_pin->>'employmentContractId')::uuid,(v_pin->>'personId')::uuid,v_pin->'accountPin')
 is distinct from(c.assignment_version,c.employment_version,c.employment_contract_id,c.worker_person_id,c.worker_account_pin)
 then return false;end if;
 -- One operational binding per exact workplace/worker. Old manual or
 -- payroll-specific bindings keep their distinct historical provenance.
 return not exists(select 1 from private.attendance_v2_privilege_bindings b join private.attendance_v2_worker_binding_case_applications x on x.binding_version=b.version
  join private.attendance_v2_worker_binding_cases old on old.case_id=x.case_id
  where (b.organization_id,b.employer_id,b.office_id,b.staff_id)=(c.organization_id,c.employer_id,c.office_id,c.worker_id)
  and x.case_id<>c.case_id and old.action='issue' and private.attendance_v2_privilege_binding_is_current(b.version,p_at));
exception when data_exception or no_data_found or too_many_rows then return false;
end $$;

create function private.admit_attendance_v2_worker_binding_case(p_org uuid,p_employer uuid,p_office uuid,p_issuer bigint,
 p_worker uuid,p_worker_actor uuid,p_action text,p_prior_binding bigint,p_from date,p_until date,
 p_source_basis uuid,p_fingerprint text,p_reason text,p_expires_at timestamptz)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare v_at timestamptz; v_day date; v_mode bigint; v_issuer private.attendance_v2_privilege_events%rowtype;
 v_reviewer jsonb; v_pin jsonb; c private.attendance_v2_worker_binding_cases%rowtype;
 b private.attendance_v2_privilege_bindings%rowtype; old private.attendance_v2_worker_binding_cases%rowtype;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_action not in ('issue','revoke') or p_action is null
 or (p_action='revoke') is distinct from(p_prior_binding is not null) or p_source_basis is null or p_fingerprint is null
 or p_fingerprint!~'^[0-9a-f]{64}$' or p_reason is null or p_reason<>btrim(p_reason) or length(p_reason) not between 1 and 500
 or p_reason~'[[:cntrl:]]' then return null;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
 if not found then return null;end if;
 select m.state_version into v_mode from private.attendance_v2_office_controls m where m.organization_id=p_org
 and (m.mode='formal' or p_action='revoke') for share;
 if v_mode is null then return null;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_source_basis::text,330331));
 v_at:=pg_catalog.clock_timestamp();v_day:=(v_at at time zone 'Asia/Tokyo')::date;
 if p_expires_at is null or p_expires_at<=v_at or p_expires_at>least(v_at+interval '30 minutes',(v_day+1)::timestamp at time zone 'Asia/Tokyo')
 or exists(select 1 from private.attendance_v2_privilege_bindings q where q.scope_basis_id=p_source_basis)
 or exists(select 1 from private.attendance_v2_worker_binding_case_withdrawals q where q.basis_id=p_source_basis)
 then return null;end if;
 v_issuer:=private.attendance_v2_privilege_current_event(p_issuer,v_at);
 if v_issuer.kind is distinct from 'responsible' or (v_issuer.organization_id,v_issuer.employer_id) is distinct from(p_org,p_employer)
 or (private.attendance_v2_office_grant_issuer(p_org,p_office,v_issuer.holder_actor_id,v_at)).version is distinct from p_issuer
 then return null;end if;
 v_reviewer:=private.attendance_v2_ordinary_reviewer_pin(p_org,p_employer,v_at,true);
 if v_reviewer is null then return null;end if;
 if p_action='issue' then
  if p_from is distinct from v_day or p_until is null or not isfinite(p_until) or p_until<=p_from then return null;end if;
  v_pin:=private.attendance_v2_independent_worker_pin(p_org,p_employer,p_worker,p_worker_actor,p_from,p_until,v_at);
  c.binding_id:=pg_catalog.gen_random_uuid();
 else
  select q.* into strict b from private.attendance_v2_privilege_bindings q where q.version=p_prior_binding;
  select q.* into strict old from private.attendance_v2_worker_binding_cases q join private.attendance_v2_worker_binding_case_applications a
   on a.case_id=q.case_id where a.binding_version=b.version and q.action='issue';
  if (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.valid_from,b.valid_until,old.worker_actor_id)
   is distinct from(p_org,p_employer,p_office,p_worker,p_from,p_until,p_worker_actor) then return null;end if;
  v_pin:=pg_catalog.jsonb_build_object('assignmentVersion',b.assignment_version,'employmentVersion',b.employment_version,
   'employmentContractId',old.employment_contract_id,'accountPin',old.worker_account_pin,'personId',old.worker_person_id);
  c.binding_id:=b.binding_id;
 end if;
 if v_pin is null or p_worker_actor in(v_issuer.holder_actor_id,(v_reviewer->>'actorId')::uuid)
 or (v_pin->>'personId')::uuid in(v_issuer.holder_person_id,(v_reviewer->'identity'->>'personId')::uuid)
 or v_issuer.holder_person_id::text=v_reviewer->'identity'->>'personId' then return null;end if;
 c.case_id:=pg_catalog.gen_random_uuid(); c.review_id:=pg_catalog.gen_random_uuid();
 c.organization_id:=p_org;c.employer_id:=p_employer;c.office_id:=p_office;c.mode_version:=v_mode;
 c.issuer_version:=p_issuer;c.issuer_actor_id:=v_issuer.holder_actor_id;c.issuer_person_id:=v_issuer.holder_person_id;
 c.reviewer_actor_id:=(v_reviewer->>'actorId')::uuid;c.reviewer_pin:=v_reviewer;
 c.worker_id:=p_worker;c.worker_actor_id:=p_worker_actor;c.worker_person_id:=(v_pin->>'personId')::uuid;c.worker_account_pin:=v_pin->'accountPin';
 c.assignment_version:=(v_pin->>'assignmentVersion')::bigint;c.employment_version:=(v_pin->>'employmentVersion')::bigint;
 c.employment_contract_id:=(v_pin->>'employmentContractId')::uuid;c.action:=p_action;c.prior_binding:=p_prior_binding;
 c.valid_from:=p_from;c.valid_until:=p_until;c.source_basis_id:=p_source_basis;c.fingerprint:=p_fingerprint;c.reason:=p_reason;
 c.recorded_at:=v_at;c.expires_at:=p_expires_at;
 if not private.attendance_v2_worker_binding_case_valid(c,pg_catalog.clock_timestamp()) then return null;end if;
 insert into private.attendance_v2_worker_binding_cases select c.*;
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome)
 values(p_org,'attendance_v2.worker_binding.admit','attendance_v2_worker_binding_case',c.case_id::text,c.source_basis_id::text,'success');
 return c.case_id;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create function private.withdraw_attendance_v2_worker_binding_case(p_org uuid,p_case uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_worker_binding_cases%rowtype;
begin
 if p_basis is null then return false;end if;
 select * into c from private.attendance_v2_worker_binding_cases q where (q.organization_id,q.case_id)=(p_org,p_case);
 if not found then return false;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
 if not found then return false;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_basis::text,330331));
 if p_basis=c.source_basis_id or exists(select 1 from private.attendance_v2_worker_binding_case_applications a where a.case_id=c.case_id)
 or exists(select 1 from private.attendance_v2_worker_binding_cases q where q.source_basis_id=p_basis)
 or exists(select 1 from private.attendance_v2_privilege_bindings b where b.scope_basis_id=p_basis)
 then return false;end if;
 insert into private.attendance_v2_worker_binding_case_withdrawals values(c.case_id,p_basis,pg_catalog.clock_timestamp());
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome) values(p_org,'attendance_v2.worker_binding.withdraw','attendance_v2_worker_binding_case',c.case_id::text,p_basis::text,'success');return true;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

-- All private owner maintenance calls are closed to Web, service and MCP.
revoke all on function private.attendance_v2_independent_worker_pin(uuid,uuid,uuid,uuid,date,date,timestamptz),
 private.attendance_v2_independent_worker_binding_current(bigint,timestamptz),
 private.attendance_v2_worker_binding_case_valid(private.attendance_v2_worker_binding_cases,timestamptz),
 private.admit_attendance_v2_worker_binding_case(uuid,uuid,uuid,bigint,uuid,uuid,text,bigint,date,date,uuid,text,text,timestamptz),
 private.withdraw_attendance_v2_worker_binding_case(uuid,uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
