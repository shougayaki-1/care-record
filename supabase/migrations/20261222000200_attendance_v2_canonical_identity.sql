-- #509: immutable, private V2 employment identity evidence. Nothing is seeded.
-- Runtime roles do not have table, sequence or function privileges. The #510
-- authorization path may consume a scoped proof as one independent input.
create sequence private.attendance_v2_identity_version as bigint
  minvalue 1 maxvalue 9007199254740991 start with 1 increment by 1 cache 1 no cycle;
revoke all on sequence private.attendance_v2_identity_version
  from public, anon, authenticated, service_role, mcp_import;

create table private.attendance_v2_identity_people (
  person_id uuid primary key,
  registered_at timestamptz not null,
  approved_at timestamptz not null check (approved_at >= registered_at),
  approved_by uuid not null,
  approval_basis_id uuid not null
);
create table private.attendance_v2_identity_employers (
  employer_id uuid primary key,
  registered_at timestamptz not null,
  approved_at timestamptz not null check (approved_at >= registered_at),
  approved_by uuid not null,
  approval_basis_id uuid not null
);
create table private.attendance_v2_identity_staff (
  staff_id uuid primary key,
  employer_id uuid not null references private.attendance_v2_identity_employers,
  person_id uuid not null references private.attendance_v2_identity_people,
  registered_at timestamptz not null,
  approved_at timestamptz not null check (approved_at >= registered_at),
  approved_by uuid not null,
  approval_basis_id uuid not null,
  unique (employer_id, person_id),
  unique (employer_id, staff_id)
);

-- One append-only revision chain per entity. An office-local V1 staff record
-- only enters via an approved assignment. We intentionally do not add FK
-- dependencies on retained legacy/Auth rows: V1 removal/retention is unchanged.
create table private.attendance_v2_identity_revisions (
  version bigint primary key check (version between 1 and 9007199254740991),
  kind text not null check (kind in ('employer','staff','employment','payroll','assignment','account')),
  entity_id uuid not null,
  employer_id uuid not null references private.attendance_v2_identity_employers,
  staff_id uuid,
  organization_id uuid,
  legacy_staff_id uuid,
  actor_id uuid,
  employment_contract_id uuid,
  state text not null check (state in ('approved','revoked')),
  effective_from date not null,
  effective_until date check (effective_until > effective_from),
  registered_at timestamptz not null,
  approved_at timestamptz not null check (approved_at >= registered_at),
  approved_by uuid not null,
  approval_basis_id uuid not null,
  replaces_version bigint unique references private.attendance_v2_identity_revisions(version),
  foreign key (employer_id, staff_id) references private.attendance_v2_identity_staff (employer_id, staff_id),
  check (
    ((kind = 'employer' and staff_id is null and entity_id = employer_id) or
      (kind = 'staff' and staff_id is not null and entity_id = staff_id) or
      (kind in ('employment','payroll','assignment','account') and staff_id is not null))
    and ((kind = 'assignment' and organization_id is not null and legacy_staff_id is not null)
         or (kind <> 'assignment' and organization_id is null and legacy_staff_id is null))
    and ((kind = 'account' and actor_id is not null) or (kind <> 'account' and actor_id is null))
    and ((kind in ('payroll','assignment') and employment_contract_id is not null)
         or (kind not in ('payroll','assignment') and employment_contract_id is null))
  )
);
create unique index attendance_v2_identity_one_first_revision
  on private.attendance_v2_identity_revisions (kind, entity_id) where replaces_version is null;
create index attendance_v2_identity_revision_by_subject
  on private.attendance_v2_identity_revisions (employer_id, staff_id, kind);
create index attendance_v2_identity_account_by_actor
  on private.attendance_v2_identity_revisions (employer_id, actor_id, effective_from) where kind = 'account';

-- Quarantine is a separate append-only incident. A cancellation must be
-- explicitly approved; clearing a stop also changes the freshness receipt.
create table private.attendance_v2_identity_incidents (
  version bigint primary key check (version between 1 and 9007199254740991),
  incident_id uuid not null,
  employer_id uuid not null,
  staff_id uuid not null,
  impact_from date not null,
  impact_until date check (impact_until > impact_from),
  state text not null check (state in ('blocked','cleared')),
  registered_at timestamptz not null,
  approved_at timestamptz not null check (approved_at >= registered_at),
  approved_by uuid not null,
  approval_basis_id uuid not null,
  replaces_version bigint unique references private.attendance_v2_identity_incidents(version),
  foreign key (employer_id, staff_id) references private.attendance_v2_identity_staff (employer_id, staff_id)
);
create unique index attendance_v2_identity_one_incident_root
  on private.attendance_v2_identity_incidents (incident_id) where replaces_version is null;
create index attendance_v2_identity_incident_by_subject
  on private.attendance_v2_identity_incidents (employer_id, staff_id);
-- Store the original approved source-version tuple and the actors as issued,
-- separately from the current assign/rebind and without any employee amounts.
create table private.attendance_v2_identity_sealed_basis (
  version bigint primary key check (version between 1 and 9007199254740991),
  organization_id uuid not null,
  employer_id uuid not null,
  staff_id uuid not null,
  record_id uuid not null,
  result_version bigint not null check (result_version between 1 and 9007199254740991),
  period_from date not null,
  period_until date not null check (period_until > period_from),
  assignment_version bigint not null references private.attendance_v2_identity_revisions(version),
  recorded_actor_id uuid not null,
  finalized_actor_id uuid not null,
  finalized_at timestamptz not null,
  input_version uuid not null,
  setting_version uuid not null,
  calendar_version uuid not null,
  rule_version uuid not null,
  rounding_version uuid not null,
  approval_version uuid not null,
  template_version uuid not null,
  unique (organization_id, employer_id, staff_id, record_id, result_version),
  foreign key (employer_id, staff_id) references private.attendance_v2_identity_staff (employer_id, staff_id)
);

-- The former worker grant is not a business grant and does not change
-- retention. No implicit release, renewal, identity reassignment or authorized writer.
create table private.attendance_v2_identity_former_grants (
  version bigint primary key check (version between 1 and 9007199254740991),
  grant_id uuid not null,
  organization_id uuid not null,
  employer_id uuid not null,
  staff_id uuid not null,
  actor_id uuid not null,
  account_version bigint not null references private.attendance_v2_identity_revisions(version),
  actor_authority_version bigint not null check (actor_authority_version between 1 and 9007199254740991),
  ended_employment_version bigint not null references private.attendance_v2_identity_revisions(version),
  first_former_date date not null,
  viewer_days integer not null default 90 check (viewer_days > 0),
  business_revoked_at timestamptz not null,
  extension_until date,
  extension_approved_at timestamptz,
  extension_basis_id uuid,
  check ((extension_until is null and extension_approved_at is null and extension_basis_id is null)
    or (extension_until is not null and extension_approved_at is not null and extension_basis_id is not null
      and extension_until > first_former_date + viewer_days)),
  correction_from date,
  correction_until date,
  correction_basis_id uuid,
  check ((correction_from is null and correction_until is null and correction_basis_id is null)
    or (correction_from is not null and correction_until is not null and correction_basis_id is not null
      and correction_from >= first_former_date and correction_until > correction_from)),
  granted_at timestamptz not null,
  approved_by uuid not null,
  approval_basis_id uuid not null,
  revoked_at timestamptz,
  replaces_version bigint unique references private.attendance_v2_identity_former_grants(version),
  foreign key (employer_id, staff_id) references private.attendance_v2_identity_staff (employer_id, staff_id)
);
create unique index attendance_v2_identity_one_former_root
  on private.attendance_v2_identity_former_grants (grant_id) where replaces_version is null;
create index attendance_v2_identity_former_by_scope
  on private.attendance_v2_identity_former_grants (organization_id, employer_id, staff_id, actor_id);
create table private.attendance_v2_identity_releases (
  version bigint primary key check (version between 1 and 9007199254740991),
  release_id uuid not null,
  sealed_basis_version bigint not null references private.attendance_v2_identity_sealed_basis(version),
  kind text not null check (kind in ('attendance','payroll-statement')),
  released_at timestamptz not null,
  released_by uuid not null,
  release_basis_id uuid not null,
  incident_version bigint references private.attendance_v2_identity_incidents(version),
  revoked_at timestamptz,
  replaces_version bigint unique references private.attendance_v2_identity_releases(version)
);
create unique index attendance_v2_identity_one_release_root
  on private.attendance_v2_identity_releases (release_id) where replaces_version is null;
create index attendance_v2_identity_release_by_basis
  on private.attendance_v2_identity_releases (sealed_basis_version);

-- Correction is an immutable request, not a correction/approval of hours.
-- Its admission has a separate window and does not rely on viewing expiry or retention.
-- There is no runtime insert privilege or automatic processor.
create table private.attendance_v2_identity_correction_requests (
  version bigint primary key check (version between 1 and 9007199254740991),
  request_id uuid not null unique,
  organization_id uuid not null,
  employer_id uuid not null,
  staff_id uuid not null,
  actor_id uuid not null,
  grant_version bigint not null references private.attendance_v2_identity_former_grants(version),
  target_from date not null,
  target_until date not null check (target_until > target_from),
  submitted_at timestamptz not null,
  request_basis_id uuid not null,
  foreign key (employer_id, staff_id) references private.attendance_v2_identity_staff (employer_id,staff_id)
);

create function private.attendance_v2_identity_new_version()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  prev_revision private.attendance_v2_identity_revisions;
  prev_incident private.attendance_v2_identity_incidents;
  prev_grant private.attendance_v2_identity_former_grants;
  prev_release private.attendance_v2_identity_releases;
  lock_employer uuid;
  lock_staff uuid;
  observed_at timestamptz;
  observed_day date;
begin
  if tg_table_name = 'attendance_v2_identity_releases' then
    select employer_id, staff_id into lock_employer, lock_staff
    from private.attendance_v2_identity_sealed_basis where version = new.sealed_basis_version;
  else
    lock_employer := new.employer_id;
    lock_staff := new.staff_id;
  end if;
  -- Future transactional consumers can lock in the same order FOR SHARE,
  -- then read fresh evidence. This includes quarantine and publication flips.
  perform 1 from private.attendance_v2_identity_employers where employer_id = lock_employer for no key update;
  if lock_staff is not null then
    perform 1 from private.attendance_v2_identity_staff
    where employer_id = lock_employer and staff_id = lock_staff for no key update;
  end if;
  new.version := pg_catalog.nextval('private.attendance_v2_identity_version'::regclass);
  if tg_table_name = 'attendance_v2_identity_revisions' then
    -- Approval is attested evidence, not a scheduled business-effective date.
    -- A newly apparent approval must correspond to an append event and new pin.
    if new.approved_at > pg_catalog.clock_timestamp() then
      raise check_violation using message = 'identity approval is not yet attested';
    end if;
    if new.replaces_version is not null then
      select * into prev_revision from private.attendance_v2_identity_revisions where version = new.replaces_version;
      if not found or (new.kind, new.entity_id, new.employer_id, new.staff_id,
        new.organization_id, new.legacy_staff_id, new.actor_id, new.employment_contract_id)
        is distinct from (prev_revision.kind, prev_revision.entity_id, prev_revision.employer_id, prev_revision.staff_id,
        prev_revision.organization_id, prev_revision.legacy_staff_id, prev_revision.actor_id, prev_revision.employment_contract_id)
        or new.registered_at < prev_revision.registered_at or new.approved_at < prev_revision.approved_at then
        raise check_violation using message = 'invalid identity revision lineage';
      end if;
    end if;
    if new.kind = 'assignment' and not exists (
      select 1 from public.staffs s
      where s.id = new.legacy_staff_id and s.organization_id = new.organization_id
    ) then
      -- Corrections can close a historical mapping after the legacy row was
      -- retired; no new mapping can be established without a scoped staff row.
      if new.replaces_version is null or new.state <> 'revoked' then
        raise check_violation using message = 'invalid assignment source';
      end if;
    end if;
  elsif tg_table_name = 'attendance_v2_identity_incidents' then
    if new.approved_at > pg_catalog.clock_timestamp() then
      raise check_violation using message = 'identity approval is not yet attested';
    end if;
    if new.replaces_version is null then
      if new.state <> 'blocked' then
        raise check_violation using message = 'an incident must start suspended';
      end if;
    else
      select * into prev_incident from private.attendance_v2_identity_incidents where version = new.replaces_version;
      if not found or (new.incident_id, new.employer_id, new.staff_id, new.impact_from, new.impact_until)
        is distinct from (prev_incident.incident_id, prev_incident.employer_id, prev_incident.staff_id,
          prev_incident.impact_from, prev_incident.impact_until)
        or new.registered_at < prev_incident.registered_at or new.approved_at < prev_incident.approved_at then
        raise check_violation using message = 'invalid identity incident lineage';
      end if;
    end if;
  elsif tg_table_name = 'attendance_v2_identity_sealed_basis' then
    if not exists (
      select 1 from private.attendance_v2_identity_revisions r
      where r.version = new.assignment_version and r.kind = 'assignment' and r.state = 'approved'
        and (r.organization_id, r.employer_id, r.staff_id) = (new.organization_id, new.employer_id, new.staff_id)
        and r.approved_at <= new.finalized_at and r.effective_from <= new.period_from
        and (r.effective_until is null or r.effective_until >= new.period_until)
    ) then
      raise check_violation using message = 'invalid sealed identity scope';
    end if;
  elsif tg_table_name = 'attendance_v2_identity_former_grants' then
    -- Bind explicit issue/reissue to the current authority generation, not a
    -- caller-supplied epoch. Revocation also needs to work during ambiguity.
    observed_at := pg_catalog.clock_timestamp();
    observed_day := (observed_at at time zone 'Asia/Tokyo')::date;
    if new.granted_at > observed_at or new.extension_approved_at > observed_at then
      raise check_violation using message = 'identity approval is not yet attested';
    end if;
    new.actor_authority_version := private.attendance_v2_identity_actor_version(
      new.employer_id,new.actor_id,observed_at,observed_day
    );
    if new.revoked_at is null and not private.attendance_v2_identity_grant_actor_valid(
      new.employer_id,new.staff_id,new.actor_id,new.account_version,new.actor_authority_version,observed_at,observed_day
    ) then
      raise check_violation using message = 'former worker identity is not current';
    end if;
    if not exists (
      select 1 from private.attendance_v2_identity_revisions a, private.attendance_v2_identity_revisions e
      where a.version = new.account_version and a.kind = 'account' and a.state = 'approved'
        and e.version = new.ended_employment_version and e.kind = 'employment' and e.state = 'approved'
        and (a.employer_id, a.staff_id, a.actor_id) = (new.employer_id, new.staff_id, new.actor_id)
        and (e.employer_id, e.staff_id, e.effective_until) = (new.employer_id, new.staff_id, new.first_former_date)
        and a.approved_at <= new.granted_at and e.approved_at <= new.granted_at
        and new.business_revoked_at <= new.granted_at
        and exists (
          select 1 from private.attendance_v2_identity_revisions x
          where x.kind = 'assignment' and x.state = 'approved'
            and (x.employer_id, x.staff_id, x.organization_id, x.employment_contract_id) =
              (new.employer_id, new.staff_id, new.organization_id, e.entity_id)
            and x.effective_from < new.first_former_date and
              (x.effective_until is null or x.effective_until >= new.first_former_date)
            and x.approved_at <= new.granted_at
        )
    ) then
      raise check_violation using message = 'invalid former worker grant';
    end if;
    if new.replaces_version is not null then
      select * into prev_grant from private.attendance_v2_identity_former_grants where version = new.replaces_version;
      if not found or (new.grant_id, new.organization_id, new.employer_id, new.staff_id, new.actor_id,
        new.first_former_date, new.ended_employment_version)
        is distinct from (prev_grant.grant_id, prev_grant.organization_id, prev_grant.employer_id,
          prev_grant.staff_id, prev_grant.actor_id, prev_grant.first_former_date, prev_grant.ended_employment_version)
        or new.granted_at < prev_grant.granted_at then
        raise check_violation using message = 'invalid former worker grant lineage';
      end if;
    end if;
  elsif tg_table_name = 'attendance_v2_identity_correction_requests' then
    new.submitted_at := pg_catalog.clock_timestamp();
    if not exists (
      select 1
      from private.attendance_v2_identity_former_grants g
      where g.version = new.grant_version
        and (g.organization_id, g.employer_id, g.staff_id, g.actor_id) =
          (new.organization_id, new.employer_id, new.staff_id, new.actor_id)
        and g.granted_at <= new.submitted_at and g.revoked_at is null
        and g.business_revoked_at <= new.submitted_at and new.target_until <= g.first_former_date
        and (new.submitted_at at time zone 'Asia/Tokyo')::date >= g.correction_from
        and (new.submitted_at at time zone 'Asia/Tokyo')::date < g.correction_until
        and not exists (
          select 1 from private.attendance_v2_identity_former_grants n
          where n.replaces_version = g.version and n.granted_at <= new.submitted_at
        )
        and exists (
          select 1 from private.attendance_v2_identity_live_revisions(g.employer_id,g.staff_id,new.submitted_at) e
          where e.kind = 'employment' and e.version = g.ended_employment_version
            and e.effective_from <= new.target_from and e.effective_until = g.first_former_date
        )
        and private.attendance_v2_identity_grant_actor_valid(
          g.employer_id,g.staff_id,g.actor_id,g.account_version,g.actor_authority_version,
          new.submitted_at,(new.submitted_at at time zone 'Asia/Tokyo')::date
        )
        and not exists (
          select 1 from private.attendance_v2_identity_live_revisions(g.employer_id,g.staff_id,new.submitted_at) e
          where e.kind = 'employment' and e.effective_from <= (new.submitted_at at time zone 'Asia/Tokyo')::date
            and (e.effective_until is null or e.effective_until > (new.submitted_at at time zone 'Asia/Tokyo')::date)
        )
        and 2 = (
          select pg_catalog.count(*)
          from private.attendance_v2_identity_live_revisions(g.employer_id,g.staff_id,new.submitted_at) l
          where l.kind in ('employer','staff') and l.effective_from <= new.target_from
            and (l.effective_until is null or l.effective_until >= new.target_until)
        )
        and not (
          select blocked from private.attendance_v2_identity_incident_state(
            g.employer_id,g.staff_id,new.target_from,new.target_until,new.submitted_at)
        )
        and exists (select 1 from auth.users u where u.id = g.actor_id)
        and exists (select 1 from public.organizations o where o.id = g.organization_id and o.deleted_at is null)
    ) then
      raise check_violation using message = 'former worker correction request not eligible';
    end if;
  elsif tg_table_name = 'attendance_v2_identity_releases' then
    if not exists (
      select 1 from private.attendance_v2_identity_sealed_basis b
      cross join lateral private.attendance_v2_identity_incident_state(
        b.employer_id, b.staff_id, b.period_from, b.period_until, new.released_at
      ) effective
      where b.version = new.sealed_basis_version and b.finalized_at <= new.released_at
        and ((new.revoked_at is not null and new.replaces_version is not null) or
             (not effective.blocked and new.incident_version is not distinct from effective.version))
    ) then
      raise check_violation using message = 'invalid publication basis';
    end if;
    if new.replaces_version is not null then
      select * into prev_release from private.attendance_v2_identity_releases where version = new.replaces_version;
      if not found or (new.release_id, new.kind, new.sealed_basis_version)
        is distinct from (prev_release.release_id, prev_release.kind, prev_release.sealed_basis_version)
        or new.released_at < prev_release.released_at then
        raise check_violation using message = 'invalid publication lineage';
      end if;
    end if;
  end if;
  return new;
end;
$$;
create function private.attendance_v2_identity_reject_mutation()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise check_violation using message = 'attendance identity evidence is append-only';
end;
$$;
create function private.attendance_v2_identity_check_root_approval()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.approved_at > pg_catalog.clock_timestamp() then
    raise check_violation using message = 'identity approval is not yet attested';
  end if;
  return new;
end;
$$;
revoke all on function private.attendance_v2_identity_new_version(), private.attendance_v2_identity_reject_mutation(),
  private.attendance_v2_identity_check_root_approval()
  from public, anon, authenticated, service_role, mcp_import;

do $$
declare t text;
begin
  foreach t in array array[
    'attendance_v2_identity_people','attendance_v2_identity_employers','attendance_v2_identity_staff',
    'attendance_v2_identity_revisions','attendance_v2_identity_incidents','attendance_v2_identity_sealed_basis',
    'attendance_v2_identity_former_grants','attendance_v2_identity_releases',
    'attendance_v2_identity_correction_requests'
  ] loop
    execute pg_catalog.format('alter table private.%I enable row level security', t);
    execute pg_catalog.format('alter table private.%I force row level security', t);
    execute pg_catalog.format('revoke all on table private.%I from public, anon, authenticated, service_role, mcp_import', t);
    execute pg_catalog.format('create trigger immutable_evidence before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_identity_reject_mutation()',t);
    if t not in ('attendance_v2_identity_people','attendance_v2_identity_employers','attendance_v2_identity_staff') then
      execute pg_catalog.format('create trigger assign_evidence_version before insert on private.%I for each row execute function private.attendance_v2_identity_new_version()',t);
    else
      execute pg_catalog.format('create trigger validate_root_approval before insert on private.%I for each row execute function private.attendance_v2_identity_check_root_approval()',t);
    end if;
  end loop;
end;
$$;

-- Private evidence helpers. These are not session grants or data endpoints.
-- No runtime EXECUTE is granted until a purpose-bound, authorized transaction
-- is introduced; the session/client/mode recheck belongs to that transaction.
create function private.attendance_v2_identity_live_revisions(
  p_employer uuid, p_staff uuid, p_at timestamptz
)
returns setof private.attendance_v2_identity_revisions
language sql stable security invoker set search_path = '' as $$
  select r.*
  from private.attendance_v2_identity_revisions r
  where r.employer_id = p_employer and (r.staff_id = p_staff or (r.kind = 'employer' and r.staff_id is null))
    and r.approved_at <= p_at and r.state = 'approved'
    and not exists (
      select 1 from private.attendance_v2_identity_revisions n
      where n.replaces_version = r.version and n.approved_at <= p_at
    );
$$;
-- Narrow by one verified employer and actor before looking across its staff
-- links. Apparent person identity is unavailable if parallel approved links
-- exist in this employer, even when the caller asks for only one of those links.
create function private.attendance_v2_identity_actor_account(
  p_employer uuid, p_actor uuid, p_at timestamptz, p_today date
)
returns setof private.attendance_v2_identity_revisions
language sql stable security invoker set search_path = '' as $$
  with matched as materialized (
    select r.* from private.attendance_v2_identity_revisions r
    where r.kind = 'account' and (r.employer_id,r.actor_id) = (p_employer,p_actor)
      and r.approved_at <= p_at and r.state = 'approved'
      and r.effective_from <= p_today and (r.effective_until is null or r.effective_until > p_today)
      and not exists (
        select 1 from private.attendance_v2_identity_revisions n
        where n.replaces_version = r.version and n.approved_at <= p_at
      )
  )
  select * from matched where (select pg_catalog.count(*) from matched) = 1;
$$;

-- An already-approved future row enters this cumulative generation on its
-- first effective day, not on insert and not only if its sequence number is
-- the highest. Retired and revoked rows never drop out of the generation.
create function private.attendance_v2_identity_actor_version(
  p_employer uuid, p_actor uuid, p_at timestamptz, p_today date
)
returns bigint language sql stable security invoker set search_path = '' as $$
  select pg_catalog.count(*) from private.attendance_v2_identity_revisions r
  where r.kind = 'account' and (r.employer_id,r.actor_id) = (p_employer,p_actor)
    and r.approved_at <= p_at and r.effective_from <= p_today;
$$;

-- Shared by former-view admission and correction admission. Their policy
-- windows, publication and business authorization stay independent.
create function private.attendance_v2_identity_grant_actor_valid(
  p_employer uuid, p_staff uuid, p_actor uuid, p_account_version bigint,
  p_actor_authority_version bigint, p_at timestamptz, p_today date
)
returns boolean language sql stable security invoker set search_path = '' as $$
  select p_actor_authority_version is not distinct from
      private.attendance_v2_identity_actor_version(p_employer,p_actor,p_at,p_today)
    and exists (
      select 1 from private.attendance_v2_identity_actor_account(p_employer,p_actor,p_at,p_today) a
      where a.staff_id = p_staff and a.version = p_account_version
    );
$$;

create function private.attendance_v2_identity_stamp(p private.attendance_v2_identity_revisions)
returns jsonb language sql immutable strict security invoker set search_path = '' as $$
  select pg_catalog.jsonb_build_object('id', p.entity_id, 'version', p.version,
    'from', pg_catalog.to_char(p.effective_from, 'YYYY-MM-DD'),
    'until', pg_catalog.to_char(p.effective_until, 'YYYY-MM-DD'),
    'registeredAt', pg_catalog.to_char(p.registered_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'approvedAt', pg_catalog.to_char(p.approved_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
$$;
create function private.attendance_v2_identity_incident_state(
  p_employer uuid, p_staff uuid, p_from date, p_until date, p_at timestamptz
)
returns table (blocked boolean, version bigint)
language sql stable security invoker set search_path = '' as $$
  select coalesce(pg_catalog.bool_or(i.state = 'blocked'), false), pg_catalog.max(i.version)
  from private.attendance_v2_identity_incidents i
  where i.employer_id = p_employer and i.staff_id = p_staff
    and i.approved_at <= p_at and i.impact_from < p_until
    and (i.impact_until is null or i.impact_until > p_from)
    and not exists (
      select 1 from private.attendance_v2_identity_incidents n
      where n.replaces_version = i.version and n.approved_at <= p_at
    );
$$;

-- Only private callers may supply a cutoff. For an atomic authorization
-- transaction, use the same trusted wall time captured after its locks for all
-- issuer, holder and target proofs. This helper supplies facts, not authority.
create function private.resolve_attendance_v2_identity_person_at(
  p_employer uuid, p_staff uuid, p_actor uuid, p_at timestamptz
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with clock as (
    select p_at as at, (p_at at time zone 'Asia/Tokyo')::date as today
    where pg_catalog.isfinite(p_at)
  ), live as materialized (
    select r.* from clock c,
      lateral private.attendance_v2_identity_live_revisions(p_employer, p_staff, c.at) r
    where r.effective_from <= c.today and (r.effective_until is null or r.effective_until > c.today)
  ), proof as (
    select p_actor actor_id, s.person_id, account.version account_version,
      private.attendance_v2_identity_actor_version(p_employer,p_actor,c.at,c.today) actor_authority_version,
      c.today, x.version incident_version
    from clock c
    join private.attendance_v2_identity_staff s
      on (s.employer_id,s.staff_id) = (p_employer,p_staff) and s.approved_at <= c.at
    join private.attendance_v2_identity_people p on p.person_id = s.person_id and p.approved_at <= c.at
    join private.attendance_v2_identity_employers root on root.employer_id = p_employer and root.approved_at <= c.at
    join lateral private.attendance_v2_identity_actor_account(p_employer,p_actor,c.at,c.today) account
      on account.staff_id = p_staff
    cross join lateral private.attendance_v2_identity_incident_state(p_employer,p_staff,c.today,c.today+1,c.at) x
    where not x.blocked
      and exists (select 1 from live e where e.kind = 'employer')
      and exists (select 1 from live r where r.kind = 'staff')
      and exists (select 1 from auth.users u where u.id = p_actor)
  )
  select pg_catalog.jsonb_build_object('actorId', actor_id, 'personId', person_id,
    'accountVersion', account_version, 'actorAuthorityVersion', actor_authority_version,
    'authorizationDate', pg_catalog.to_char(today, 'YYYY-MM-DD'), 'incidentVersion', incident_version)
  from proof where (select pg_catalog.count(*) from proof) = 1;
$$;

create function private.resolve_attendance_v2_identity_person(
  p_employer uuid, p_staff uuid, p_actor uuid
)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  with clock as materialized (select pg_catalog.clock_timestamp() as at)
  select private.resolve_attendance_v2_identity_person_at(p_employer,p_staff,p_actor,at) from clock;
$$;

create function private.resolve_attendance_v2_identity(
  p_organization uuid, p_employer uuid, p_staff uuid, p_assignment uuid,
  p_employment uuid, p_payroll uuid, p_actor uuid, p_effective_date date
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with clock as (
    select pg_catalog.statement_timestamp() as at,
      (pg_catalog.statement_timestamp() at time zone 'Asia/Tokyo')::date as auth_date
  ), live as materialized (
    select r.* from clock c,
      lateral private.attendance_v2_identity_live_revisions(p_employer, p_staff, c.at) r
  ), accounts as (
    select r.* from clock c,
      lateral private.attendance_v2_identity_actor_account(p_employer,p_actor,c.at,c.auth_date) r
    where r.staff_id = p_staff
  ), facts as (
    select * from live r
    where r.kind <> 'account'
      and r.effective_from <= p_effective_date
      and (r.effective_until is null or r.effective_until > p_effective_date)
  )
  select pg_catalog.jsonb_build_object(
    'scope', pg_catalog.jsonb_build_object(
      'organizationId', p_organization, 'employerId', p_employer, 'staffId', p_staff,
      'assignmentId', p_assignment, 'employmentContractId', p_employment,
      'payrollContractId', p_payroll, 'date', pg_catalog.to_char(p_effective_date, 'YYYY-MM-DD')
    ),
    'personId', s.person_id, 'actorId', p_actor, 'legacyStaffId', a.legacy_staff_id,
    'authorizationDate', pg_catalog.to_char(c.auth_date, 'YYYY-MM-DD'),
    'actorAuthorityVersion', private.attendance_v2_identity_actor_version(p_employer,p_actor,c.at,c.auth_date),
    'incidentVersion', x.version,
    'employer', private.attendance_v2_identity_stamp(row(er.*)::private.attendance_v2_identity_revisions),
    'staff', private.attendance_v2_identity_stamp(row(sr.*)::private.attendance_v2_identity_revisions),
    'employment', private.attendance_v2_identity_stamp(row(ec.*)::private.attendance_v2_identity_revisions),
    'payroll', private.attendance_v2_identity_stamp(row(pc.*)::private.attendance_v2_identity_revisions),
    'assignment', private.attendance_v2_identity_stamp(row(a.*)::private.attendance_v2_identity_revisions),
    'account', private.attendance_v2_identity_stamp(row(ac.*)::private.attendance_v2_identity_revisions)
  )
  from clock c
  cross join lateral private.attendance_v2_identity_incident_state(
    p_employer, p_staff, p_effective_date, p_effective_date + 1, c.at
  ) x
  join private.attendance_v2_identity_staff s on (s.employer_id, s.staff_id) = (p_employer, p_staff)
  join facts er on er.kind = 'employer' and er.entity_id = p_employer
  join facts sr on sr.kind = 'staff' and sr.entity_id = p_staff
  join facts ec on ec.kind = 'employment' and ec.entity_id = p_employment
  join facts pc on pc.kind = 'payroll' and (pc.entity_id, pc.employment_contract_id) = (p_payroll, p_employment)
  join facts a on a.kind = 'assignment' and (a.entity_id, a.organization_id, a.employment_contract_id) =
    (p_assignment, p_organization, p_employment)
  cross join accounts ac
  join public.staffs legacy on legacy.id = a.legacy_staff_id
    and legacy.organization_id = p_organization and legacy.deleted_at is null and legacy.archived_at is null
  join public.organizations o on o.id = p_organization and o.deleted_at is null
  where not x.blocked and p_effective_date between date '0001-01-01' and date '9999-12-30'
    and (select pg_catalog.count(*) from accounts) = 1
    and exists (select 1 from auth.users u where u.id = p_actor);
$$;

create function private.read_attendance_v2_former_entitlement(
  p_organization uuid, p_employer uuid, p_staff uuid, p_actor uuid, p_release uuid, p_result_version bigint
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with clock as (
    select pg_catalog.statement_timestamp() as at,
      (pg_catalog.statement_timestamp() at time zone 'Asia/Tokyo')::date as today
  ), live as materialized (
    select r.* from clock c,
      lateral private.attendance_v2_identity_live_revisions(p_employer, p_staff, c.at) r
  ), candidate as (
    select g.version grant_version, r.version release_version, b.version basis_version,
      g.account_version, g.actor_authority_version, x.version incident_version,
      case when g.extension_approved_at <= c.at then g.extension_until else
        g.first_former_date + g.viewer_days end until_exclusive,
      c.today
    from clock c
    join private.attendance_v2_identity_former_grants g
      on (g.organization_id, g.employer_id, g.staff_id, g.actor_id) = (p_organization, p_employer, p_staff, p_actor)
    join live ended on ended.kind = 'employment' and ended.version = g.ended_employment_version
      and ended.effective_until = g.first_former_date
    join private.attendance_v2_identity_sealed_basis b
      on (b.organization_id, b.employer_id, b.staff_id, b.result_version) = (p_organization, p_employer, p_staff, p_result_version)
      and b.period_until <= g.first_former_date
    join private.attendance_v2_identity_releases r on r.release_id = p_release and r.sealed_basis_version = b.version
    cross join lateral private.attendance_v2_identity_incident_state(
      p_employer, p_staff, b.period_from, b.period_until, c.at
    ) x
    where not x.blocked and c.today >= g.first_former_date and g.business_revoked_at <= c.at
      and g.granted_at <= c.at and g.revoked_at is null
      and private.attendance_v2_identity_grant_actor_valid(
        g.employer_id,g.staff_id,g.actor_id,g.account_version,g.actor_authority_version,c.at,c.today
      )
      and r.released_at <= c.at and r.revoked_at is null
      and r.incident_version is not distinct from x.version
      and 2 = (
        select pg_catalog.count(*) from live l where l.kind in ('employer','staff')
          and l.effective_from <= b.period_from and (l.effective_until is null or l.effective_until >= b.period_until)
      )
      and not exists (select 1 from private.attendance_v2_identity_former_grants newer
                      where newer.replaces_version = g.version and newer.granted_at <= c.at)
      and not exists (select 1 from private.attendance_v2_identity_releases newer
                      where newer.replaces_version = r.version and newer.released_at <= c.at)
      and not exists (select 1 from live l where l.kind = 'employment'
                      and l.effective_from <= c.today and (l.effective_until is null or l.effective_until > c.today))
      and exists (select 1 from public.organizations o where o.id = p_organization and o.deleted_at is null)
      and exists (select 1 from auth.users u where u.id = p_actor)
  ), available as (
    select * from candidate where today < until_exclusive
  )
  select pg_catalog.jsonb_build_object(
    'grantVersion', grant_version, 'releaseVersion', release_version, 'basisVersion', basis_version,
    'accountVersion', account_version, 'actorAuthorityVersion', actor_authority_version,
    'authorizationDate', pg_catalog.to_char(today, 'YYYY-MM-DD'), 'incidentVersion', incident_version,
    'untilExclusive', pg_catalog.to_char(until_exclusive, 'YYYY-MM-DD')
  )
  from available where (select pg_catalog.count(*) from candidate) = 1;
$$;

revoke all on function private.attendance_v2_identity_live_revisions(uuid,uuid,timestamptz),
  private.attendance_v2_identity_actor_account(uuid,uuid,timestamptz,date),
  private.attendance_v2_identity_actor_version(uuid,uuid,timestamptz,date),
  private.attendance_v2_identity_grant_actor_valid(uuid,uuid,uuid,bigint,bigint,timestamptz,date),
  private.attendance_v2_identity_stamp(private.attendance_v2_identity_revisions),
  private.attendance_v2_identity_incident_state(uuid,uuid,date,date,timestamptz),
  private.resolve_attendance_v2_identity_person(uuid,uuid,uuid),
  private.resolve_attendance_v2_identity_person_at(uuid,uuid,uuid,timestamptz),
  private.resolve_attendance_v2_identity(uuid,uuid,uuid,uuid,uuid,uuid,uuid,date),
  private.read_attendance_v2_former_entitlement(uuid,uuid,uuid,uuid,uuid,bigint)
  from public, anon, authenticated, service_role, mcp_import;
