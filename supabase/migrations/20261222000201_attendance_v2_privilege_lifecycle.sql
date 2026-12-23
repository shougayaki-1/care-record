-- #510, after #509 00200 and #497 self-read foundations. This is private
-- infrastructure, not a runtime grant, publisher, endpoint or mode switch.
-- Canonical identity is not derived from V1 role names or workspace labels.
create sequence private.attendance_v2_privilege_version as bigint
  minvalue 1 maxvalue 9007199254740991 start with 1 increment by 1 cache 1 no cycle;
revoke all on sequence private.attendance_v2_privilege_version
  from public, anon, authenticated, service_role, mcp_import;

-- A publisher must separately attest office/group. No runtime ACL, rows, seed,
-- fallback to organizations.id as office_id, or placeholder person is supplied.
create table private.attendance_v2_privilege_bindings (
  version bigint primary key check (version between 1 and 9007199254740991),
  binding_id uuid not null,
  organization_id uuid not null,
  employer_id uuid not null references private.attendance_v2_identity_employers(employer_id),
  office_id uuid not null,
  binding_kind text not null check (binding_kind in ('office-settings','worker')),
  staff_id uuid,
  group_id uuid,
  assignment_version bigint references private.attendance_v2_identity_revisions(version),
  employment_version bigint references private.attendance_v2_identity_revisions(version),
  payroll_version bigint references private.attendance_v2_identity_revisions(version),
  scope_basis_id uuid not null,
  valid_from date not null,
  valid_until date not null check (valid_until > valid_from),
  active boolean not null,
  replaces_version bigint unique references private.attendance_v2_privilege_bindings(version),
  foreign key (employer_id, staff_id) references private.attendance_v2_identity_staff(employer_id,staff_id),
  check ((binding_kind='office-settings' and staff_id is null and group_id is null and assignment_version is null
      and employment_version is null and payroll_version is null)
    or (binding_kind='worker' and staff_id is not null and assignment_version is not null and employment_version is not null))
);
create unique index attendance_v2_privilege_one_binding_root
  on private.attendance_v2_privilege_bindings(binding_id) where replaces_version is null;
create index attendance_v2_privilege_bindings_by_employer
  on private.attendance_v2_privilege_bindings(employer_id,organization_id,office_id);

-- Employer decisions are external to the authorization being changed. No
-- decision publisher (including migration owner defaults or legacy roles) is
-- exposed. The private review gate can consume a verified record once.
create table private.attendance_v2_privilege_decisions (
  decision_id uuid primary key,
  organization_id uuid not null,
  employer_id uuid not null references private.attendance_v2_identity_employers(employer_id),
  action text not null check (action in ('initial','replace','recover','end-responsible','delegate','revoke-delegation',
    'issue','revoke-grant','ratify','exception','revoke-exception')),
  actor_id uuid not null,
  actor_staff_id uuid not null,
  actor_person_id uuid not null references private.attendance_v2_identity_people(person_id),
  actor_account_version bigint not null references private.attendance_v2_identity_revisions(version),
  actor_authority_version bigint not null,
  actor_incident_version bigint references private.attendance_v2_identity_incidents(version),
  binding_version bigint not null references private.attendance_v2_privilege_bindings(version),
  expected_inventory_version bigint,
  target_record_id uuid not null,
  target_actor_id uuid not null,
  target_staff_id uuid not null,
  target_person_id uuid not null references private.attendance_v2_identity_people(person_id),
  target_account_version bigint not null references private.attendance_v2_identity_revisions(version),
  target_authority_version bigint not null,
  target_incident_version bigint references private.attendance_v2_identity_incidents(version),
  subject_person_id uuid references private.attendance_v2_identity_people(person_id),
  operation text check (operation in ('read-office-settings','attendance-view-own','attendance-view-detail',
    'attendance-request-own-correction','attendance-approve','attendance-finalize','payroll-finalize',
    'payroll-simulate','payroll-view-simulation','payroll-export-formal','payroll-retrieve-output','recalculate')),
  relation text check (relation in ('own','other','office')),
  independent_source_id uuid not null,
  authorization_date date not null,
  recorded_at timestamptz not null,
  available_at timestamptz not null check (available_at >= recorded_at),
  expires_at timestamptz not null check (expires_at > available_at),
  reason text not null check (pg_catalog.length(pg_catalog.btrim(reason)) between 1 and 500),
  foreign key (employer_id,actor_staff_id) references private.attendance_v2_identity_staff(employer_id,staff_id),
  foreign key (employer_id,target_staff_id) references private.attendance_v2_identity_staff(employer_id,staff_id),
  check (actor_id <> target_actor_id and actor_person_id <> target_person_id),
  check (actor_authority_version between 1 and 9007199254740991 and target_authority_version between 1 and 9007199254740991)
);

-- Immutable version per transition; a revocation retains its original full
-- tuple and leaves business approval, already issued files and history untouched.
create table private.attendance_v2_privilege_events (
  version bigint primary key check (version between 1 and 9007199254740991),
  record_id uuid not null,
  organization_id uuid not null,
  employer_id uuid not null references private.attendance_v2_identity_employers(employer_id),
  kind text not null check (kind in ('responsible','delegation','grant','ratification','exception')),
  active boolean not null,
  decision_id uuid not null unique references private.attendance_v2_privilege_decisions(decision_id),
  holder_actor_id uuid not null,
  holder_person_id uuid not null references private.attendance_v2_identity_people(person_id),
  holder_staff_id uuid not null,
  holder_account_version bigint not null references private.attendance_v2_identity_revisions(version),
  holder_authority_version bigint not null,
  holder_incident_version bigint references private.attendance_v2_identity_incidents(version),
  subject_person_id uuid references private.attendance_v2_identity_people(person_id),
  operation text,
  relation text,
  binding_version bigint not null references private.attendance_v2_privilege_bindings(version),
  scope_from date not null,
  scope_until date not null check (scope_until > scope_from),
  valid_from date not null,
  valid_until date not null check (valid_until > valid_from),
  issued_by_person_id uuid not null references private.attendance_v2_identity_people(person_id),
  basis_version bigint references private.attendance_v2_privilege_events(version),
  ratifies_grant_version bigint references private.attendance_v2_privilege_events(version),
  replaces_version bigint unique references private.attendance_v2_privilege_events(version),
  mode_version bigint not null check (mode_version between 1 and 9007199254740991),
  recorded_at timestamptz not null,
  foreign key (employer_id,holder_staff_id) references private.attendance_v2_identity_staff(employer_id,staff_id),
  check (issued_by_person_id <> holder_person_id),
  check (holder_authority_version between 1 and 9007199254740991),
  check ((kind='responsible' and operation is null and relation is null and subject_person_id is null and basis_version is null and ratifies_grant_version is null)
    or (kind in ('delegation','grant','ratification','exception') and operation is not null and relation is not null and basis_version is not null
      and (kind='ratification') = (ratifies_grant_version is not null))),
  check ((relation is null) or (relation='office' and subject_person_id is null and operation='read-office-settings')
    or (relation in ('own','other') and subject_person_id is not null and operation<>'read-office-settings'))
);
create unique index attendance_v2_privilege_one_record_root
  on private.attendance_v2_privilege_events(record_id) where replaces_version is null;
create index attendance_v2_privilege_events_by_inventory
  on private.attendance_v2_privilege_events(organization_id,employer_id,kind,version);

alter table private.attendance_v2_privilege_bindings enable row level security;
alter table private.attendance_v2_privilege_bindings force row level security;
alter table private.attendance_v2_privilege_decisions enable row level security;
alter table private.attendance_v2_privilege_decisions force row level security;
alter table private.attendance_v2_privilege_events enable row level security;
alter table private.attendance_v2_privilege_events force row level security;
revoke all on table private.attendance_v2_privilege_bindings, private.attendance_v2_privilege_decisions,
  private.attendance_v2_privilege_events from public, anon, authenticated, service_role, mcp_import;

create function private.attendance_v2_privilege_immutable()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise exception using errcode='55000', message='attendance privilege evidence is append-only';
end
$$;
create function private.attendance_v2_privilege_binding_epoch()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare previous private.attendance_v2_privilege_bindings%rowtype;
begin
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=new.employer_id for no key update;
  if new.replaces_version is not null then
    select b.* into previous from private.attendance_v2_privilege_bindings b
    where b.version=new.replaces_version;
    if not found or (previous.binding_id,previous.organization_id,previous.employer_id,previous.office_id,previous.binding_kind,previous.staff_id)
      is distinct from (new.binding_id,new.organization_id,new.employer_id,new.office_id,new.binding_kind,new.staff_id) then
      raise exception using errcode='23514',message='attendance privilege binding lineage differs';
    end if;
  end if;
  if new.binding_kind='worker' and not exists(
    select 1 from private.attendance_v2_identity_revisions a
    join private.attendance_v2_identity_revisions e
      on e.version=new.employment_version and e.kind='employment' and e.state='approved'
      and e.entity_id=a.employment_contract_id and e.staff_id=a.staff_id and e.employer_id=a.employer_id
    where a.version=new.assignment_version
      and a.kind='assignment' and a.state='approved' and a.employer_id=new.employer_id
      and a.organization_id=new.organization_id and a.staff_id=new.staff_id
      and a.effective_from<=new.valid_from and (a.effective_until is null or new.valid_until<=a.effective_until)
      and e.effective_from<=new.valid_from and (e.effective_until is null or new.valid_until<=e.effective_until)
      and (new.payroll_version is null or exists(
        select 1 from private.attendance_v2_identity_revisions p where p.version=new.payroll_version and p.kind='payroll'
          and p.state='approved' and p.staff_id=a.staff_id and p.employer_id=a.employer_id
          and p.employment_contract_id=e.entity_id and p.effective_from<=new.valid_from
          and (p.effective_until is null or new.valid_until<=p.effective_until)))
  ) then
    raise exception using errcode='23514',message='attendance privilege binding lacks canonical assignment';
  end if;
  new.version := pg_catalog.nextval('private.attendance_v2_privilege_version');
  return new;
end
$$;

create trigger attendance_v2_privilege_bindings_append_only before update or delete
  on private.attendance_v2_privilege_bindings for each row execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_privilege_decisions_append_only before update or delete
  on private.attendance_v2_privilege_decisions for each row execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_privilege_events_append_only before update or delete
  on private.attendance_v2_privilege_events for each row execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_privilege_bindings_no_truncate before truncate
  on private.attendance_v2_privilege_bindings for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_privilege_decisions_no_truncate before truncate
  on private.attendance_v2_privilege_decisions for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_privilege_events_no_truncate before truncate
  on private.attendance_v2_privilege_events for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_privilege_bindings_revision before insert
  on private.attendance_v2_privilege_bindings for each row execute function private.attendance_v2_privilege_binding_epoch();

-- Exactly one immutable current row; callers must use the lock shared with
-- identity appenders/mode/privilege publishers when using this to make decisions.
create function private.attendance_v2_privilege_current_event(p_version bigint,p_at timestamptz)
returns private.attendance_v2_privilege_events language sql stable security invoker set search_path = '' as $$
  select e.* from private.attendance_v2_privilege_events e
  where e.version=p_version and e.active and not exists (
    select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version)
  and (p_at at time zone 'Asia/Tokyo')::date >= e.valid_from
  and (p_at at time zone 'Asia/Tokyo')::date < e.valid_until;
$$;

create function private.attendance_v2_privilege_binding_is_current(p_version bigint,p_at timestamptz)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists(
    select 1 from private.attendance_v2_privilege_bindings b where b.version=p_version and b.active
    and not exists(select 1 from private.attendance_v2_privilege_bindings n where n.replaces_version=b.version)
    and (p_at at time zone 'Asia/Tokyo')::date>=b.valid_from
    and (p_at at time zone 'Asia/Tokyo')::date<b.valid_until
    and (b.binding_kind='office-settings' or (
      select pg_catalog.count(*) = (case when b.payroll_version is null then 2 else 3 end)
      from private.attendance_v2_identity_live_revisions(b.employer_id,b.staff_id,p_at) a
      where a.version in (b.assignment_version,b.employment_version,b.payroll_version)
        and a.effective_from<=(p_at at time zone 'Asia/Tokyo')::date
        and (a.effective_until is null or a.effective_until>(p_at at time zone 'Asia/Tokyo')::date)
    ))
  );
$$;

revoke all on function private.attendance_v2_privilege_immutable(), private.attendance_v2_privilege_binding_epoch(),
  private.attendance_v2_privilege_current_event(bigint,timestamptz), private.attendance_v2_privilege_binding_is_current(bigint,timestamptz)
  from public, anon, authenticated, service_role, mcp_import;

-- Preserve the existing active-session gate, and match the scoped session
-- row under the lock (no role or bearer token fallback). The second fresh wall
-- check only vetoes; it cannot approve different authority.
create function private.attendance_v2_privilege_lock_session()
returns boolean language plpgsql security invoker set search_path = '' as $$
declare v_count integer;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or not private.is_session_active() then return false; end if;
  perform 1 from public.user_session_activity s
    where s.user_id=auth.uid() and s.auth_session_id=auth.jwt()->>'session_id' and s.revoked_at is null for share;
  get diagnostics v_count = row_count;
  return v_count=1;
end
$$;
create function private.attendance_v2_privilege_session_at(p_at timestamptz)
returns boolean language sql volatile security invoker set search_path = '' as $$
  select auth.uid() is not null and auth.role()='authenticated' and (auth.jwt()->>'client_id') is null
    and private.is_session_active() and exists (
      select 1 from public.user_session_activity s where s.user_id=auth.uid()
      and s.auth_session_id=auth.jwt()->>'session_id' and s.revoked_at is null
      and s.last_activity>=p_at-interval '24 hours' and s.absolute_expires_at>p_at);
$$;

create function private.attendance_v2_privilege_use_kind(p_operation text,p_relation text)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select coalesce(case p_operation
    when 'read-office-settings' then p_relation='office'
    when 'attendance-view-own' then p_relation='own'
    when 'attendance-request-own-correction' then p_relation='own'
    when 'attendance-view-detail' then p_relation='other'
    else p_operation in ('attendance-approve','attendance-finalize','payroll-finalize','payroll-simulate',
      'payroll-view-simulation','payroll-export-formal','payroll-retrieve-output','recalculate')
      and p_relation in ('own','other')
  end,false);
$$;

-- Scoped #509 resolver, independently of an actor's requested privilege.
create function private.attendance_v2_privilege_actor_is_current(
  p_employer uuid,p_staff uuid,p_actor uuid,p_person uuid,p_account bigint,p_authority bigint,p_incident bigint,p_at timestamptz
)
returns boolean language sql volatile security invoker set search_path = '' as $$
  select coalesce(proof->>'personId'=p_person::text and (proof->>'accountVersion')::bigint=p_account
    and (proof->>'actorAuthorityVersion')::bigint=p_authority
    and (proof->>'authorizationDate')::date=(p_at at time zone 'Asia/Tokyo')::date
    and (proof->>'incidentVersion')::bigint is not distinct from p_incident,false)
  from (select private.resolve_attendance_v2_identity_person_at(p_employer,p_staff,p_actor,p_at) proof) f;
$$;

create function private.attendance_v2_privilege_same_authority(
  left_row private.attendance_v2_privilege_events, right_row private.attendance_v2_privilege_events
)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select (left_row.organization_id,left_row.employer_id,left_row.holder_actor_id,left_row.holder_person_id,
    left_row.holder_staff_id,left_row.holder_account_version,left_row.holder_authority_version,left_row.holder_incident_version,left_row.subject_person_id,
    left_row.binding_version,left_row.operation,left_row.relation,left_row.scope_from,left_row.scope_until)
  is not distinct from
  (right_row.organization_id,right_row.employer_id,right_row.holder_actor_id,right_row.holder_person_id,
    right_row.holder_staff_id,right_row.holder_account_version,right_row.holder_authority_version,right_row.holder_incident_version,right_row.subject_person_id,
    right_row.binding_version,right_row.operation,right_row.relation,right_row.scope_from,right_row.scope_until);
$$;

-- Trusted private append entry uses the employer lock (same order as #509
-- publishers), then #497 mode. Every revoke and grant takes those locks before
-- reading current heads. It has no callable surface for runtime roles.
create function private.attendance_v2_privilege_transition()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  d private.attendance_v2_privilege_decisions%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype;
  old_event private.attendance_v2_privilege_events%rowtype;
  issuer private.attendance_v2_privilege_events%rowtype;
  responsible private.attendance_v2_privilege_events%rowtype;
  ratified private.attendance_v2_privilege_events%rowtype;
  original_delegation private.attendance_v2_privilege_events%rowtype;
  v_mode text;
  v_mode_version bigint;
  v_marker bigint;
  v_active_responsible bigint;
  v_now timestamptz;
  v_today date;
  v_finish timestamptz;
  v_end boolean;
begin
  -- Separate volatile SQL statements after lock acquisition get a current
  -- READ COMMITTED snapshot; a pre-existing REPEATABLE READ snapshot is not fresh.
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then
    raise exception using errcode='25001',message='attendance privilege transition unavailable';
  end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=new.employer_id for no key update;
  if not found then raise exception using errcode='23514',message='attendance privilege transition unavailable'; end if;
  select c.mode,c.state_version into v_mode,v_mode_version from private.attendance_v2_office_controls c
    where c.organization_id=new.organization_id for share;
  if not private.attendance_v2_privilege_lock_session() then
    raise exception using errcode='23514',message='attendance privilege transition unavailable';
  end if;
  v_now := pg_catalog.clock_timestamp();
  v_today := (v_now at time zone 'Asia/Tokyo')::date;
  select * into d from private.attendance_v2_privilege_decisions e where e.decision_id=new.decision_id;
  if not found then raise exception using errcode='23514',message='attendance privilege transition unavailable'; end if;
  v_end := d.action in ('end-responsible','revoke-delegation','revoke-grant','revoke-exception');
  -- Stop must reject issuance, but removing privileges must remain possible.
  if v_mode_version is null or new.mode_version is distinct from v_mode_version or (not v_end and v_mode<>'formal')
    or auth.uid() is distinct from d.actor_id or not private.attendance_v2_privilege_session_at(v_now)
    or (d.organization_id,d.employer_id,d.target_record_id,d.target_actor_id,d.target_person_id,d.target_staff_id,
      d.target_account_version,d.target_authority_version,d.target_incident_version,d.subject_person_id,d.operation,d.relation,d.binding_version,d.actor_person_id)
      is distinct from (new.organization_id,new.employer_id,new.record_id,new.holder_actor_id,new.holder_person_id,new.holder_staff_id,
      new.holder_account_version,new.holder_authority_version,new.holder_incident_version,new.subject_person_id,new.operation,new.relation,new.binding_version,new.issued_by_person_id)
    or d.authorization_date is distinct from v_today or d.recorded_at>=v_now or v_now<d.available_at or v_now>=d.expires_at or d.actor_person_id=new.holder_person_id
    or not private.attendance_v2_privilege_actor_is_current(d.employer_id,d.actor_staff_id,d.actor_id,d.actor_person_id,d.actor_account_version,d.actor_authority_version,d.actor_incident_version,v_now)
    or (not v_end and not private.attendance_v2_privilege_actor_is_current(new.employer_id,new.holder_staff_id,new.holder_actor_id,
      new.holder_person_id,new.holder_account_version,new.holder_authority_version,new.holder_incident_version,v_now)) then
    raise exception using errcode='23514',message='attendance privilege transition unavailable';
  end if;
  select * into b from private.attendance_v2_privilege_bindings q where q.version=new.binding_version;
  if not found or (b.organization_id,b.employer_id) is distinct from (new.organization_id,new.employer_id)
    or (not v_end and (not private.attendance_v2_privilege_binding_is_current(new.binding_version,v_now)
      or new.scope_from<b.valid_from or new.scope_until>b.valid_until or new.valid_from<v_today
      or new.valid_from<b.valid_from or new.valid_until>b.valid_until))
    or (not v_end and new.kind<>'responsible' and (
      (new.relation='office' and b.binding_kind<>'office-settings')
      or (new.operation like 'payroll-%' and b.payroll_version is null)
      or (new.relation in ('own','other') and (b.binding_kind<>'worker' or not exists(
        select 1 from private.attendance_v2_identity_staff s
        where s.employer_id=b.employer_id and s.staff_id=b.staff_id and s.person_id=new.subject_person_id
      )))
    )) or new.active = v_end then
    raise exception using errcode='23514',message='attendance privilege transition unavailable';
  end if;
  if new.replaces_version is not null then
    select * into old_event from private.attendance_v2_privilege_events o where o.version=new.replaces_version
      and o.organization_id=new.organization_id and o.employer_id=new.employer_id and o.record_id=new.record_id
      and o.kind=new.kind and o.active and not exists(
        select 1 from private.attendance_v2_privilege_events n where n.replaces_version=o.version);
    if not found then raise exception using errcode='23514',message='attendance privilege transition unavailable'; end if;
  end if;
  if v_end then
    if new.replaces_version is null or new.kind is distinct from (case d.action when 'end-responsible' then 'responsible'
      when 'revoke-delegation' then 'delegation' when 'revoke-grant' then 'grant' when 'revoke-exception' then 'exception' end)
      or not private.attendance_v2_privilege_same_authority(old_event,new)
      or (new.basis_version,new.ratifies_grant_version,new.valid_from,new.valid_until)
        is distinct from (old_event.basis_version,old_event.ratifies_grant_version,old_event.valid_from,old_event.valid_until) then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
  elsif new.kind='responsible' then
    select pg_catalog.max(e.version), pg_catalog.count(*) filter (where e.active
      and v_today>=e.valid_from and v_today<e.valid_until and not exists(
        select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version)
      and private.attendance_v2_privilege_actor_is_current(e.employer_id,e.holder_staff_id,e.holder_actor_id,
        e.holder_person_id,e.holder_account_version,e.holder_authority_version,e.holder_incident_version,v_now))
    into v_marker,v_active_responsible from private.attendance_v2_privilege_events e
    where e.organization_id=new.organization_id and e.employer_id=new.employer_id and e.kind='responsible';
    if new.valid_from<>v_today or d.expected_inventory_version is distinct from v_marker
      or (d.action='initial' and (v_marker is not null or new.replaces_version is not null))
      or (d.action='recover' and (v_marker is null or v_active_responsible<>0 or new.replaces_version is not null))
      or (d.action='replace' and (v_active_responsible<>1 or old_event.version is null or old_event.holder_person_id=new.holder_person_id
        or old_event.holder_person_id is distinct from d.actor_person_id
        or (private.attendance_v2_privilege_current_event(old_event.version,v_now)).version is null))
      or d.action not in ('initial','recover','replace') then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
  else
    if new.replaces_version is not null or not private.attendance_v2_privilege_use_kind(new.operation,new.relation)
      or new.kind is distinct from (case d.action when 'delegate' then 'delegation' when 'issue' then 'grant'
        when 'ratify' then 'ratification' when 'exception' then 'exception' end) then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
    issuer := private.attendance_v2_privilege_current_event(new.basis_version,v_now);
    if issuer.version is null or (issuer.organization_id,issuer.employer_id,issuer.holder_actor_id,issuer.holder_person_id,
      issuer.holder_staff_id,issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version)
      is distinct from (new.organization_id,new.employer_id,d.actor_id,d.actor_person_id,d.actor_staff_id,
        d.actor_account_version,d.actor_authority_version,d.actor_incident_version)
      or not private.attendance_v2_privilege_actor_is_current(issuer.employer_id,issuer.holder_staff_id,issuer.holder_actor_id,
        issuer.holder_person_id,issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version,v_now)
      or new.valid_from<issuer.valid_from or new.valid_until>issuer.valid_until
      or issuer.holder_person_id=new.holder_person_id then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
    if issuer.kind='delegation' and new.kind='grant' then
      responsible := private.attendance_v2_privilege_current_event(issuer.basis_version,v_now);
      if responsible.version is null or responsible.kind<>'responsible' or responsible.holder_person_id=new.holder_person_id
        or (responsible.organization_id,responsible.employer_id) is distinct from (new.organization_id,new.employer_id)
        or (issuer.binding_version,issuer.operation,issuer.relation,issuer.subject_person_id)
          is distinct from (new.binding_version,new.operation,new.relation,new.subject_person_id)
        or new.scope_from<issuer.scope_from or new.scope_until>issuer.scope_until
        or not private.attendance_v2_privilege_actor_is_current(responsible.employer_id,responsible.holder_staff_id,
            responsible.holder_actor_id,responsible.holder_person_id,responsible.holder_account_version,responsible.holder_authority_version,responsible.holder_incident_version,v_now)
      then raise exception using errcode='23514',message='attendance privilege transition unavailable'; end if;
    elsif issuer.kind<>'responsible' then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
    if (new.kind<>'delegation' and new.relation='own' and new.holder_person_id is distinct from new.subject_person_id)
      or (new.kind<>'delegation' and new.relation='other' and new.holder_person_id=new.subject_person_id)
      or (new.kind='exception' and (new.relation<>'own'
        or new.operation not in ('attendance-approve','attendance-finalize','payroll-finalize'))) then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
    if new.kind='ratification' then
      ratified := private.attendance_v2_privilege_current_event(new.ratifies_grant_version,v_now);
      select * into original_delegation from private.attendance_v2_privilege_events t where t.version=ratified.basis_version;
      if ratified.version is null or ratified.kind<>'grant' or original_delegation.kind is distinct from 'delegation'
        or original_delegation.holder_person_id=d.actor_person_id
        or not private.attendance_v2_privilege_same_authority(ratified,new)
      then raise exception using errcode='23514',message='attendance privilege transition unavailable'; end if;
    end if;
  end if;
  v_finish := pg_catalog.clock_timestamp();
  if (v_finish at time zone 'Asia/Tokyo')::date<>v_today or v_finish>=d.expires_at
    or not private.attendance_v2_privilege_session_at(v_finish)
    or not private.attendance_v2_privilege_actor_is_current(d.employer_id,d.actor_staff_id,d.actor_id,
      d.actor_person_id,d.actor_account_version,d.actor_authority_version,d.actor_incident_version,v_finish)
    or (not v_end and (
      not private.attendance_v2_privilege_binding_is_current(new.binding_version,v_finish)
      or not private.attendance_v2_privilege_actor_is_current(new.employer_id,new.holder_staff_id,new.holder_actor_id,
        new.holder_person_id,new.holder_account_version,new.holder_authority_version,new.holder_incident_version,v_finish)
      or (responsible.version is not null and not private.attendance_v2_privilege_actor_is_current(responsible.employer_id,
        responsible.holder_staff_id,responsible.holder_actor_id,responsible.holder_person_id,responsible.holder_account_version,
        responsible.holder_authority_version,responsible.holder_incident_version,v_finish))
    )) then
    raise exception using errcode='23514',message='attendance privilege transition unavailable';
  end if;
  new.version := pg_catalog.nextval('private.attendance_v2_privilege_version');
  new.recorded_at := v_now;
  return new;
end
$$;

create function private.attendance_v2_privilege_append_audit()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare d private.attendance_v2_privilege_decisions%rowtype;
begin
  select * into strict d from private.attendance_v2_privilege_decisions p where p.decision_id=new.decision_id;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
  values(new.organization_id,d.actor_id,'attendance_v2.privilege.'||d.action,'attendance_v2_privilege',
    new.record_id::text,auth.jwt()->>'session_id',d.decision_id::text,'success',
    pg_catalog.jsonb_build_object('version',new.version,'operation',new.operation));
  -- Full reason, scope, executing actor and decisions remain in the immutable
  -- private evidence. Do not copy target names or free text to general logs.
  return null;
end
$$;
create trigger attendance_v2_privilege_event_transition before insert
  on private.attendance_v2_privilege_events for each row execute function private.attendance_v2_privilege_transition();
create trigger attendance_v2_privilege_event_audit after insert
  on private.attendance_v2_privilege_events for each row execute function private.attendance_v2_privilege_append_audit();

revoke all on function private.attendance_v2_privilege_lock_session(), private.attendance_v2_privilege_session_at(timestamptz),
  private.attendance_v2_privilege_use_kind(text,text), private.attendance_v2_privilege_actor_is_current(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz),
  private.attendance_v2_privilege_same_authority(private.attendance_v2_privilege_events,private.attendance_v2_privilege_events),
  private.attendance_v2_privilege_transition(), private.attendance_v2_privilege_append_audit()
  from public, anon, authenticated, service_role, mcp_import;

-- Fresh private candidate receipt, not data disclosure. A direct web/API
-- session is the only implemented DB channel. Other channels require their
-- own trusted provenance. The final writer would need this same transaction.
create function private.attendance_v2_privilege_read_candidate(
  p_org uuid, p_employer uuid, p_grant bigint, p_binding bigint, p_operation text, p_relation text,
  p_from date, p_until date, p_mode_version bigint, p_authorization_date date
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  g private.attendance_v2_privilege_events%rowtype;
  issuer private.attendance_v2_privilege_events%rowtype;
  d private.attendance_v2_privilege_events%rowtype;
  ratification private.attendance_v2_privilege_events%rowtype;
  old_issuer private.attendance_v2_privilege_events%rowtype;
  binding private.attendance_v2_privilege_bindings%rowtype;
  subject private.attendance_v2_identity_staff%rowtype;
  v_mode text;
  v_version bigint;
  v_count bigint;
  v_ratification bigint;
  v_today date;
  v_now timestamptz;
  v_finish timestamptz;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or auth.uid() is null or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or not private.is_session_active() or p_from is null or p_until is null or p_from>=p_until
    or not private.attendance_v2_privilege_use_kind(p_operation,p_relation) then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
  if not found then return null; end if;
  select c.mode,c.state_version into v_mode,v_version from private.attendance_v2_office_controls c
    where c.organization_id=p_org for share;
  if not private.attendance_v2_privilege_lock_session() then return null; end if;
  v_now := pg_catalog.clock_timestamp();
  v_today := (v_now at time zone 'Asia/Tokyo')::date;
  if v_mode is distinct from 'formal' or v_version is distinct from p_mode_version
    or p_authorization_date is distinct from v_today or not private.attendance_v2_privilege_session_at(v_now) then return null; end if;
  g := private.attendance_v2_privilege_current_event(p_grant,v_now);
  if g.version is null or g.kind<>'grant'
    or (g.organization_id,g.employer_id,g.holder_actor_id,g.binding_version,g.operation,g.relation)
      is distinct from (p_org,p_employer,auth.uid(),p_binding,p_operation,p_relation)
    or p_from<g.scope_from or p_until>g.scope_until
    or not private.attendance_v2_privilege_binding_is_current(g.binding_version,v_now)
    or not private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,
      g.holder_account_version,g.holder_authority_version,g.holder_incident_version,v_now) then return null; end if;
  select * into binding from private.attendance_v2_privilege_bindings b where b.version=g.binding_version;
  if not found or p_from<binding.valid_from or p_until>binding.valid_until then return null; end if;
  if binding.binding_kind='worker' then
    select * into subject from private.attendance_v2_identity_staff s where s.employer_id=g.employer_id and s.staff_id=binding.staff_id;
    if not found or subject.person_id is distinct from g.subject_person_id
      or exists(select 1 from private.attendance_v2_identity_incident_state(g.employer_id,binding.staff_id,p_from,p_until,v_now) i where i.blocked)
      or (g.holder_person_id=subject.person_id) <> (g.relation='own') then return null; end if;
    -- Self exceptions, formal artifact/result versions and separate disclosure
    -- require their own proven evidence and locked writer/scoped reader.
    if g.relation='own' and g.operation in ('attendance-approve','attendance-finalize','payroll-finalize','payroll-export-formal','payroll-retrieve-output') then
      return null;
    end if;
  end if;
  issuer := private.attendance_v2_privilege_current_event(g.basis_version,v_now);
  if issuer.kind='responsible' then
    d := issuer;
  elsif issuer.kind='delegation' and private.attendance_v2_privilege_actor_is_current(issuer.employer_id,issuer.holder_staff_id,
      issuer.holder_actor_id,issuer.holder_person_id,issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version,v_now) then
    d := private.attendance_v2_privilege_current_event(issuer.basis_version,v_now);
  end if;
  if d.version is null or d.kind<>'responsible' or not private.attendance_v2_privilege_actor_is_current(d.employer_id,d.holder_staff_id,
      d.holder_actor_id,d.holder_person_id,d.holder_account_version,d.holder_authority_version,d.holder_incident_version,v_now) then
    select * into old_issuer from private.attendance_v2_privilege_events e where e.version=g.basis_version;
    if old_issuer.kind is distinct from 'delegation' then return null; end if;
    select pg_catalog.count(*),pg_catalog.min(e.version) into v_count,v_ratification
      from private.attendance_v2_privilege_events e
      where e.ratifies_grant_version=g.version
        and (private.attendance_v2_privilege_current_event(e.version,v_now)).version=e.version;
    if v_count<>1 then return null; end if;
    ratification := private.attendance_v2_privilege_current_event(v_ratification,v_now);
    d := private.attendance_v2_privilege_current_event(ratification.basis_version,v_now);
    if d.version is null or d.kind<>'responsible' or not private.attendance_v2_privilege_actor_is_current(d.employer_id,d.holder_staff_id,
      d.holder_actor_id,d.holder_person_id,d.holder_account_version,d.holder_authority_version,d.holder_incident_version,v_now) then return null; end if;
  end if;
  v_finish := pg_catalog.clock_timestamp();
  if (v_finish at time zone 'Asia/Tokyo')::date<>v_today or not private.attendance_v2_privilege_session_at(v_finish)
    or not private.attendance_v2_privilege_binding_is_current(g.binding_version,v_finish)
    or not private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,
        g.holder_person_id,g.holder_account_version,g.holder_authority_version,g.holder_incident_version,v_finish)
    or not private.attendance_v2_privilege_actor_is_current(d.employer_id,d.holder_staff_id,d.holder_actor_id,
        d.holder_person_id,d.holder_account_version,d.holder_authority_version,d.holder_incident_version,v_finish)
    or (v_ratification is null and issuer.kind='delegation' and not private.attendance_v2_privilege_actor_is_current(
        issuer.employer_id,issuer.holder_staff_id,issuer.holder_actor_id,issuer.holder_person_id,issuer.holder_account_version,
        issuer.holder_authority_version,issuer.holder_incident_version,v_finish))
    or (binding.binding_kind='worker' and exists(select 1 from private.attendance_v2_identity_incident_state(
      g.employer_id,binding.staff_id,p_from,p_until,v_finish) i where i.blocked))
  then return null; end if;
  return pg_catalog.jsonb_build_object('modeVersion',v_version,'grantVersion',g.version,'bindingVersion',g.binding_version,
    'designationVersion',d.version,'delegationVersion',case when issuer.kind='delegation' then issuer.version end,
    'ratificationVersion',v_ratification,'actorAccountVersion',g.holder_account_version,
    'actorAuthorityVersion',g.holder_authority_version,
    'authorizationDate',v_today);
end
$$;

revoke all on function private.attendance_v2_privilege_read_candidate(uuid,uuid,bigint,bigint,text,text,date,date,bigint,date)
  from public, anon, authenticated, service_role, mcp_import;
