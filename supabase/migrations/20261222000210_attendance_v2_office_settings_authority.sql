-- #510, formal browser control of two non-personal office settings purposes.
-- The existing immutable ledger and original auth/audit trigger stay in force.
-- No binding, decision, reviewer, operating setting or authority is seeded.
alter table private.attendance_v2_privilege_decisions drop constraint attendance_v2_privilege_decisions_operation_check;
alter table private.attendance_v2_privilege_decisions add constraint attendance_v2_privilege_decisions_operation_check
  check (operation in ('read-office-settings','configure-office-settings','attendance-view-own','attendance-view-detail',
    'attendance-request-own-correction','attendance-approve','attendance-finalize','payroll-finalize',
    'payroll-simulate','payroll-view-simulation','payroll-export-formal','payroll-retrieve-output','recalculate'));

do $$
declare old_constraint name;
begin
  select c.conname into strict old_constraint from pg_catalog.pg_constraint c
    where c.conrelid='private.attendance_v2_privilege_events'::regclass and c.contype='c'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%read-office-settings%';
  execute pg_catalog.format('alter table private.attendance_v2_privilege_events drop constraint %I',old_constraint);
end $$;
alter table private.attendance_v2_privilege_events add constraint attendance_v2_privilege_events_operation_scope_check
  check ((relation is null) or (relation='office' and subject_person_id is null and operation in ('read-office-settings','configure-office-settings'))
    or (relation in ('own','other') and subject_person_id is not null and operation not in ('read-office-settings','configure-office-settings')));

create or replace function private.attendance_v2_privilege_use_kind(p_operation text,p_relation text)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select coalesce(case p_operation
    when 'read-office-settings' then p_relation='office'
    when 'configure-office-settings' then p_relation='office'
    when 'attendance-view-own' then p_relation='own'
    when 'attendance-request-own-correction' then p_relation='own'
    when 'attendance-view-detail' then p_relation='other'
    else p_operation in ('attendance-approve','attendance-finalize','payroll-finalize','payroll-simulate',
      'payroll-view-simulation','payroll-export-formal','payroll-retrieve-output','recalculate')
      and p_relation in ('own','other')
  end,false);
$$;

-- Independent office grant review is a new, disjoint bound password proof.
alter table public.reauth_grants drop constraint reauth_grants_purpose_check;
alter table public.reauth_grants add constraint reauth_grants_purpose_check check (purpose in (
  'owner_transfer', 'owner_add', 'organization_delete', 'external_secret_change', 'backup_restore',
  'account_password_change', 'account_email_change', 'account_delete', 'account_password_reset', 'mcp_connection',
  'attendance_v2_identity_setup_decision', 'attendance_v2_privilege_decision',
  'attendance_v2_identity_onboarding_review', 'attendance_v2_identity_onboarding_register',
  'attendance_v2_privilege_bootstrap_review', 'attendance_v2_privilege_bootstrap_register','attendance_v2_setup_mode_decision','attendance_v2_office_settings_grant_review'
));
alter table public.reauth_grants drop constraint reauth_grants_attendance_v2_scope_check;
alter table public.reauth_grants add constraint reauth_grants_attendance_v2_scope_check check (
  case
    when purpose = 'attendance_v2_identity_setup_decision' then
      attendance_v2_organization_id is not null and attendance_v2_decision_id is not null
      and attendance_v2_mode_version is not null
      and attendance_v2_mode_version between 1 and 9007199254740991
      and attendance_v2_review_id is null
    when purpose in ('attendance_v2_privilege_decision','attendance_v2_identity_onboarding_review',
      'attendance_v2_identity_onboarding_register','attendance_v2_privilege_bootstrap_review','attendance_v2_privilege_bootstrap_register','attendance_v2_setup_mode_decision','attendance_v2_office_settings_grant_review') then
      attendance_v2_organization_id is not null and attendance_v2_decision_id is not null
      and attendance_v2_mode_version is null and attendance_v2_review_id is not null
    else attendance_v2_organization_id is null and attendance_v2_decision_id is null
      and attendance_v2_mode_version is null and attendance_v2_review_id is null
  end
);
-- Do not widen provider/SSO challenges; they do not carry this scope.
create or replace function private.consume_attendance_v2_bound_reauth(
  p_purpose text, p_organization_id uuid, p_decision_id uuid,
  p_mode_version bigint, p_review_id uuid, p_token text
)
returns boolean language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_session text := auth.jwt()->>'session_id';
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_used uuid;
begin
  if v_actor is null or v_session is null or p_organization_id is null or p_decision_id is null
    or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or not private.attendance_v2_privilege_session_at(v_now)
    or p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$'
    or not coalesce(case
      when p_purpose = 'attendance_v2_identity_setup_decision' then
        p_mode_version between 1 and 9007199254740991 and p_review_id is null
      when p_purpose in ('attendance_v2_privilege_decision','attendance_v2_identity_onboarding_review',
        'attendance_v2_identity_onboarding_register','attendance_v2_privilege_bootstrap_review','attendance_v2_privilege_bootstrap_register','attendance_v2_setup_mode_decision','attendance_v2_office_settings_grant_review')
      then p_mode_version is null and p_review_id is not null
      else false
    end, false) then return false; end if;

  -- Caller holds its own domain and session locks. This UPDATE both locks and
  -- consumes the single matching proof, within the caller's write transaction.
  update public.reauth_grants g set used_at = pg_catalog.clock_timestamp()
    where g.user_id = v_actor and g.auth_session_id = v_session and g.purpose = p_purpose
      and g.attendance_v2_organization_id = p_organization_id and g.attendance_v2_decision_id = p_decision_id
      and g.attendance_v2_mode_version is not distinct from p_mode_version
      and g.attendance_v2_review_id is not distinct from p_review_id
      and g.token_hash = pg_catalog.encode(extensions.digest(p_token,'sha256'),'hex')
      and g.used_at is null and g.expires_at > pg_catalog.clock_timestamp()
    returning g.user_id into v_used;
  return v_used is not null;
end
$$;

create table private.attendance_v2_office_grant_cases (
  case_id uuid primary key default pg_catalog.gen_random_uuid(),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  organization_id uuid not null,
  office_id uuid not null,
  employer_id uuid not null,
  mode_version bigint not null,
  -- These exact references are revalidated under locks; no foreign key may
  -- replace the established append-only ledger's native truncate guard.
  binding_version bigint not null,
  issuer_version bigint not null,
  issuer_actor_id uuid not null,
  issuer_person_id uuid not null,
  issuer_assignment_version bigint not null,
  reviewer_actor_id uuid not null,
  reviewer_staff_id uuid not null,
  reviewer_person_id uuid not null,
  reviewer_identity jsonb not null,
  target_actor_id uuid not null,
  target_staff_id uuid not null,
  target_person_id uuid not null,
  target_identity jsonb not null,
  action text not null check (action in ('issue','revoke-grant')),
  permission text not null check (permission in ('read-office-settings','configure-office-settings')),
  target_record_id uuid not null,
  replaces_version bigint,
  scope_from date not null,
  scope_until date not null check (scope_until>scope_from),
  valid_from date not null,
  valid_until date not null check (valid_until>valid_from),
  recorded_at timestamptz not null,
  expires_at timestamptz not null check (expires_at>recorded_at and expires_at<=recorded_at+interval '30 minutes'),
  reason text not null check (reason=pg_catalog.btrim(reason) and char_length(reason) between 1 and 200 and reason !~ '[[:cntrl:]]'),
  check ((action='revoke-grant')=(replaces_version is not null)),
  check (issuer_actor_id not in (reviewer_actor_id,target_actor_id) and reviewer_actor_id<>target_actor_id
    and issuer_person_id not in (reviewer_person_id,target_person_id) and reviewer_person_id<>target_person_id)
);
create table private.attendance_v2_office_grant_sources (
  source_id uuid primary key default pg_catalog.gen_random_uuid(),
  case_id uuid not null unique references private.attendance_v2_office_grant_cases(case_id),
  organization_id uuid not null,
  independent_basis_id uuid not null unique,
  document_ref uuid not null unique,
  document_fingerprint text not null unique check (document_fingerprint ~ '^[0-9a-f]{64}$'),
  version bigint not null unique default nextval('private.attendance_v2_privilege_version'),
  reviewer_person_id uuid not null,
  admitted_at timestamptz not null,
  expires_at timestamptz not null check (expires_at>admitted_at),
  recorded_by name not null default session_user
);
create table private.attendance_v2_office_grant_source_withdrawals (
  source_id uuid primary key references private.attendance_v2_office_grant_sources(source_id),
  withdrawn_at timestamptz not null,
  basis_id uuid not null unique,
  recorded_by name not null default session_user
);
create table private.attendance_v2_office_grant_confirmations (
  case_id uuid primary key references private.attendance_v2_office_grant_cases(case_id),
  source_id uuid not null unique references private.attendance_v2_office_grant_sources(source_id),
  source_version bigint not null,
  reviewer_actor_id uuid not null,
  reviewer_person_id uuid not null,
  confirmed_at timestamptz not null
);
do $$
declare table_name text;
begin
  foreach table_name in array array['attendance_v2_office_grant_cases','attendance_v2_office_grant_sources',
    'attendance_v2_office_grant_source_withdrawals','attendance_v2_office_grant_confirmations'] loop
    execute pg_catalog.format('alter table private.%I enable row level security',table_name);
    execute pg_catalog.format('alter table private.%I force row level security',table_name);
    execute pg_catalog.format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',table_name);
    execute pg_catalog.format('create trigger immutable_office_grant before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',table_name);
  end loop;
end $$;

-- Historical admission identifies the employer signer. It does not approve
-- a new action: a fresh protected independent source and their live browser
-- confirmation are mandatory. A different/new signer is not inferred.
create function private.attendance_v2_office_grant_reviewer(p_org uuid,p_employer uuid,p_at timestamptz)
returns jsonb language sql stable security invoker set search_path='' as $$
  with candidate as materialized (
    select (i.draft->>'employerSignerActorId')::uuid actor_id,s.staff_id,
      private.resolve_attendance_v2_identity_person_at(p_employer,s.staff_id,(i.draft->>'employerSignerActorId')::uuid,p_at) person_pin
      from private.attendance_v2_identity_onboarding_issues o
      join private.attendance_v2_identity_onboarding_intents i on i.intent_id=o.intent_id
      join private.attendance_v2_identity_onboarding_reviews r on r.intent_id=o.intent_id
      join private.attendance_v2_identity_onboarding_sources src
        on (src.source_id,src.source_version,src.organization_id,src.draft)=(i.source_id,i.source_version,p_org,i.draft)
      join private.attendance_v2_identity_staff s on s.employer_id=p_employer and s.person_id=src.source_issuer_identity_id
      where (o.organization_id,o.employer_id)=(p_org,p_employer) and o.registered_at<=p_at
        and r.independent_basis_id=src.independent_review_basis_id
        and not exists(select 1 from private.attendance_v2_identity_onboarding_source_withdrawals w where w.source_id=src.source_id)
  )
  select pg_catalog.jsonb_build_object('actorId',actor_id,'staffId',staff_id,'identity',person_pin)
    from candidate where person_pin is not null
      and (select count(*) from candidate where person_pin is not null)=1
$$;

-- Resolve a single current direct employer designation; a use grant,
-- delegation, V1 owner or consumer policy is never an issuing authority.
create function private.attendance_v2_office_grant_issuer(p_org uuid,p_office uuid,p_actor uuid,p_at timestamptz)
returns private.attendance_v2_privilege_events language sql stable security invoker set search_path='' as $$
  with candidates as materialized (
    select e.* from private.attendance_v2_privilege_events e join private.attendance_v2_privilege_bindings b on b.version=e.binding_version
    where (e.organization_id,e.holder_actor_id,e.kind)=(p_org,p_actor,'responsible')
      and (b.organization_id,b.employer_id,b.office_id,b.binding_kind)=(p_org,e.employer_id,p_office,'office-settings')
      and (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version
      and private.attendance_v2_privilege_binding_is_current(b.version,p_at)
      and private.attendance_v2_privilege_actor_is_current(e.employer_id,e.holder_staff_id,e.holder_actor_id,e.holder_person_id,
        e.holder_account_version,e.holder_authority_version,e.holder_incident_version,p_at)
  )
  select * from candidates where (select count(*) from candidates)=1
$$;
revoke all on function private.attendance_v2_office_grant_reviewer(uuid,uuid,timestamptz),
  private.attendance_v2_office_grant_issuer(uuid,uuid,uuid,timestamptz) from public,anon,authenticated,service_role,mcp_import;

-- Inputs are selectors for one effect, never a client-supplied grant or approval.
create function public.prepare_attendance_v2_office_settings_grant(
  p_org_id uuid,p_office_id uuid,p_permission text,p_action text,p_target_actor_id uuid,p_target_staff_id uuid,
  p_replace_version bigint,p_valid_from date,p_valid_until date,p_reason text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  e private.attendance_v2_privilege_events%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype;
  old_event private.attendance_v2_privilege_events%rowtype;
  v_actor uuid:=auth.uid(); v_case uuid; v_now timestamptz; v_today date;
  v_mode bigint; v_mode_kind text; v_target jsonb; v_reviewer jsonb; v_reviewer_actor uuid; v_reviewer_staff uuid;
  v_assignment bigint; v_reviewer_assignment bigint; v_issuer_assignment bigint; v_record uuid;
  denied constant jsonb:='{"status":"denied"}'::jsonb; held constant jsonb:='{"status":"held"}'::jsonb;
begin
  if v_actor is null or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or p_permission not in ('read-office-settings','configure-office-settings') or p_permission is null
    or p_action not in ('issue','revoke-grant') or p_action is null or p_target_actor_id is null or p_target_staff_id is null
    or p_reason is null or p_reason<>pg_catalog.btrim(p_reason) or char_length(p_reason) not between 1 and 200 or p_reason~'[[:cntrl:]]'
    or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return denied; end if;
  e:=private.attendance_v2_office_grant_issuer(p_org_id,p_office_id,v_actor,pg_catalog.clock_timestamp());
  if e.version is null then return denied; end if;
  perform 1 from private.attendance_v2_identity_employers r where r.employer_id=e.employer_id for no key update;
  select o.mode,o.state_version into v_mode_kind,v_mode from private.attendance_v2_office_controls o
    where o.organization_id=p_org_id for share;
  if v_mode_kind is distinct from 'formal' or not private.attendance_v2_privilege_lock_session() then return denied; end if;
  perform private.attendance_v2_privilege_bootstrap_issuer_lock(p_org_id,e.employer_id);
  v_reviewer:=private.attendance_v2_office_grant_reviewer(p_org_id,e.employer_id,pg_catalog.clock_timestamp());
  v_reviewer_actor:=(v_reviewer->>'actorId')::uuid; v_reviewer_staff:=(v_reviewer->>'staffId')::uuid;
  if v_reviewer_actor is null or v_actor in (v_reviewer_actor,p_target_actor_id) or p_target_actor_id=v_reviewer_actor then return held; end if;
  perform 1 from auth.users u where u.id in (v_actor,v_reviewer_actor,p_target_actor_id) order by u.id for share;
  perform 1 from public.organization_members l where l.organization_id=p_org_id and l.user_id in (v_actor,v_reviewer_actor,p_target_actor_id)
    order by l.user_id for share;
  -- Lock eligible legacy rows before the final coherent clock sample.
  perform private.attendance_v2_privilege_bootstrap_assignment(p_org_id,e.employer_id,e.holder_staff_id,v_actor,pg_catalog.clock_timestamp());
  perform private.attendance_v2_privilege_bootstrap_assignment(p_org_id,e.employer_id,v_reviewer_staff,v_reviewer_actor,pg_catalog.clock_timestamp());
  perform private.attendance_v2_privilege_bootstrap_assignment(p_org_id,e.employer_id,p_target_staff_id,p_target_actor_id,pg_catalog.clock_timestamp());
  v_now:=pg_catalog.clock_timestamp(); v_today:=(v_now at time zone 'Asia/Tokyo')::date;
  v_issuer_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org_id,e.employer_id,e.holder_staff_id,v_actor,v_now,false);
  if not private.attendance_v2_privilege_session_at(v_now)
    or (private.attendance_v2_office_grant_issuer(p_org_id,p_office_id,v_actor,v_now)).version is distinct from e.version
    or v_issuer_assignment is null
    or not exists(select 1 from public.organization_members l where (l.organization_id,l.user_id)=(p_org_id,v_actor)) then return denied; end if;
  if v_reviewer is distinct from private.attendance_v2_office_grant_reviewer(p_org_id,e.employer_id,v_now)
    or (select count(*) from public.organization_members l where l.organization_id=p_org_id and l.user_id in (v_reviewer_actor,p_target_actor_id))<>2
    then return held; end if;
  v_reviewer_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org_id,e.employer_id,v_reviewer_staff,v_reviewer_actor,v_now,false);
  v_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org_id,e.employer_id,p_target_staff_id,p_target_actor_id,v_now,false);
  v_target:=private.resolve_attendance_v2_identity_person_at(e.employer_id,p_target_staff_id,p_target_actor_id,v_now);
  if v_reviewer_assignment is null or v_assignment is null or v_target is null
    or e.holder_person_id::text in (v_target->>'personId',v_reviewer->'identity'->>'personId')
    or v_target->>'personId'=v_reviewer->'identity'->>'personId' then return held; end if;
  select * into strict b from private.attendance_v2_privilege_bindings where version=e.binding_version;
  if p_action='issue' then
    if p_replace_version is not null or p_valid_from is null or p_valid_until is null or not pg_catalog.isfinite(p_valid_until)
      or p_valid_from<v_today or p_valid_from<b.valid_from or p_valid_from<e.valid_from
      or p_valid_until<=p_valid_from or p_valid_until>b.valid_until or p_valid_until>e.valid_until
      or exists(select 1 from private.attendance_v2_privilege_events f where (f.organization_id,f.employer_id,f.binding_version,f.holder_person_id,f.operation,f.kind)
        =(p_org_id,e.employer_id,e.binding_version,(v_target->>'personId')::uuid,p_permission,'grant') and f.active
        and f.valid_from<p_valid_until and f.valid_until>p_valid_from
        and not exists(select 1 from private.attendance_v2_privilege_events changed where changed.replaces_version=f.version))
      then return held; end if;
    v_record:=pg_catalog.gen_random_uuid();
  else
    if p_valid_from is not null or p_valid_until is not null or p_replace_version is null then return held; end if;
    select f.* into old_event from private.attendance_v2_privilege_events f
      where (f.version,f.organization_id,f.employer_id,f.binding_version,f.holder_actor_id,f.holder_staff_id,f.holder_person_id,f.operation,f.kind,f.relation)
        =(p_replace_version,p_org_id,e.employer_id,e.binding_version,p_target_actor_id,p_target_staff_id,(v_target->>'personId')::uuid,p_permission,'grant','office')
        and f.active and not exists(select 1 from private.attendance_v2_privilege_events changed where changed.replaces_version=f.version);
    if not found then return held; end if;
    p_valid_from:=old_event.valid_from; p_valid_until:=old_event.valid_until; v_record:=old_event.record_id;
  end if;
  begin
    insert into private.attendance_v2_office_grant_cases(organization_id,office_id,employer_id,mode_version,binding_version,issuer_version,
      issuer_actor_id,issuer_person_id,issuer_assignment_version,reviewer_actor_id,reviewer_staff_id,reviewer_person_id,reviewer_identity,
      target_actor_id,target_staff_id,target_person_id,target_identity,action,permission,target_record_id,replaces_version,
      scope_from,scope_until,valid_from,valid_until,recorded_at,expires_at,reason)
    values(p_org_id,p_office_id,e.employer_id,v_mode,e.binding_version,e.version,v_actor,e.holder_person_id,v_issuer_assignment,
      v_reviewer_actor,v_reviewer_staff,(v_reviewer->'identity'->>'personId')::uuid,
      pg_catalog.jsonb_build_object('identity',v_reviewer->'identity','assignmentVersion',v_reviewer_assignment),
      p_target_actor_id,p_target_staff_id,(v_target->>'personId')::uuid,
      pg_catalog.jsonb_build_object('identity',v_target,'assignmentVersion',v_assignment),p_action,p_permission,v_record,p_replace_version,
      coalesce(old_event.scope_from,p_valid_from),coalesce(old_event.scope_until,p_valid_until),p_valid_from,p_valid_until,
      v_now,least(v_now+interval '30 minutes',(v_today+1)::timestamp at time zone 'Asia/Tokyo'),p_reason)
    returning case_id into v_case;
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_org_id,v_actor,'attendance_v2.office_grant.prepare','attendance_v2_office_grant',v_case::text,
      auth.jwt()->>'session_id',v_case::text,'success',pg_catalog.jsonb_build_object('permission',p_permission,'action',p_action));
  exception when integrity_constraint_violation then return held;
  end;
  return pg_catalog.jsonb_build_object('status','prepared','caseId',v_case);
end
$$;

-- Common fresh scope/version facts. This runs after the same sorted locks for
-- browser review, source admission and atomic application.
create function private.attendance_v2_office_grant_case_current(
  c private.attendance_v2_office_grant_cases, p_browser boolean
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
  e private.attendance_v2_privilege_events%rowtype;
  v_at timestamptz; v_today date; v_reviewer jsonb; v_target jsonb;
  v_issuer_assignment bigint; v_reviewer_assignment bigint; v_target_assignment bigint;
begin
  if c.case_id is null or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return false; end if;
  perform 1 from private.attendance_v2_identity_employers f where f.employer_id=c.employer_id for no key update;
  perform 1 from private.attendance_v2_office_controls o where (o.organization_id,o.mode,o.state_version)=
    (c.organization_id,'formal',c.mode_version) for share;
  if not found or (p_browser and not private.attendance_v2_privilege_lock_session()) then return false; end if;
  perform private.attendance_v2_privilege_bootstrap_issuer_lock(c.organization_id,c.employer_id);
  perform 1 from private.attendance_v2_office_grant_sources f where f.case_id=c.case_id for share;
  perform 1 from auth.users u where u.id in (c.issuer_actor_id,c.reviewer_actor_id,c.target_actor_id) order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=c.organization_id
    and m.user_id in (c.issuer_actor_id,c.reviewer_actor_id,c.target_actor_id) order by m.user_id for share;
  if (select count(*) from public.organization_members m where m.organization_id=c.organization_id
    and m.user_id in (c.issuer_actor_id,c.reviewer_actor_id,c.target_actor_id))<>3 then return false; end if;
  perform private.attendance_v2_privilege_bootstrap_lock_assignment_sources(c.organization_id,c.employer_id,
    (c.reviewer_identity->>'assignmentVersion')::bigint,(c.target_identity->>'assignmentVersion')::bigint);
  select f.* into e from private.attendance_v2_privilege_events f where f.version=c.issuer_version;
  if not found then return false; end if;
  perform private.attendance_v2_privilege_bootstrap_lock_assignment_sources(c.organization_id,c.employer_id,c.issuer_assignment_version,null);
  v_at:=pg_catalog.clock_timestamp(); v_today:=(v_at at time zone 'Asia/Tokyo')::date;
  if (p_browser and not private.attendance_v2_privilege_session_at(v_at))
    or v_at<c.recorded_at or v_at>=c.expires_at
    or e.holder_person_id is distinct from c.issuer_person_id
    or (private.attendance_v2_office_grant_issuer(c.organization_id,c.office_id,c.issuer_actor_id,v_at)).version is distinct from c.issuer_version
    or exists(select 1 from private.attendance_v2_privilege_events f where f.decision_id=c.case_id) then return false; end if;
  v_reviewer:=private.attendance_v2_office_grant_reviewer(c.organization_id,c.employer_id,v_at);
  v_target:=private.resolve_attendance_v2_identity_person_at(c.employer_id,c.target_staff_id,c.target_actor_id,v_at);
  v_issuer_assignment:=private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,e.holder_staff_id,c.issuer_actor_id,v_at,false);
  v_reviewer_assignment:=private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,c.reviewer_staff_id,c.reviewer_actor_id,v_at,false);
  v_target_assignment:=private.attendance_v2_privilege_bootstrap_assignment(c.organization_id,c.employer_id,c.target_staff_id,c.target_actor_id,v_at,false);
  if v_issuer_assignment is distinct from c.issuer_assignment_version or v_reviewer_assignment is null or v_target_assignment is null or v_target is null
    or (v_reviewer->>'actorId',v_reviewer->>'staffId',v_reviewer->'identity'->>'personId')
      is distinct from (c.reviewer_actor_id::text,c.reviewer_staff_id::text,c.reviewer_person_id::text)
    or c.reviewer_identity is distinct from pg_catalog.jsonb_build_object('identity',v_reviewer->'identity','assignmentVersion',v_reviewer_assignment)
    or c.target_identity is distinct from pg_catalog.jsonb_build_object('identity',v_target,'assignmentVersion',v_target_assignment)
    or c.action not in ('issue','revoke-grant') or c.permission not in ('read-office-settings','configure-office-settings')
    then return false; end if;
  if c.action='revoke-grant' then
    return exists(select 1 from private.attendance_v2_privilege_events f
      where (f.version,f.organization_id,f.employer_id,f.binding_version,f.record_id,f.holder_person_id,f.operation,f.kind,f.relation)
        =(c.replaces_version,c.organization_id,c.employer_id,c.binding_version,c.target_record_id,c.target_person_id,c.permission,'grant','office')
        and f.active and not exists(select 1 from private.attendance_v2_privilege_events replaced where replaced.replaces_version=f.version));
  end if;
  return c.valid_from>=v_today and c.valid_from>=e.valid_from and c.valid_until<=e.valid_until
    and not exists(select 1 from private.attendance_v2_privilege_events f
      where (f.organization_id,f.employer_id,f.binding_version,f.holder_person_id,f.operation,f.kind)=(c.organization_id,c.employer_id,
        c.binding_version,c.target_person_id,c.permission,'grant') and f.active and f.valid_from<c.valid_until and f.valid_until>c.valid_from
      and not exists(select 1 from private.attendance_v2_privilege_events replaced where replaced.replaces_version=f.version));
end
$$;
revoke all on function private.attendance_v2_office_grant_case_current(private.attendance_v2_office_grant_cases,boolean)
  from public,anon,authenticated,service_role,mcp_import;

-- Maintenance admission binds a reviewed source document to an already
-- authenticated proposed case, not to user-supplied labels or an app role.
-- This function does not create a case, participate as the reviewer, or issue.
create function private.admit_attendance_v2_office_grant_source(
  p_org_id uuid,p_case_id uuid,p_review_id uuid,p_independent_basis_id uuid,p_document_ref uuid,
  p_document_fingerprint text,p_expires_at timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_office_grant_cases%rowtype; v_now timestamptz; v_source uuid;
begin
  select * into c from private.attendance_v2_office_grant_cases f
    where (f.organization_id,f.case_id,f.review_id)=(p_org_id,p_case_id,p_review_id);
  if not found or not private.attendance_v2_office_grant_case_current(c,false) then return null; end if;
  v_now:=pg_catalog.clock_timestamp();
  if p_independent_basis_id is null or p_document_ref is null or p_document_fingerprint is null
    or p_document_fingerprint !~ '^[0-9a-f]{64}$' or p_expires_at is null
    or p_expires_at<=v_now or p_expires_at>c.expires_at then return null; end if;
  begin
    insert into private.attendance_v2_office_grant_sources(case_id,organization_id,independent_basis_id,document_ref,
      document_fingerprint,reviewer_person_id,admitted_at,expires_at)
    values(c.case_id,p_org_id,p_independent_basis_id,p_document_ref,p_document_fingerprint,c.reviewer_person_id,v_now,p_expires_at)
    returning source_id into v_source;
    insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p_org_id,'attendance_v2.office_grant.admit','attendance_v2_office_grant',c.case_id::text,v_source::text,
      'success',pg_catalog.jsonb_build_object('maintenanceRole',session_user));
  exception when integrity_constraint_violation then return null;
  end;
  return v_source;
end
$$;

create function private.withdraw_attendance_v2_office_grant_source(p_org_id uuid,p_source_id uuid,p_basis_id uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_written uuid;
begin
  if p_basis_id is null then return false; end if;
  perform 1 from private.attendance_v2_office_grant_sources f where (f.organization_id,f.source_id)=(p_org_id,p_source_id) for no key update;
  if not found then return false; end if;
  begin
    insert into private.attendance_v2_office_grant_source_withdrawals(source_id,withdrawn_at,basis_id)
    values(p_source_id,pg_catalog.clock_timestamp(),p_basis_id) returning source_id into v_written;
    insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p_org_id,'attendance_v2.office_grant.withdraw','attendance_v2_office_grant',v_written::text,p_basis_id::text,
      'success',pg_catalog.jsonb_build_object('maintenanceRole',session_user));
  exception when integrity_constraint_violation then return false;
  end;
  return true;
end
$$;
revoke all on function private.admit_attendance_v2_office_grant_source(uuid,uuid,uuid,uuid,uuid,text,timestamptz),
  private.withdraw_attendance_v2_office_grant_source(uuid,uuid,uuid) from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_office_grant_state(p_org_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  c private.attendance_v2_office_grant_cases%rowtype;
  s private.attendance_v2_office_grant_sources%rowtype;
  a private.attendance_v2_office_grant_confirmations%rowtype;
  v_actor uuid:=auth.uid(); v_stage text; v_recipient_label text;
  denied constant jsonb:='{"status":"denied"}'::jsonb; held constant jsonb:='{"status":"held"}'::jsonb;
begin
  if v_actor is null or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return denied; end if;
  select * into c from private.attendance_v2_office_grant_cases f where (f.organization_id,f.case_id)=(p_org_id,p_case_id)
    and v_actor in (f.issuer_actor_id,f.reviewer_actor_id);
  if not found then return denied; end if;
  if not private.attendance_v2_office_grant_case_current(c,true) then return denied; end if;
  select * into s from private.attendance_v2_office_grant_sources f where f.case_id=c.case_id and f.organization_id=p_org_id;
  if not found or s.reviewer_person_id is distinct from c.reviewer_person_id or pg_catalog.clock_timestamp()>=s.expires_at
    or exists(select 1 from private.attendance_v2_office_grant_source_withdrawals w where w.source_id=s.source_id)
    then return held; end if;
  select * into a from private.attendance_v2_office_grant_confirmations f where f.case_id=c.case_id;
  if v_actor=c.reviewer_actor_id and a.case_id is null then v_stage:='review';
  elsif v_actor=c.issuer_actor_id and a.case_id is not null and
    (a.source_id,a.source_version,a.reviewer_actor_id,a.reviewer_person_id)=(s.source_id,s.version,c.reviewer_actor_id,c.reviewer_person_id)
    then v_stage:='apply';
  else return held; end if;
  select st.name into v_recipient_label from public.staffs st
    join private.attendance_v2_identity_revisions r on r.legacy_staff_id=st.id
    where r.version=(c.target_identity->>'assignmentVersion')::bigint and st.organization_id=c.organization_id;
  if v_recipient_label is null or v_recipient_label<>pg_catalog.btrim(v_recipient_label)
    or char_length(v_recipient_label) not between 1 and 120 or v_recipient_label~'[[:cntrl:]]'
    or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return denied; end if;
  return pg_catalog.jsonb_build_object('status','ready','caseId',c.case_id,'reviewId',c.review_id,'officeId',c.office_id,
    'action',c.action,'permission',c.permission,'stage',v_stage,'recipientLabel',v_recipient_label,
    'scopeFrom',c.scope_from,'scopeUntil',c.scope_until,'validFrom',c.valid_from,'validUntil',c.valid_until,
    'expiresAt',least(c.expires_at,s.expires_at),'canReauthenticateWithPassword',coalesce(public.current_user_has_password(),false));
end
$$;
revoke all on function private.attendance_v2_office_grant_state(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;

create function public.review_attendance_v2_office_settings_grant(p_org_id uuid,p_case_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_office_grant_state(p_org_id,p_case_id)
$$;

create function private.attendance_v2_office_grant_dispose(
  p_org_id uuid,p_case_id uuid,p_review_id uuid,p_token text,p_stage text
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  c private.attendance_v2_office_grant_cases%rowtype;
  s private.attendance_v2_office_grant_sources%rowtype;
  e private.attendance_v2_privilege_events%rowtype;
  previous private.attendance_v2_privilege_events%rowtype;
  v_state jsonb; v_now timestamptz; v_actor uuid:=auth.uid(); v_purpose text;
  held constant jsonb:='{"status":"held"}'::jsonb;
begin
  v_state:=private.attendance_v2_office_grant_state(p_org_id,p_case_id);
  if v_state->>'status'='denied' then return v_state; end if;
  if p_stage not in ('review','apply') or p_stage is null or v_state->>'stage' is distinct from p_stage
    or v_state->>'status' is distinct from 'ready' or (v_state->>'reviewId')::uuid is distinct from p_review_id
    or (v_state->>'canReauthenticateWithPassword')::boolean is distinct from true then return held; end if;
  select * into strict c from private.attendance_v2_office_grant_cases f where f.case_id=p_case_id;
  select * into strict s from private.attendance_v2_office_grant_sources f where f.case_id=p_case_id;
  v_purpose:=case when p_stage='review' then 'attendance_v2_office_settings_grant_review' else 'attendance_v2_privilege_decision' end;
  begin
    if not private.consume_attendance_v2_bound_reauth(v_purpose,p_org_id,p_case_id,null,p_review_id,p_token) then return held; end if;
    if private.attendance_v2_office_grant_state(p_org_id,p_case_id) is distinct from v_state
      then raise check_violation using message='attendance office settings grant unavailable'; end if;
    v_now:=pg_catalog.clock_timestamp();
    if p_stage='review' then
      insert into private.attendance_v2_office_grant_confirmations(case_id,source_id,source_version,reviewer_actor_id,reviewer_person_id,confirmed_at)
      values(c.case_id,s.source_id,s.version,v_actor,c.reviewer_person_id,v_now);
      insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
      values(p_org_id,v_actor,'attendance_v2.office_grant.review','attendance_v2_office_grant',c.case_id::text,
        auth.jwt()->>'session_id',c.review_id::text,'success',pg_catalog.jsonb_build_object('permission',c.permission,'action',c.action));
    else
      select * into strict e from private.attendance_v2_privilege_events f where f.version=c.issuer_version;
      if c.replaces_version is not null then
        select * into strict previous from private.attendance_v2_privilege_events f where f.version=c.replaces_version;
      end if;
      insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,actor_person_id,
        actor_account_version,actor_authority_version,actor_incident_version,binding_version,target_record_id,
        target_actor_id,target_staff_id,target_person_id,target_account_version,target_authority_version,target_incident_version,
        subject_person_id,operation,relation,independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
      values(c.case_id,c.organization_id,c.employer_id,c.action,e.holder_actor_id,e.holder_staff_id,e.holder_person_id,
        e.holder_account_version,e.holder_authority_version,e.holder_incident_version,c.binding_version,c.target_record_id,
        c.target_actor_id,c.target_staff_id,c.target_person_id,
        coalesce(previous.holder_account_version,(c.target_identity->'identity'->>'accountVersion')::bigint),
        coalesce(previous.holder_authority_version,(c.target_identity->'identity'->>'actorAuthorityVersion')::bigint),
        case when c.replaces_version is not null then previous.holder_incident_version else (c.target_identity->'identity'->>'incidentVersion')::bigint end,
        null,c.permission,'office',s.independent_basis_id,(v_now at time zone 'Asia/Tokyo')::date,v_now,v_now,least(s.expires_at,c.expires_at),c.reason);
      insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,
        holder_actor_id,holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,holder_incident_version,
        operation,relation,binding_version,scope_from,scope_until,valid_from,valid_until,issued_by_person_id,basis_version,replaces_version,mode_version,recorded_at)
      values(c.target_record_id,c.organization_id,c.employer_id,'grant',c.action='issue',c.case_id,c.target_actor_id,c.target_person_id,c.target_staff_id,
        coalesce(previous.holder_account_version,(c.target_identity->'identity'->>'accountVersion')::bigint),
        coalesce(previous.holder_authority_version,(c.target_identity->'identity'->>'actorAuthorityVersion')::bigint),
        case when c.replaces_version is not null then previous.holder_incident_version else (c.target_identity->'identity'->>'incidentVersion')::bigint end,
        c.permission,'office',c.binding_version,c.scope_from,c.scope_until,c.valid_from,c.valid_until,c.issuer_person_id,
        coalesce(previous.basis_version,c.issuer_version),c.replaces_version,c.mode_version,v_now);
    end if;
    if pg_catalog.clock_timestamp()>=least(c.expires_at,s.expires_at)
      or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then
      raise check_violation using message='attendance office settings grant unavailable';
    end if;
  exception when integrity_constraint_violation or invalid_transaction_state or deadlock_detected or serialization_failure then return held;
  end;
  return pg_catalog.jsonb_build_object('status',case when p_stage='review' then 'confirmed' else 'applied' end);
end
$$;
revoke all on function private.attendance_v2_office_grant_dispose(uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role,mcp_import;

create function public.confirm_attendance_v2_office_settings_grant_review(p_org_id uuid,p_case_id uuid,p_review_id uuid,p_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_office_grant_dispose(p_org_id,p_case_id,p_review_id,p_token,'review')
$$;
create function public.apply_attendance_v2_office_settings_grant(p_org_id uuid,p_case_id uuid,p_review_id uuid,p_token text)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_office_grant_dispose(p_org_id,p_case_id,p_review_id,p_token,'apply')
$$;

-- Extending the #535 vocabulary cannot silently create configure delegation
-- or an alternate publisher. The only new configure events are independently
-- reviewed direct cases; existing read/legacy operation behavior is untouched.
create function private.attendance_v2_office_settings_configure_veto()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_office_grant_cases%rowtype;
  s private.attendance_v2_office_grant_sources%rowtype;
  f private.attendance_v2_office_grant_confirmations%rowtype;
begin
  if new.operation is distinct from 'configure-office-settings' then return new; end if;
  select * into c from private.attendance_v2_office_grant_cases a where a.case_id=new.decision_id;
  select * into s from private.attendance_v2_office_grant_sources a where a.case_id=new.decision_id for share;
  select * into f from private.attendance_v2_office_grant_confirmations a where a.case_id=new.decision_id;
  if c.case_id is null or s.source_id is null or f.case_id is null or new.kind is distinct from 'grant' or new.relation is distinct from 'office'
    or auth.uid() is distinct from c.issuer_actor_id or c.permission is distinct from new.operation
    or (c.organization_id,c.employer_id,c.binding_version,c.target_record_id,c.target_person_id,c.replaces_version,c.mode_version)
      is distinct from (new.organization_id,new.employer_id,new.binding_version,new.record_id,new.holder_person_id,new.replaces_version,new.mode_version)
    or (f.source_id,f.source_version,f.reviewer_actor_id,f.reviewer_person_id)
      is distinct from (s.source_id,s.version,c.reviewer_actor_id,c.reviewer_person_id)
    or pg_catalog.clock_timestamp()>=s.expires_at
    or exists(select 1 from private.attendance_v2_office_grant_source_withdrawals w where w.source_id=s.source_id)
    or not private.attendance_v2_office_grant_case_current(c,true)
    then raise check_violation using message='attendance office settings grant unavailable'; end if;
  return new;
end
$$;
create trigger zzz_attendance_v2_office_settings_configure_veto before insert
  on private.attendance_v2_privilege_events for each row execute function private.attendance_v2_office_settings_configure_veto();
revoke all on function private.attendance_v2_office_settings_configure_veto() from public,anon,authenticated,service_role,mcp_import;

create function private.resolve_attendance_v2_office_settings_authority(
  p_org_id uuid,p_office_id uuid,p_employer_id uuid,p_binding_version bigint,p_grant_version bigint,
  p_mode_version bigint,p_permission text,p_from date,p_until date
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  e private.attendance_v2_privilege_events%rowtype;
  f private.attendance_v2_office_grant_sources%rowtype;
  v_actor uuid:=auth.uid(); v_day date; v_at timestamptz; v_pin jsonb; v_new boolean;
begin
  if v_actor is null or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or p_permission not in ('read-office-settings','configure-office-settings') or p_permission is null
    or p_from is null or p_until is null or p_from>=p_until then return null; end if;
  perform 1 from private.attendance_v2_identity_employers r where r.employer_id=p_employer_id for share;
  perform 1 from private.attendance_v2_office_controls o where (o.organization_id,o.mode,o.state_version)=(p_org_id,'formal',p_mode_version) for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
  select e0.* into e from private.attendance_v2_privilege_events e0
    join private.attendance_v2_privilege_bindings b on b.version=e0.binding_version
    where (e0.version,e0.organization_id,e0.employer_id,e0.binding_version,e0.holder_actor_id,e0.operation,e0.kind,e0.relation,
      b.organization_id,b.employer_id,b.office_id,b.binding_kind)
    =(p_grant_version,p_org_id,p_employer_id,p_binding_version,v_actor,p_permission,'grant','office',p_org_id,p_employer_id,p_office_id,'office-settings');
  if not found then return null; end if;
  select exists(select 1 from private.attendance_v2_office_grant_cases c where c.case_id=e.decision_id) into v_new;
  select * into f from private.attendance_v2_office_grant_sources s where s.case_id=e.decision_id for share;
  if (v_new or p_permission='configure-office-settings') and (f.source_id is null
    or not exists(select 1 from private.attendance_v2_office_grant_confirmations c where (c.case_id,c.source_id,c.source_version)=(e.decision_id,f.source_id,f.version))
    or exists(select 1 from private.attendance_v2_office_grant_source_withdrawals w where w.source_id=f.source_id))
    then return null; end if;
  perform 1 from auth.users u where u.id=v_actor and u.deleted_at is null for share;
  perform 1 from public.organization_members m where (m.organization_id,m.user_id)=(p_org_id,v_actor) for share;
  if not found then return null; end if;
  perform private.attendance_v2_privilege_bootstrap_assignment(p_org_id,p_employer_id,e.holder_staff_id,v_actor,pg_catalog.clock_timestamp());
  v_at:=pg_catalog.clock_timestamp(); v_day:=(v_at at time zone 'Asia/Tokyo')::date;
  if private.attendance_v2_privilege_bootstrap_assignment(p_org_id,p_employer_id,e.holder_staff_id,v_actor,v_at,false) is null then return null; end if;
  v_pin:=private.attendance_v2_privilege_read_candidate(p_org_id,p_employer_id,p_grant_version,p_binding_version,p_permission,'office',
    p_from,p_until,p_mode_version,v_day);
  if v_pin is null or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  return v_pin||pg_catalog.jsonb_build_object('organizationId',p_org_id,'officeId',p_office_id,'employerId',p_employer_id,
    'actorId',v_actor,'permission',p_permission);
end
$$;

create function private.authorize_attendance_v2_office_settings_current(
  p_org_id uuid,p_office_id uuid,p_permission text,p_from date,p_until date
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a record; v_pin jsonb; v_winner jsonb; v_count integer:=0;
begin
  if auth.uid() is null or (auth.jwt()->>'client_id') is not null or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
    or p_permission not in ('read-office-settings','configure-office-settings') or p_permission is null then return null; end if;
  for a in select e.version,e.employer_id,e.binding_version,o.state_version from private.attendance_v2_privilege_events e
    join private.attendance_v2_privilege_bindings b on b.version=e.binding_version
    join private.attendance_v2_office_controls o on o.organization_id=e.organization_id and o.mode='formal'
    where (e.organization_id,e.holder_actor_id,e.operation,e.kind,e.relation,b.organization_id,b.office_id,b.binding_kind)
      =(p_org_id,auth.uid(),p_permission,'grant','office',p_org_id,p_office_id,'office-settings')
      and e.active and not exists(select 1 from private.attendance_v2_privilege_events replaced where replaced.replaces_version=e.version)
    order by e.employer_id,e.version limit 17 loop
    v_count:=v_count+1;
    if v_count>16 then return null; end if;
    v_pin:=private.resolve_attendance_v2_office_settings_authority(p_org_id,p_office_id,a.employer_id,a.binding_version,a.version,
      a.state_version,p_permission,p_from,p_until);
    if v_pin is not null then
      if v_winner is not null then return null; end if;
      v_winner:=v_pin;
    end if;
  end loop;
  if v_winner is null then return null; end if;
  -- Even an unsuccessful additional candidate may have waited for a row.
  -- Reuse the exact winning scope at a new current cutoff before returning.
  return private.resolve_attendance_v2_office_settings_authority(p_org_id,p_office_id,(v_winner->>'employerId')::uuid,
    (v_winner->>'bindingVersion')::bigint,(v_winner->>'grantVersion')::bigint,
    (v_winner->>'modeVersion')::bigint,p_permission,p_from,p_until);
end
$$;
revoke all on function private.resolve_attendance_v2_office_settings_authority(uuid,uuid,uuid,bigint,bigint,bigint,text,date,date),
  private.authorize_attendance_v2_office_settings_current(uuid,uuid,text,date,date) from public,anon,authenticated,service_role,mcp_import;

create function public.check_attendance_v2_office_settings_authority(p_org_id uuid,p_office_id uuid,p_permission text)
returns boolean language sql volatile security definer set search_path='' as $$
  with day as (select (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date as today)
  select private.authorize_attendance_v2_office_settings_current(p_org_id,p_office_id,p_permission,today,today+1) is not null from day
$$;

-- The older organization-only preflight keeps its one-grant rule and
-- original authorization contract for original grants. A newly sealed #210
-- read grant always has its protected source rechecked by the exact resolver.
create or replace function public.check_attendance_v2_office_settings_privilege(p_org_id uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  g private.attendance_v2_privilege_events%rowtype;
  v_actor uuid := auth.uid();
  v_today date := (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  v_count bigint;
  v_grant bigint;
  v_mode bigint;
  v_pin jsonb;
  v_office uuid;
  v_grant_after bigint;
begin
  if p_org_id is null or v_actor is null or auth.role() is distinct from 'authenticated'
    or (auth.jwt()->>'client_id') is not null or not private.is_session_active()
    or public.is_org_member(p_org_id) is distinct from true then return false; end if;
  select pg_catalog.count(*),pg_catalog.min(e.version) into v_count,v_grant
    from private.attendance_v2_privilege_events e
    where e.organization_id=p_org_id and e.holder_actor_id=v_actor and e.kind='grant' and e.active
      and e.operation='read-office-settings' and e.relation='office' and e.scope_from<=v_today and e.scope_until>v_today
      and e.valid_from<=v_today and e.valid_until>v_today
      and not exists(select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version);
  -- Never choose one legal employer, office or grant from an ambiguity.
  if v_count<>1 then return false; end if;
  select * into strict g from private.attendance_v2_privilege_events where version=v_grant;
  select c.state_version into v_mode from private.attendance_v2_office_controls c where c.organization_id=p_org_id;
  if exists (select 1 from private.attendance_v2_office_grant_cases c where c.case_id=g.decision_id) then
    select b.office_id into v_office from private.attendance_v2_privilege_bindings b
      where (b.version,b.organization_id,b.employer_id,b.binding_kind)
        =(g.binding_version,p_org_id,g.employer_id,'office-settings');
    if not found then return false; end if;
    v_pin := private.resolve_attendance_v2_office_settings_authority(p_org_id,v_office,g.employer_id,g.binding_version,
      g.version,v_mode,'read-office-settings',v_today,v_today+1);
  else
    v_pin := private.attendance_v2_privilege_read_candidate(p_org_id,g.employer_id,g.version,g.binding_version,
      'read-office-settings','office',v_today,v_today+1,v_mode,v_today);
  end if;
  if v_pin is null then return false; end if;
  -- Another grant for this organization may have been committed while we
  -- waited. The private reader holds the selected employer/mode/session locks.
  select pg_catalog.count(*),pg_catalog.min(e.version) into v_count,v_grant_after from private.attendance_v2_privilege_events e
    where e.organization_id=p_org_id and e.holder_actor_id=v_actor and e.kind='grant' and e.active
      and e.operation='read-office-settings' and e.relation='office' and e.scope_from<=v_today and e.scope_until>v_today
      and e.valid_from<=v_today and e.valid_until>v_today
      and not exists(select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version);
  return v_count=1 and v_grant_after=v_grant and public.is_org_member(p_org_id) is true
    and (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date=v_today
    and private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp());
end
$$;
revoke all on function public.check_attendance_v2_office_settings_privilege(uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.check_attendance_v2_office_settings_privilege(uuid) to authenticated;

revoke all on function public.prepare_attendance_v2_office_settings_grant(uuid,uuid,text,text,uuid,uuid,bigint,date,date,text),
  public.review_attendance_v2_office_settings_grant(uuid,uuid),public.confirm_attendance_v2_office_settings_grant_review(uuid,uuid,uuid,text),
  public.apply_attendance_v2_office_settings_grant(uuid,uuid,uuid,text),public.check_attendance_v2_office_settings_authority(uuid,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.prepare_attendance_v2_office_settings_grant(uuid,uuid,text,text,uuid,uuid,bigint,date,date,text),
  public.review_attendance_v2_office_settings_grant(uuid,uuid),public.confirm_attendance_v2_office_settings_grant_review(uuid,uuid,uuid,text),
  public.apply_attendance_v2_office_settings_grant(uuid,uuid,uuid,text),public.check_attendance_v2_office_settings_authority(uuid,uuid,text)
  to authenticated;
