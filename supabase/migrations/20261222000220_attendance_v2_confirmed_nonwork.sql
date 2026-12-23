-- #288/#292: one explicit zero is independently confirmed evidence, not a
-- calendar default. Trusted custody admits a verified document; only the exact
-- employer signer may confirm it in a current human browser. No seeds or grants.
create table private.attendance_v2_nonwork_cases (
  case_id uuid primary key default pg_catalog.gen_random_uuid(),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null,
  worker_id uuid not null, legacy_staff_id uuid not null, worker_actor_id uuid not null,
  work_date date not null check(work_date between date '1000-01-01' and date '9999-12-30'),
  kind text not null check(kind in ('confirmed-holiday','confirmed-no-work')),
  evidence_id uuid not null unique,
  evidence_fingerprint text not null check(evidence_fingerprint ~ '^[0-9a-f]{64}$'),
  reviewer_actor_id uuid not null check(reviewer_actor_id<>worker_actor_id),
  pin jsonb not null, mode_version bigint not null check(mode_version between 1 and 9007199254740991),
  recorded_by_role name not null, recorded_at timestamptz not null,
  expires_at timestamptz not null check(expires_at>recorded_at and expires_at<=recorded_at+interval '30 minutes')
);
create index attendance_v2_nonwork_case_day on private.attendance_v2_nonwork_cases
  (organization_id,employer_id,office_id,worker_id,work_date,mode_version);
create table private.attendance_v2_nonwork_confirmations (
  case_id uuid primary key references private.attendance_v2_nonwork_cases(case_id),
  revision bigint generated always as identity (minvalue 1 maxvalue 9007199254740991 no cycle) unique,
  reviewer_actor_id uuid not null, confirmed_at timestamptz not null
);
create table private.attendance_v2_nonwork_withdrawals (
  case_id uuid primary key references private.attendance_v2_nonwork_cases(case_id),
  basis_id uuid not null unique, withdrawn_at timestamptz not null, recorded_by_role name not null
);
alter table private.attendance_v2_nonwork_cases enable row level security;
alter table private.attendance_v2_nonwork_cases force row level security;
alter table private.attendance_v2_nonwork_confirmations enable row level security;
alter table private.attendance_v2_nonwork_confirmations force row level security;
alter table private.attendance_v2_nonwork_withdrawals enable row level security;
alter table private.attendance_v2_nonwork_withdrawals force row level security;
revoke all on private.attendance_v2_nonwork_cases, private.attendance_v2_nonwork_confirmations,
  private.attendance_v2_nonwork_withdrawals from public,anon,authenticated,service_role,mcp_import;
revoke all on sequence private.attendance_v2_nonwork_confirmations_revision_seq from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_nonwork_cases_immutable before update or delete or truncate
  on private.attendance_v2_nonwork_cases for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_nonwork_confirmations_immutable before update or delete or truncate
  on private.attendance_v2_nonwork_confirmations for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_nonwork_withdrawals_immutable before update or delete or truncate
  on private.attendance_v2_nonwork_withdrawals for each statement execute function private.attendance_v2_privilege_immutable();

-- A common employer-first lock order serializes withdrawal and version changes
-- with confirmation/monthly sealing. The clock is sampled after row waits.
create function private.attendance_v2_nonwork_pin(c private.attendance_v2_nonwork_cases)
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
  reviewer_source:=private.attendance_v2_privilege_bootstrap_issuer_lock(c.organization_id,c.employer_id);
  if reviewer_source is null then return null; end if;
  perform 1 from auth.users u where u.id in (c.worker_actor_id,c.reviewer_actor_id,reviewer_source)
    order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=c.organization_id
    and m.user_id in (c.worker_actor_id,c.reviewer_actor_id) order by m.user_id for share;
  t:=pg_catalog.clock_timestamp();
  signer:=private.attendance_v2_office_grant_reviewer(c.organization_id,c.employer_id,t);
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
    or private.attendance_v2_office_grant_reviewer(c.organization_id,c.employer_id,t) is distinct from signer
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
    'officeBindingVersion',office->'bindingVersion','settingRevision',settings->'selectionRevision','settingHeadVersion',settings->'headVersion');
end $$;

create function private.record_attendance_v2_nonwork_case(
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
  signer:=private.attendance_v2_office_grant_reviewer(p_org,p_employer,pg_catalog.clock_timestamp());
  if signer is null then return null; end if;
  c.organization_id:=p_org; c.employer_id:=p_employer; c.office_id:=p_office; c.worker_id:=p_worker;
  c.legacy_staff_id:=p_legacy_staff; c.worker_actor_id:=p_actor; c.work_date:=p_day; c.kind:=p_kind;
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

create function private.attendance_v2_nonwork_case_state(p_org uuid,p_case uuid,p_write boolean)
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
  if private.attendance_v2_nonwork_pin(c) is distinct from c.pin
    or exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=c.case_id)
  then return null; end if;
  t:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_privilege_session_at(t) then return null; end if;
  if exists(select 1 from private.attendance_v2_nonwork_confirmations f where (f.case_id,f.reviewer_actor_id)=(c.case_id,auth.uid()))
    then return '{"status":"confirmed"}'::jsonb; end if;
  if t>=c.expires_at then return null; end if;
  select pg_catalog.btrim(s.name) into person_label from public.staffs s where s.id=c.legacy_staff_id;
  select d.office_label into office_label from private.attendance_v2_office_source_revisions r
    join private.attendance_v2_office_source_decisions d on d.decision_id=r.decision_id
    where (r.organization_id,r.employer_id,r.office_id,r.revision)
      =(c.organization_id,c.employer_id,c.office_id,(c.pin->>'settingRevision')::bigint);
  if person_label is null or char_length(person_label) not between 1 and 100 or person_label ~ '[[:cntrl:]]'
    or office_label is null then return null; end if;
  return pg_catalog.jsonb_build_object('status','ready','caseId',c.case_id,'reviewId',c.review_id,
    'workDate',c.work_date,'kind',c.kind,'workerLabel',person_label,'officeLabel',office_label,'expiresAt',c.expires_at,
    'canReauthenticateWithPassword',public.current_user_has_password());
end $$;

create function public.read_attendance_v2_nonwork_case(p_organization_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_nonwork_case_state(p_organization_id,p_case_id,false)
$$;

create function public.confirm_attendance_v2_nonwork_case(p_organization_id uuid,p_case_id uuid,p_review_id uuid,p_proof text)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_nonwork_cases%rowtype; v jsonb; t timestamptz;
begin
  v:=private.attendance_v2_nonwork_case_state(p_organization_id,p_case_id,true);
  if v->>'status' is distinct from 'ready' or v->>'reviewId' is distinct from p_review_id::text
    or v->'canReauthenticateWithPassword' is distinct from 'true'::jsonb then return false; end if;
  select * into strict c from private.attendance_v2_nonwork_cases q
    where (q.organization_id,q.case_id,q.review_id,q.reviewer_actor_id)=(p_organization_id,p_case_id,p_review_id,auth.uid());
  if exists(select 1 from private.attendance_v2_nonwork_cases x join private.attendance_v2_nonwork_confirmations f using(case_id)
    where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version)
      =(c.organization_id,c.employer_id,c.office_id,c.worker_id,c.work_date,c.mode_version)
      and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=x.case_id)) then return false; end if;
  if not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,p_case_id,null,p_review_id,p_proof)
    then return false; end if;
  if private.attendance_v2_nonwork_case_state(p_organization_id,p_case_id,true) is distinct from v then raise check_violation; end if;
  t:=pg_catalog.clock_timestamp();
  insert into private.attendance_v2_nonwork_confirmations(case_id,reviewer_actor_id,confirmed_at) values(c.case_id,auth.uid(),t);
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.nonwork.confirmed','attendance_v2_nonwork_case',c.case_id::text,
      auth.jwt()->>'session_id',p_review_id::text,'success');
  if t>=c.expires_at or pg_catalog.clock_timestamp()>=c.expires_at
    or private.attendance_v2_nonwork_case_state(p_organization_id,p_case_id,true)->>'status' is distinct from 'confirmed'
    then raise check_violation; end if;
  return true;
exception when no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

create function private.withdraw_attendance_v2_nonwork_case(p_org uuid,p_case uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare e uuid;
begin
  if p_basis is null then return false; end if;
  select c.employer_id into e from private.attendance_v2_nonwork_cases c where (c.organization_id,c.case_id)=(p_org,p_case);
  if not found then return false; end if;
  perform 1 from private.attendance_v2_identity_employers q where q.employer_id=e for no key update;
  if not found then return false; end if;
  insert into private.attendance_v2_nonwork_withdrawals(case_id,basis_id,withdrawn_at,recorded_by_role)
    values(p_case,p_basis,pg_catalog.clock_timestamp(),session_user) on conflict(case_id) do nothing;
  if not found then return false; end if;
  insert into public.audit_events(organization_id,action_type,resource_type,resource_id,outcome)
    values(p_org,'attendance_v2.nonwork.withdrawn','attendance_v2_nonwork_case',p_case::text,'success');
  return true;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

create function private.read_attendance_v2_confirmed_nonwork_day(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_day date,p_mode bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_nonwork_cases%rowtype; fid uuid; rev bigint;
begin
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
  if not found then return null; end if;
  select q.case_id,f.revision into strict fid,rev from private.attendance_v2_nonwork_cases q
    join private.attendance_v2_nonwork_confirmations f using(case_id)
    where (q.organization_id,q.employer_id,q.office_id,q.worker_id,q.work_date,q.mode_version)
      =(p_org,p_employer,p_office,p_worker,p_day,p_mode)
      and f.reviewer_actor_id=q.reviewer_actor_id and f.confirmed_at>=q.recorded_at and f.confirmed_at<q.expires_at
      and not exists(select 1 from private.attendance_v2_nonwork_withdrawals w where w.case_id=q.case_id);
  select * into strict c from private.attendance_v2_nonwork_cases q where q.case_id=fid;
  if private.attendance_v2_nonwork_pin(c) is distinct from c.pin then return null; end if;
  return pg_catalog.jsonb_build_object('day',p_day,'state','confirmed-nonwork','approvedRevision',rev,
    'settingRevision',c.pin->'settingRevision','settingHeadVersion',c.pin->'settingHeadVersion',
    'assignmentVersion',c.pin->'worker'->'assignment','employmentVersion',c.pin->'worker'->'employment',
    'confirmedWorkedSeconds',0,'nonworkKind',c.kind);
exception when no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_nonwork_pin(private.attendance_v2_nonwork_cases),
  private.record_attendance_v2_nonwork_case(uuid,uuid,uuid,uuid,uuid,uuid,date,text,uuid,text,timestamptz),
  private.attendance_v2_nonwork_case_state(uuid,uuid,boolean), private.withdraw_attendance_v2_nonwork_case(uuid,uuid,uuid),
  private.read_attendance_v2_confirmed_nonwork_day(uuid,uuid,uuid,uuid,date,bigint),
  public.read_attendance_v2_nonwork_case(uuid,uuid), public.confirm_attendance_v2_nonwork_case(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_nonwork_case(uuid,uuid),
  public.confirm_attendance_v2_nonwork_case(uuid,uuid,uuid,text) to authenticated;
