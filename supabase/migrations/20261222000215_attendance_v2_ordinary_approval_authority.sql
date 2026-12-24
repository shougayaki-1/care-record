-- #291: a direct, separately confirmed decision for each ordinary attendance
-- privilege or an explicitly selected one-stage approval policy. No seeds.
create table private.attendance_v2_ordinary_approval_cases (
  case_id uuid primary key default pg_catalog.gen_random_uuid(),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null,
  mode_version bigint not null, issuer_version bigint not null,
  issuer_actor_id uuid not null, reviewer_actor_id uuid not null, reviewer_pin jsonb not null,
  operation text not null check (operation in ('attendance-view-detail','attendance-approve','attendance-finalize','ordinary-one-stage')),
  action text not null check(action in ('issue','revoke-grant')),
  prior_version bigint,
  binding_version bigint not null,
  worker_id uuid, worker_person_id uuid,
  target_actor_id uuid, target_staff_id uuid, target_pin jsonb, target_assignment_version bigint,
  office_label text not null check (office_label=btrim(office_label) and char_length(office_label) between 1 and 120 and office_label !~ '[[:cntrl:]]'),
  worker_label text check (worker_label=btrim(worker_label) and char_length(worker_label) between 1 and 120 and worker_label !~ '[[:cntrl:]]'),
  target_label text check (target_label=btrim(target_label) and char_length(target_label) between 1 and 120 and target_label !~ '[[:cntrl:]]'),
  scope_from date not null, scope_until date not null,
  valid_from date not null, valid_until date not null,
  evidence_id uuid not null unique, fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'),
  reason text not null check(length(reason) between 1 and 500),
  recorded_at timestamptz not null, expires_at timestamptz not null,
  check(scope_from<scope_until and valid_from<valid_until and recorded_at<expires_at),
  check((action='revoke-grant')=(prior_version is not null)),
  check(issuer_actor_id<>reviewer_actor_id and review_id<>case_id),
  check(case when operation='ordinary-one-stage' then action='issue' and worker_id is null and worker_person_id is null
    and target_actor_id is null and target_staff_id is null and target_pin is null and target_assignment_version is null
    and worker_label is null and target_label is null
    else worker_id is not null and worker_person_id is not null and target_actor_id is not null
    and target_assignment_version is not null and worker_label is not null and target_label is not null
    and target_staff_id is not null and target_pin is not null and target_actor_id not in (issuer_actor_id,reviewer_actor_id) end)
);
create table private.attendance_v2_ordinary_approval_confirmations (
  case_id uuid primary key references private.attendance_v2_ordinary_approval_cases,
  actor_id uuid not null, confirmed_at timestamptz not null
);
create table private.attendance_v2_ordinary_approval_policies (
  version bigint primary key default pg_catalog.nextval('private.attendance_v2_gate_version'::regclass),
  case_id uuid not null unique references private.attendance_v2_ordinary_approval_confirmations(case_id),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null,
  mode_version bigint not null, binding_version bigint not null,
  scope_from date not null, scope_until date not null,
  valid_from date not null, valid_until date not null, recorded_at timestamptz not null,
  check(scope_from<scope_until and valid_from<valid_until)
);
do $$
declare name text;
begin
  foreach name in array array['attendance_v2_ordinary_approval_cases','attendance_v2_ordinary_approval_confirmations',
    'attendance_v2_ordinary_approval_policies'] loop
    execute pg_catalog.format('alter table private.%I enable row level security',name);
    execute pg_catalog.format('alter table private.%I force row level security',name);
    execute pg_catalog.format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',name);
    execute pg_catalog.format('create trigger immutable_ordinary_approval before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',name);
  end loop;
end $$;

create function private.attendance_v2_ordinary_active_member(p_org uuid,p_actor uuid,p_at timestamptz)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from auth.users u join public.organization_members m on m.user_id=u.id
    join public.organizations o on o.id=m.organization_id
    where (u.id,o.id)=(p_actor,p_org) and o.deleted_at is null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=p_at));
$$;

-- #210 identifies the legal signer from protected historical evidence.
-- For ordinary grant issuance they must also have a current approved
-- employment/assignment and actual tenant membership, not only an account.
create function private.attendance_v2_ordinary_reviewer_pin(p_org uuid,p_employer uuid,p_at timestamptz,p_lock boolean default true)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare legal jsonb; assignment bigint; legal_actor uuid; legal_staff uuid; checker uuid; now_at timestamptz;
begin
  now_at:=p_at;
  if p_lock then
    checker:=private.attendance_v2_privilege_bootstrap_issuer_lock(p_org,p_employer);
    if checker is null then return null; end if;
  end if;
  legal:=private.attendance_v2_office_grant_reviewer(p_org,p_employer,p_at);
  if legal is null then return null; end if;
  legal_actor:=(legal->>'actorId')::uuid; legal_staff:=(legal->>'staffId')::uuid;
  if p_lock then
    perform 1 from auth.users u where u.id in (legal_actor,checker) order by u.id for share;
    perform 1 from public.organization_members m where (m.organization_id,m.user_id)=(p_org,legal_actor) for share;
    if not found then return null; end if;
    now_at:=pg_catalog.clock_timestamp();
  end if;
  assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org,p_employer,legal_staff,legal_actor,now_at,p_lock);
  if p_lock then now_at:=pg_catalog.clock_timestamp(); end if;
  if assignment is null or not private.attendance_v2_ordinary_active_member(p_org,legal_actor,now_at)
    or legal is distinct from private.attendance_v2_office_grant_reviewer(p_org,p_employer,now_at)
    or assignment is distinct from private.attendance_v2_privilege_bootstrap_assignment(p_org,p_employer,legal_staff,legal_actor,now_at,false)
    then return null; end if;
  return (legal #- '{identity,authorizationDate}')||pg_catalog.jsonb_build_object('assignmentVersion',assignment);
end $$;

create function private.attendance_v2_ordinary_office_label(p_org uuid,p_employer uuid,p_office uuid,p_designation bigint)
returns text language sql stable security invoker set search_path='' as $$
  select c.office_label from private.attendance_v2_privilege_events e
  join private.attendance_v2_privilege_bootstrap_registrations r on (r.decision_id,r.binding_version)=(e.decision_id,e.binding_version)
  join private.attendance_v2_privilege_bootstrap_cases c on c.case_id=r.case_id
  join private.attendance_v2_privilege_bootstrap_confirmations f on f.case_id=c.case_id
  where e.version=p_designation and e.kind='responsible'
    and (c.organization_id,c.employer_id,c.office_id)=(p_org,p_employer,p_office)
    and (c.target_actor_id,c.target_staff_id,c.target_person_id)=(e.holder_actor_id,e.holder_staff_id,e.holder_person_id);
$$;

-- Labels are read-only from the exact active assignment. No raw identifiers
-- are returned; ambiguous identical display names hold rather than guess.
create function private.attendance_v2_ordinary_staff_label(
  p_org uuid,p_employer uuid,p_staff uuid,p_assignment bigint,p_actor uuid,p_at timestamptz,p_lock boolean default true
) returns text language plpgsql volatile security invoker set search_path='' as $$
declare legacy uuid; visible_name text; now_at timestamptz;
begin
  if p_lock then
    perform s.id from private.attendance_v2_identity_live_revisions(p_employer,p_staff,p_at) a
      join public.staffs s on (s.id,s.organization_id)=(a.legacy_staff_id,p_org)
      where (a.organization_id,a.employer_id,a.staff_id,a.version,a.kind)=(p_org,p_employer,p_staff,p_assignment,'assignment')
        and s.deleted_at is null and s.archived_at is null and (p_actor is null or s.user_id=p_actor)
      order by s.id for share of s;
    if not found then return null; end if;
  end if;
  select s.id,btrim(s.name) into legacy,visible_name
  from private.attendance_v2_identity_live_revisions(p_employer,p_staff,p_at) a
    join public.staffs s on (s.id,s.organization_id)=(a.legacy_staff_id,p_org)
    where (a.organization_id,a.employer_id,a.staff_id,a.version,a.kind)=(p_org,p_employer,p_staff,p_assignment,'assignment')
      and s.deleted_at is null and s.archived_at is null and s.user_id is not null
      and (p_actor is null or s.user_id=p_actor)
      and private.resolve_attendance_v2_identity_person_at(p_employer,p_staff,s.user_id,p_at) is not null;
  if not found or visible_name is null or char_length(visible_name) not between 1 and 120 or visible_name ~ '[[:cntrl:]]'
    or exists(select 1 from public.staffs other where other.organization_id=p_org and other.id<>legacy
      and other.deleted_at is null and other.archived_at is null and lower(btrim(other.name))=lower(visible_name))
    then return null; end if;
  now_at:=case when p_lock then pg_catalog.clock_timestamp() else p_at end;
  if not exists(select 1 from private.attendance_v2_identity_live_revisions(p_employer,p_staff,now_at) r
    join public.staffs s on (s.id,s.organization_id)=(r.legacy_staff_id,p_org)
    where (r.organization_id,r.employer_id,r.staff_id,r.version,r.kind)=(p_org,p_employer,p_staff,p_assignment,'assignment')
      and s.id=legacy and s.archived_at is null and s.deleted_at is null
      and private.resolve_attendance_v2_identity_person_at(p_employer,p_staff,s.user_id,now_at) is not null)
  then return null; end if;
  return visible_name;
end $$;

-- No defaults for scope, approver powers or policy. The maintenance-only
-- intake records an independently verified protected document, then two
-- actual people must use their own exact-case password proof to apply it.
create function private.record_attendance_v2_ordinary_approval_case(
  p_org uuid,p_employer uuid,p_office uuid,p_issuer_version bigint,p_binding_version bigint,
  p_operation text,p_action text,p_prior_version bigint,p_target_actor uuid,p_target_staff uuid,
  p_scope_from date,p_scope_until date,p_valid_from date,p_valid_until date,p_evidence uuid,p_fingerprint text,
  p_reason text,p_expires_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare now_at timestamptz; today date; mode_pin bigint; issuer private.attendance_v2_privilege_events%rowtype;
  old_grant private.attendance_v2_privilege_events%rowtype; binding private.attendance_v2_privilege_bindings%rowtype;
  reviewer jsonb; target jsonb; worker_person uuid; key uuid; confirmation_key uuid;
  office_display text; worker_display text; target_display text; target_assignment bigint;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or p_operation is null or p_operation not in ('attendance-view-detail','attendance-approve','attendance-finalize','ordinary-one-stage')
    or p_action is null or p_action not in ('issue','revoke-grant')
    or (p_action='revoke-grant') is distinct from (p_prior_version is not null)
    or not coalesce(isfinite(p_scope_from) and isfinite(p_scope_until) and p_scope_from<p_scope_until
      and isfinite(p_valid_from) and isfinite(p_valid_until) and p_valid_from<p_valid_until,false)
    or p_evidence is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or p_reason is null or p_reason<>btrim(p_reason) or length(p_reason) not between 1 and 500 or p_reason ~ '[[:cntrl:]]'
  then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found then return null; end if;
  select c.state_version into mode_pin from private.attendance_v2_office_controls c where c.organization_id=p_org
    and (c.mode='formal' or p_action='revoke-grant') for share;
  if mode_pin is null then return null; end if;
  now_at:=pg_catalog.clock_timestamp(); today:=(now_at at time zone 'Asia/Tokyo')::date;
  if p_expires_at is null or not isfinite(p_expires_at) or p_expires_at<=now_at
    or p_expires_at>least(now_at+interval '30 minutes',(today+1)::timestamp at time zone 'Asia/Tokyo') then return null; end if;
  issuer:=private.attendance_v2_privilege_current_event(p_issuer_version,now_at);
  if issuer.kind is distinct from 'responsible' or (issuer.organization_id,issuer.employer_id) is distinct from(p_org,p_employer)
    or (private.attendance_v2_office_grant_issuer(p_org,p_office,issuer.holder_actor_id,now_at)).version is distinct from issuer.version
    or not private.attendance_v2_ordinary_active_member(p_org,issuer.holder_actor_id,now_at) then return null; end if;
  reviewer:=private.attendance_v2_ordinary_reviewer_pin(p_org,p_employer,now_at);
  now_at:=pg_catalog.clock_timestamp();
  if (now_at at time zone 'Asia/Tokyo')::date is distinct from today or now_at>=p_expires_at then return null; end if;
  if reviewer is null or reviewer->>'actorId'=issuer.holder_actor_id::text
    or reviewer->'identity'->>'personId'=issuer.holder_person_id::text
    or not exists(select 1 from auth.users u where u.id=(reviewer->>'actorId')::uuid and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=now_at)) then return null; end if;
  select * into binding from private.attendance_v2_privilege_bindings b where b.version=p_binding_version
    and (b.organization_id,b.employer_id,b.office_id)=(p_org,p_employer,p_office);
  if not found then return null; end if;
  office_display:=private.attendance_v2_ordinary_office_label(p_org,p_employer,p_office,issuer.version);
  if office_display is null then return null; end if;
  if p_action='issue' and (p_valid_from<>today or p_scope_from<greatest(binding.valid_from,issuer.scope_from)
    or p_scope_until>least(binding.valid_until,issuer.scope_until) or p_valid_until>least(binding.valid_until,issuer.valid_until)
    or not private.attendance_v2_privilege_binding_is_current(binding.version,now_at)) then return null; end if;
  if p_operation='ordinary-one-stage' then
    if p_action<>'issue' or p_target_staff is not null or p_target_actor is not null or binding.binding_kind<>'office-settings'
      or (private.attendance_v2_office_source_scope(p_org,p_employer,p_scope_from,p_scope_until)->>'bindingVersion')::bigint
        is distinct from binding.version then return null; end if;
  else
    if p_target_actor is null or p_target_staff is null or binding.binding_kind<>'worker' then return null; end if;
    select s.person_id into worker_person from private.attendance_v2_identity_staff s
      where (s.employer_id,s.staff_id)=(p_employer,binding.staff_id);
    if worker_person is null or worker_person=issuer.holder_person_id
      or worker_person::text=reviewer->'identity'->>'personId' then return null; end if;
    if p_action='issue' then
      target:=private.resolve_attendance_v2_identity_person_at(p_employer,p_target_staff,p_target_actor,now_at);
      target_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org,p_employer,p_target_staff,p_target_actor,now_at,true);
      worker_display:=private.attendance_v2_ordinary_staff_label(p_org,p_employer,binding.staff_id,binding.assignment_version,null,now_at);
      target_display:=private.attendance_v2_ordinary_staff_label(p_org,p_employer,p_target_staff,target_assignment,p_target_actor,now_at);
      if target is null or target_assignment is null or worker_display is null or target_display is null
        or not private.attendance_v2_ordinary_active_member(p_org,p_target_actor,pg_catalog.clock_timestamp()) then return null; end if;
    else
      select e.* into old_grant from private.attendance_v2_privilege_events e
        join private.attendance_v2_ordinary_approval_cases c on c.case_id=e.decision_id and c.action='issue'
        where e.version=p_prior_version and e.active and not exists(
          select 1 from private.attendance_v2_privilege_events later where later.replaces_version=e.version);
      if not found or (old_grant.organization_id,old_grant.employer_id,old_grant.binding_version,old_grant.operation,
          old_grant.holder_actor_id,old_grant.holder_staff_id,old_grant.scope_from,old_grant.scope_until,old_grant.valid_from,old_grant.valid_until)
        is distinct from (p_org,p_employer,p_binding_version,p_operation,p_target_actor,p_target_staff,p_scope_from,p_scope_until,p_valid_from,p_valid_until)
        then return null; end if;
      select c.worker_label,c.target_label,c.target_assignment_version into worker_display,target_display,target_assignment
        from private.attendance_v2_ordinary_approval_cases c where c.case_id=old_grant.decision_id and c.action='issue';
      if not found then return null; end if;
      target:=pg_catalog.jsonb_build_object('personId',old_grant.holder_person_id,'accountVersion',old_grant.holder_account_version,
        'actorAuthorityVersion',old_grant.holder_authority_version,'incidentVersion',old_grant.holder_incident_version);
    end if;
    if target->>'personId' is null or (target->>'personId')::uuid in (worker_person,issuer.holder_person_id,
      (reviewer->'identity'->>'personId')::uuid) then return null; end if;
  end if;
  insert into private.attendance_v2_ordinary_approval_cases(organization_id,employer_id,office_id,mode_version,issuer_version,
    issuer_actor_id,reviewer_actor_id,reviewer_pin,operation,action,prior_version,binding_version,worker_id,worker_person_id,
    target_actor_id,target_staff_id,target_pin,target_assignment_version,office_label,worker_label,target_label,
    scope_from,scope_until,valid_from,valid_until,evidence_id,fingerprint,reason,recorded_at,expires_at)
  values(p_org,p_employer,p_office,mode_pin,p_issuer_version,issuer.holder_actor_id,(reviewer->>'actorId')::uuid,
    reviewer,p_operation,p_action,p_prior_version,p_binding_version,binding.staff_id,worker_person,p_target_actor,p_target_staff,target,
    target_assignment,office_display,worker_display,target_display,p_scope_from,p_scope_until,p_valid_from,p_valid_until,p_evidence,p_fingerprint,p_reason,now_at,p_expires_at)
  returning case_id,review_id into key,confirmation_key;
  return pg_catalog.jsonb_build_object('caseId',key,'reviewId',confirmation_key);
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create function private.attendance_v2_ordinary_approval_case_state(p_org uuid,p_case uuid,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_approval_cases%rowtype; issuer private.attendance_v2_privilege_events%rowtype;
  now_at timestamptz; reviewer jsonb; current_mode text; mode_pin bigint; stage text; action_id uuid; checker uuid;
  confirmed boolean; work_assignment bigint; mask constant jsonb:='{"status":"denied"}'::jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return mask; end if;
  select * into c from private.attendance_v2_ordinary_approval_cases a where (a.organization_id,a.case_id)=(p_org,p_case)
    and auth.uid() in (a.issuer_actor_id,a.reviewer_actor_id);
  if not found then return mask; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  end if;
  if not found then return mask; end if;
  select mode,state_version into current_mode,mode_pin from private.attendance_v2_office_controls where organization_id=p_org for share;
  if not private.attendance_v2_privilege_lock_session() then return mask; end if;
  -- Only this browser principal's active workspace is pinned. Do not lock
  -- other profiles or derive role/authority from the workspace selector.
  perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org
    and p.deleted_at is null for share;
  if not found then return mask; end if;
  checker:=private.attendance_v2_privilege_bootstrap_issuer_lock(p_org,c.employer_id);
  if checker is null then return mask; end if;
  perform 1 from auth.users u where u.id in (c.issuer_actor_id,c.reviewer_actor_id,c.target_actor_id,checker) order by u.id for share;
  perform 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
    where m.organization_id=p_org and m.user_id in(c.issuer_actor_id,c.reviewer_actor_id,c.target_actor_id) and o.deleted_at is null
    order by m.user_id for share of m,o;
  now_at:=pg_catalog.clock_timestamp();
  if not private.attendance_v2_manual_initial_session_at(now_at) or now_at>=c.expires_at
    or mode_pin is distinct from c.mode_version or (c.action='issue' and current_mode is distinct from 'formal') then return mask; end if;
  issuer:=private.attendance_v2_office_grant_issuer(p_org,c.office_id,c.issuer_actor_id,now_at);
  reviewer:=private.attendance_v2_ordinary_reviewer_pin(p_org,c.employer_id,now_at);
  now_at:=pg_catalog.clock_timestamp();
  if issuer.version is distinct from c.issuer_version or reviewer is null
    or reviewer is distinct from c.reviewer_pin or now_at>=c.expires_at
    or not private.attendance_v2_manual_initial_session_at(now_at)
    or not private.attendance_v2_ordinary_active_member(p_org,c.issuer_actor_id,now_at)
    or not exists(select 1 from auth.users u where id=c.reviewer_actor_id and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=now_at))
    or (c.action='issue' and (not private.attendance_v2_privilege_binding_is_current(c.binding_version,now_at)
      or (c.target_actor_id is not null and (not private.attendance_v2_ordinary_active_member(p_org,c.target_actor_id,now_at)
        or (private.resolve_attendance_v2_identity_person_at(c.employer_id,c.target_staff_id,c.target_actor_id,now_at)-'authorizationDate')
          is distinct from (c.target_pin-'authorizationDate')))))
  then return mask; end if;
  if private.attendance_v2_ordinary_office_label(p_org,c.employer_id,c.office_id,c.issuer_version) is distinct from c.office_label
    then return mask; end if;
  if c.action='issue' and c.target_actor_id is not null then
    select w.assignment_version into work_assignment from private.attendance_v2_privilege_bindings w where w.version=c.binding_version;
    if private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.worker_id,work_assignment,null,now_at) is distinct from c.worker_label
      or private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.target_staff_id,c.target_assignment_version,c.target_actor_id,now_at)
        is distinct from c.target_label then return mask; end if;
  end if;
  -- All potential waits over. The #207 custody source is still locked;
  -- re-resolve #210 authoritative signer/withdrawal/assignment and the
  -- current issuer before releasing any personal display or making a write.
  now_at:=pg_catalog.clock_timestamp();
  if now_at>=c.expires_at or not private.attendance_v2_manual_initial_session_at(now_at)
    or not private.attendance_v2_ordinary_active_member(p_org,c.issuer_actor_id,now_at)
    or (private.attendance_v2_office_grant_issuer(p_org,c.office_id,c.issuer_actor_id,now_at)).version is distinct from c.issuer_version
    or private.attendance_v2_ordinary_reviewer_pin(p_org,c.employer_id,now_at,false) is distinct from c.reviewer_pin
    or private.attendance_v2_ordinary_office_label(p_org,c.employer_id,c.office_id,c.issuer_version) is distinct from c.office_label
    or (c.action='issue' and (not private.attendance_v2_privilege_binding_is_current(c.binding_version,now_at)
      or (now_at at time zone 'Asia/Tokyo')::date not between c.valid_from and c.valid_until-1
      or (c.target_actor_id is not null and (not private.attendance_v2_ordinary_active_member(p_org,c.target_actor_id,now_at)
        or (private.resolve_attendance_v2_identity_person_at(c.employer_id,c.target_staff_id,c.target_actor_id,now_at)-'authorizationDate')
          is distinct from (c.target_pin-'authorizationDate')
        or private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.worker_id,work_assignment,null,now_at,false) is distinct from c.worker_label
        or private.attendance_v2_ordinary_staff_label(p_org,c.employer_id,c.target_staff_id,c.target_assignment_version,c.target_actor_id,now_at,false)
          is distinct from c.target_label))))
    then return mask; end if;
  if c.action='issue' and c.operation='ordinary-one-stage' and exists(
    select 1 from private.attendance_v2_ordinary_approval_policies p where (p.organization_id,p.employer_id,p.office_id)=(p_org,c.employer_id,c.office_id)
      and p.scope_from<c.scope_until and c.scope_from<p.scope_until and p.case_id<>c.case_id
  ) then return '{"status":"held"}'::jsonb; end if;
  if exists(select 1 from private.attendance_v2_privilege_decisions d where d.decision_id=p_case)
    or exists(select 1 from private.attendance_v2_ordinary_approval_policies p where p.case_id=p_case)
  then return '{"status":"applied"}'::jsonb; end if;
  select exists(select 1 from private.attendance_v2_ordinary_approval_confirmations x where x.case_id=p_case and x.actor_id=c.reviewer_actor_id) into confirmed;
  if auth.uid()=c.reviewer_actor_id and confirmed then return '{"status":"confirmed"}'::jsonb; end if;
  if auth.uid()=c.issuer_actor_id and not confirmed then return '{"status":"held"}'::jsonb; end if;
  stage:=case when auth.uid()=c.reviewer_actor_id then 'review' else 'apply' end;
  action_id:=case when stage='review' then c.review_id else c.case_id end;
  return pg_catalog.jsonb_build_object('status','ready','stage',stage,'caseId',c.case_id,'reviewId',action_id,
    'operation',c.operation,'action',c.action,'scopeFrom',c.scope_from,'scopeUntil',c.scope_until,'validFrom',c.valid_from,
    'validUntil',c.valid_until,'expiresAt',c.expires_at,'officeLabel',c.office_label,'workerLabel',c.worker_label,
    'targetLabel',c.target_label,'canReauthenticateWithPassword',public.current_user_has_password());
end $$;

create function private.attendance_v2_ordinary_approval_case_step(p_org uuid,p_case uuid,p_review uuid,p_token text,p_stage text)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_ordinary_approval_cases%rowtype; issuer private.attendance_v2_privilege_events%rowtype;
  old_grant private.attendance_v2_privilege_events%rowtype; state jsonb; at_write timestamptz; record_pin uuid;
  held constant jsonb:='{"status":"held"}'::jsonb;
begin
  state:=private.attendance_v2_ordinary_approval_case_state(p_org,p_case,true);
  if state->>'status' is distinct from 'ready' then return state; end if;
  if state->>'stage' is distinct from p_stage or state->>'reviewId' is distinct from p_review::text
    or (state->>'canReauthenticateWithPassword')::boolean is distinct from true
    or not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_org,p_case,null,p_review,p_token)
  then return held; end if;
  if private.attendance_v2_ordinary_approval_case_state(p_org,p_case,true) is distinct from state then raise check_violation; end if;
  select a.* into strict c from private.attendance_v2_ordinary_approval_cases a where a.case_id=p_case;
  at_write:=pg_catalog.clock_timestamp();
  if p_stage='review' then
    insert into private.attendance_v2_ordinary_approval_confirmations(case_id,actor_id,confirmed_at) values(p_case,auth.uid(),at_write);
  elsif c.operation='ordinary-one-stage' then
    insert into private.attendance_v2_ordinary_approval_policies(case_id,organization_id,employer_id,office_id,
      mode_version,binding_version,scope_from,scope_until,valid_from,valid_until,recorded_at)
    values(p_case,p_org,c.employer_id,c.office_id,c.mode_version,c.binding_version,c.scope_from,c.scope_until,c.valid_from,c.valid_until,at_write);
  else
    issuer:=private.attendance_v2_privilege_current_event(c.issuer_version,at_write);
    if c.prior_version is not null then
      select * into strict old_grant from private.attendance_v2_privilege_events q where q.version=c.prior_version;
    end if;
    record_pin:=coalesce(old_grant.record_id,pg_catalog.gen_random_uuid());
    insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,
      actor_person_id,actor_account_version,actor_authority_version,actor_incident_version,binding_version,target_record_id,
      target_actor_id,target_staff_id,target_person_id,target_account_version,target_authority_version,target_incident_version,
      subject_person_id,operation,relation,independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
    values(p_case,p_org,c.employer_id,c.action,issuer.holder_actor_id,issuer.holder_staff_id,issuer.holder_person_id,
      issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version,c.binding_version,record_pin,
      c.target_actor_id,c.target_staff_id,(c.target_pin->>'personId')::uuid,(c.target_pin->>'accountVersion')::bigint,
      (c.target_pin->>'actorAuthorityVersion')::bigint,(c.target_pin->>'incidentVersion')::bigint,c.worker_person_id,c.operation,
      'other',c.evidence_id,(at_write at time zone 'Asia/Tokyo')::date,c.recorded_at,c.recorded_at,c.expires_at,c.reason);
    insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,holder_actor_id,
      holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,holder_incident_version,subject_person_id,operation,
      relation,binding_version,scope_from,scope_until,valid_from,valid_until,issued_by_person_id,basis_version,replaces_version,mode_version,recorded_at)
    values(record_pin,p_org,c.employer_id,'grant',c.action='issue',p_case,c.target_actor_id,(c.target_pin->>'personId')::uuid,
      c.target_staff_id,(c.target_pin->>'accountVersion')::bigint,(c.target_pin->>'actorAuthorityVersion')::bigint,
      (c.target_pin->>'incidentVersion')::bigint,c.worker_person_id,c.operation,'other',c.binding_version,c.scope_from,c.scope_until,
      c.valid_from,c.valid_until,issuer.holder_person_id,coalesce(old_grant.basis_version,issuer.version),c.prior_version,c.mode_version,at_write);
  end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(p_org,auth.uid(),'attendance_v2.ordinary_approval.'||p_stage,'attendance_v2_ordinary_approval_case',p_case::text,
    auth.jwt()->>'session_id',p_review::text,'success',pg_catalog.jsonb_build_object('operation',c.operation,'action',c.action));
  if private.attendance_v2_ordinary_approval_case_state(p_org,p_case,true)->>'status' is distinct from
    (case when p_stage='review' then 'confirmed' else 'applied' end) then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('status',case when p_stage='review' then 'confirmed' else 'applied' end);
exception when integrity_constraint_violation or no_data_found or serialization_failure or deadlock_detected then return held;
end $$;

create function public.read_attendance_v2_ordinary_approval_case(p_organization_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_ordinary_approval_case_state(p_organization_id,p_case_id,false);
$$;
create function public.confirm_attendance_v2_ordinary_approval_case(p_organization_id uuid,p_case_id uuid,p_review_id uuid,p_reauth_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_ordinary_approval_case_step(p_organization_id,p_case_id,p_review_id,p_reauth_token,'review');
$$;
create function public.apply_attendance_v2_ordinary_approval_case(p_organization_id uuid,p_case_id uuid,p_review_id uuid,p_reauth_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_ordinary_approval_case_step(p_organization_id,p_case_id,p_review_id,p_reauth_token,'apply');
$$;

create function private.attendance_v2_ordinary_approval_policy(p_org uuid,p_employer uuid,p_office uuid,p_day date,p_mode bigint,
  p_decision_at timestamptz default null)
returns bigint language sql volatile security invoker set search_path='' as $$
  with scope as materialized (
    select private.attendance_v2_office_source_scope(p_org,p_employer,p_day,p_day+1) pin
    where p_day between date '0001-01-01' and date '9999-12-30'
  ), decision_clock as materialized (
    select coalesce(p_decision_at,pg_catalog.clock_timestamp()) decision_at
  )
  select case when count(*)=1 then min(p.version) end
  from private.attendance_v2_ordinary_approval_policies p cross join scope cross join decision_clock t
  where (p.organization_id,p.employer_id,p.office_id,p.mode_version)=(p_org,p_employer,p_office,p_mode)
    and scope.pin->>'officeId'=p_office::text and (scope.pin->>'bindingVersion')::bigint=p.binding_version
    and p.scope_from<=p_day and p.scope_until>p_day
    and (t.decision_at at time zone 'Asia/Tokyo')::date>=p.valid_from
    and (t.decision_at at time zone 'Asia/Tokyo')::date<p.valid_until
    and p.recorded_at<=t.decision_at;
$$;

revoke all on function private.attendance_v2_ordinary_office_label(uuid,uuid,uuid,bigint),
  private.attendance_v2_ordinary_staff_label(uuid,uuid,uuid,bigint,uuid,timestamptz,boolean),
  private.attendance_v2_ordinary_reviewer_pin(uuid,uuid,timestamptz,boolean),
  private.attendance_v2_ordinary_active_member(uuid,uuid,timestamptz),
  private.record_attendance_v2_ordinary_approval_case(uuid,uuid,uuid,bigint,bigint,text,text,bigint,uuid,uuid,date,date,date,date,uuid,text,text,timestamptz),
  private.attendance_v2_ordinary_approval_case_state(uuid,uuid,boolean),
  private.attendance_v2_ordinary_approval_case_step(uuid,uuid,uuid,text,text),
  private.attendance_v2_ordinary_approval_policy(uuid,uuid,uuid,date,bigint,timestamptz),
  public.read_attendance_v2_ordinary_approval_case(uuid,uuid),
  public.confirm_attendance_v2_ordinary_approval_case(uuid,uuid,uuid,text),
  public.apply_attendance_v2_ordinary_approval_case(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_ordinary_approval_case(uuid,uuid),
  public.confirm_attendance_v2_ordinary_approval_case(uuid,uuid,uuid,text),
  public.apply_attendance_v2_ordinary_approval_case(uuid,uuid,uuid,text) to authenticated;
