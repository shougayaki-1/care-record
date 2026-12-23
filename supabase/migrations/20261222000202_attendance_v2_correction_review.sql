-- #291. Private, default-off correction workflow. No seeds, grant writer, V1
-- fallback or #288/#292 writer. Only a trusted producer can provision cases
-- and current candidate evidence. Existing approval is never overwritten.
create table private.attendance_v2_correction_controls (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled boolean not null default false,
  state_version bigint not null check (state_version between 1 and 9007199254740991)
);
create trigger attendance_v2_correction_control_version
before insert or update on private.attendance_v2_correction_controls
for each row execute function private.assign_attendance_v2_control_version();

-- No runtime publisher exists. This independent epoch may be asserted only
-- by a future trusted writer that participates atomically in the actual
-- organization/staff assignment, archive, restore and re-link transaction.
-- V1 alone never establishes an enrollment or state generation.
create table private.attendance_v2_correction_subject_bindings (
  organization_id uuid not null,
  staff_id uuid not null,
  subject_actor_id uuid not null,
  publisher_revision uuid not null,
  active boolean not null default false,
  state_version bigint not null check (state_version between 1 and 9007199254740991),
  primary key (organization_id,staff_id)
);
create trigger attendance_v2_correction_subject_binding_version
before insert or update on private.attendance_v2_correction_subject_bindings
for each row execute function private.assign_attendance_v2_control_version();

create table private.attendance_v2_correction_grants (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  membership_id uuid not null references public.organization_members(id) on delete cascade,
  staff_id uuid not null references public.staffs(id) on delete cascade,
  assignment_version bigint not null check (assignment_version between 1 and 9007199254740991),
  operation text not null check (operation in ('request-own-correction','view-review','approve','remand')),
  grant_version bigint not null check (grant_version between 1 and 9007199254740991),
  revoked_at timestamptz,
  primary key (organization_id,actor_id,staff_id,operation)
);
create trigger attendance_v2_correction_grant_version
before insert or update on private.attendance_v2_correction_grants
for each row execute function private.assign_attendance_v2_grant_version();

create table private.attendance_v2_correction_cases (
  review_key uuid primary key default pg_catalog.gen_random_uuid(),
  -- Historical identifiers are not foreign keys into V1 retention tables.
  -- Every exposure/mutation verifies their live pairing in the same transaction.
  organization_id uuid not null,
  staff_id uuid not null,
  subject_actor_id uuid not null,
  assignment_version bigint not null check (assignment_version between 1 and 9007199254740991),
  work_date date not null check (pg_catalog.isfinite(work_date)),
  input_revision uuid not null,
  rule_revision uuid not null,
  state_version bigint not null check (state_version between 1 and 9007199254740991),
  application_event uuid,
  approval_event uuid,
  last_event uuid,
  last_event_version bigint check (last_event_version between 1 and 9007199254740991),
  unique (organization_id,staff_id,work_date,assignment_version),
  unique (review_key,organization_id)
);

create table private.attendance_v2_correction_candidates (
  review_key uuid not null references private.attendance_v2_correction_cases(review_key),
  candidate_key uuid not null default pg_catalog.gen_random_uuid(),
  input_revision uuid not null,
  rule_revision uuid not null,
  worked_seconds bigint not null check (worked_seconds between 0 and 9007199254740991),
  complete boolean not null default false,
  primary key (review_key,candidate_key)
);

create table private.attendance_v2_correction_events (
  review_key uuid not null,
  event_key uuid not null default pg_catalog.gen_random_uuid(),
  organization_id uuid not null,
  actor_id uuid not null,
  request_id uuid not null,
  operation text not null check (operation in ('request-own-correction','approve','remand')),
  base_version bigint not null check (base_version between 1 and 9007199254740991),
  mode_version bigint not null,
  control_version bigint not null,
  grant_version bigint not null,
  view_grant_version bigint,
  subject_actor_id uuid not null,
  assignment_version bigint not null check (assignment_version between 1 and 9007199254740991),
  input_revision uuid not null,
  rule_revision uuid not null,
  candidate_key uuid not null,
  prior_application_event uuid,
  prior_approval_event uuid,
  reason text,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  check ((operation = 'request-own-correction') = (view_grant_version is null)),
  check ((operation = 'approve' and reason is null) or
    (operation <> 'approve' and reason is not null and pg_catalog.char_length(reason) between 1 and 500
      and pg_catalog.octet_length(reason) <= 2000 and pg_catalog.btrim(reason) = reason)),
  primary key (review_key,event_key),
  unique (organization_id,actor_id,request_id),
  foreign key (review_key,organization_id) references private.attendance_v2_correction_cases(review_key,organization_id),
  foreign key (review_key,candidate_key) references private.attendance_v2_correction_candidates(review_key,candidate_key),
  foreign key (review_key,prior_application_event) references private.attendance_v2_correction_events(review_key,event_key),
  foreign key (review_key,prior_approval_event) references private.attendance_v2_correction_events(review_key,event_key)
);

alter table private.attendance_v2_correction_cases
  add foreign key (review_key,application_event) references private.attendance_v2_correction_events(review_key,event_key),
  add foreign key (review_key,approval_event) references private.attendance_v2_correction_events(review_key,event_key),
  add foreign key (review_key,last_event) references private.attendance_v2_correction_events(review_key,event_key);

create function private.guard_attendance_v2_correction_case() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and
       (new.review_key,new.organization_id,new.staff_id,new.work_date,new.subject_actor_id,new.assignment_version) is distinct from
       (old.review_key,old.organization_id,old.staff_id,old.work_date,old.subject_actor_id,old.assignment_version) then
    raise exception 'attendance_v2_correction_scope_immutable' using errcode = '23514';
  end if;
  new.state_version := pg_catalog.nextval('private.attendance_v2_gate_version'::regclass);
  if tg_op = 'INSERT' then
    new.last_event_version := null;
  elsif new.last_event is distinct from old.last_event then
    new.last_event_version := new.state_version;
  else
    new.last_event_version := old.last_event_version;
  end if;
  return new;
end;
$$;
create trigger attendance_v2_correction_case_version
before insert or update on private.attendance_v2_correction_cases
for each row execute function private.guard_attendance_v2_correction_case();

-- A candidate is published only against the current source head. Its insertion
-- advances the same case version held by submission, so a stale displayed choice
-- cannot survive additions, ambiguity, or a changed input/rule.
create function private.advance_attendance_v2_correction_candidate_version() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  perform 1 from private.attendance_v2_correction_cases c
  join private.attendance_v2_correction_subject_bindings b
    on (b.organization_id,b.staff_id,b.subject_actor_id,b.state_version)=
       (c.organization_id,c.staff_id,c.subject_actor_id,c.assignment_version)
  where c.review_key=new.review_key and b.active for share of b;
  if not found then
    raise exception 'attendance_v2_correction_assignment_not_current' using errcode = '23514';
  end if;
  update private.attendance_v2_correction_cases c set state_version=c.state_version
    where c.review_key=new.review_key and c.input_revision=new.input_revision and c.rule_revision=new.rule_revision;
  if not found then
    raise exception 'attendance_v2_correction_candidate_not_current' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger attendance_v2_correction_candidate_current
after insert on private.attendance_v2_correction_candidates
for each row execute function private.advance_attendance_v2_correction_candidate_version();

-- The owner selector and writer use the same exact rules. Callers lock the
-- corresponding case before invoking it; all candidate publication and
-- application events serialize on that same row.
create function private.attendance_v2_correction_selectable_candidates(p_review_key uuid,p_input uuid,p_rule uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  with current_candidates as materialized (
    select cc.candidate_key,cc.worked_seconds from private.attendance_v2_correction_candidates cc
    where cc.review_key=p_review_key and cc.input_revision=p_input and cc.rule_revision=p_rule and cc.complete
      and not exists (select from private.attendance_v2_correction_events e where e.review_key=p_review_key
        and e.candidate_key=cc.candidate_key and e.operation='request-own-correction')
    order by cc.candidate_key limit 21
  )
  select case when count(*) between 1 and 20 and count(distinct cc.worked_seconds)=count(*) then
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('key',cc.candidate_key,'proposedSeconds',cc.worked_seconds)
      order by cc.candidate_key) else '[]'::jsonb end
  from current_candidates cc;
$$;

-- This owner-only projection reads the case row already locked after scope
-- admission. It describes the current application decision, not formal attendance
-- or closing. Invalid pointers must never allow a pending request to be replaced.
create function private.attendance_v2_correction_owner_state(p_case private.attendance_v2_correction_cases)
returns text language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_request private.attendance_v2_correction_events%rowtype;
  v_last private.attendance_v2_correction_events%rowtype;
begin
  if p_case.application_event is null then
    if p_case.last_event is null and p_case.approval_event is null then return 'not-submitted'; end if;
    return null;
  end if;

  select * into v_request from private.attendance_v2_correction_events e
    where e.review_key=p_case.review_key and e.organization_id=p_case.organization_id
      and e.event_key=p_case.application_event and e.operation='request-own-correction'
      and e.actor_id=p_case.subject_actor_id and e.subject_actor_id=p_case.subject_actor_id
      and e.assignment_version=p_case.assignment_version;
  if not found then return null; end if;

  if p_case.last_event=v_request.event_key then
    if p_case.approval_event is not distinct from v_request.prior_approval_event then return 'pending'; end if;
    return null;
  end if;

  select * into v_last from private.attendance_v2_correction_events e
    where e.review_key=v_request.review_key and e.organization_id=v_request.organization_id
      and e.event_key=p_case.last_event and e.prior_application_event=v_request.event_key
      and e.subject_actor_id=v_request.subject_actor_id and e.actor_id<>v_request.actor_id
      and e.assignment_version=v_request.assignment_version and e.candidate_key=v_request.candidate_key
      and e.input_revision=v_request.input_revision and e.rule_revision=v_request.rule_revision
      and e.prior_approval_event is not distinct from v_request.prior_approval_event;
  if not found then return null; end if;

  if v_last.operation='approve' and p_case.approval_event=v_last.event_key then return 'approved'; end if;
  if v_last.operation='remand' and p_case.approval_event is not distinct from v_request.prior_approval_event
    then return 'returned'; end if;
  return null;
end;
$$;

create function private.guard_attendance_v2_correction_append_only() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  raise exception 'attendance_v2_correction_evidence_immutable' using errcode = '23514';
end;
$$;
create trigger attendance_v2_correction_candidate_immutable
before update or delete on private.attendance_v2_correction_candidates
for each row execute function private.guard_attendance_v2_correction_append_only();
create trigger attendance_v2_correction_event_immutable
before update or delete on private.attendance_v2_correction_events
for each row execute function private.guard_attendance_v2_correction_append_only();

alter table private.attendance_v2_correction_controls enable row level security;
alter table private.attendance_v2_correction_controls force row level security;
alter table private.attendance_v2_correction_subject_bindings enable row level security;
alter table private.attendance_v2_correction_subject_bindings force row level security;
alter table private.attendance_v2_correction_grants enable row level security;
alter table private.attendance_v2_correction_grants force row level security;
alter table private.attendance_v2_correction_cases enable row level security;
alter table private.attendance_v2_correction_cases force row level security;
alter table private.attendance_v2_correction_candidates enable row level security;
alter table private.attendance_v2_correction_candidates force row level security;
alter table private.attendance_v2_correction_events enable row level security;
alter table private.attendance_v2_correction_events force row level security;
revoke all on table private.attendance_v2_correction_controls, private.attendance_v2_correction_subject_bindings,
  private.attendance_v2_correction_grants,
  private.attendance_v2_correction_cases, private.attendance_v2_correction_candidates,
  private.attendance_v2_correction_events from public, anon, authenticated, service_role, mcp_import;
revoke all on function private.guard_attendance_v2_correction_case(),
  private.guard_attendance_v2_correction_append_only(), private.advance_attendance_v2_correction_candidate_version(),
  private.attendance_v2_correction_selectable_candidates(uuid,uuid,uuid),
  private.attendance_v2_correction_owner_state(private.attendance_v2_correction_cases)
  from public, anon, authenticated, service_role, mcp_import;

-- Called only inside explicitly granted, statically qualified wrappers. Lock
-- order: session -> formal mode -> correction gate -> assignment -> org/target/grant/member
-- -> case (the caller locks that last). Revocation and edits cannot win between
-- verification and the write. No authorized role is inferred from V1.
create function private.attendance_v2_correction_scope(p_review_key uuid,p_operation text)
returns table (organization_id uuid,staff_id uuid,subject_label text,actor_id uuid,
  subject_actor_id uuid,assignment_version bigint,mode_version bigint,control_version bigint,grant_version bigint)
language plpgsql security invoker set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_session text := auth.jwt()->>'session_id';
  v_org uuid;
  v_staff uuid;
  v_staff_actor uuid;
  v_subject uuid;
  v_assignment bigint;
  v_label text;
  v_mode bigint;
  v_control bigint;
  v_grant bigint;
  v_membership uuid;
begin
  if v_actor is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or p_operation not in ('request-own-correction','view-review','approve','remand')
    or v_session is null or not private.is_session_active() then return; end if;
  perform 1 from public.user_session_activity a where a.user_id=v_actor and a.auth_session_id=v_session
    and a.revoked_at is null and a.absolute_expires_at>pg_catalog.clock_timestamp() for share;
  if not found or not private.is_session_active() then return; end if;
  select c.organization_id,c.staff_id,c.subject_actor_id,c.assignment_version into v_org,v_staff,v_subject,v_assignment
  from private.attendance_v2_correction_cases c where c.review_key=p_review_key;
  if not found then return; end if;
  select c.state_version into v_mode from private.attendance_v2_office_controls c
    where c.organization_id=v_org and c.mode='formal' for share;
  if not found then return; end if;
  select c.state_version into v_control from private.attendance_v2_correction_controls c
    where c.organization_id=v_org and c.enabled for share;
  if not found then return; end if;
  perform 1 from private.attendance_v2_correction_subject_bindings b where b.organization_id=v_org
    and b.staff_id=v_staff and b.subject_actor_id=v_subject and b.state_version=v_assignment and b.active for share;
  if not found then return; end if;
  perform 1 from public.organizations o where o.id=v_org and o.deleted_at is null for share;
  if not found then return; end if;
  select s.user_id,s.name into v_staff_actor,v_label from public.staffs s
    where s.id=v_staff and s.organization_id=v_org and s.deleted_at is null and s.archived_at is null for share;
  if not found or v_staff_actor is distinct from v_subject
    or (p_operation='request-own-correction' and v_staff_actor<>v_actor)
    or (p_operation<>'request-own-correction' and v_staff_actor=v_actor) then return; end if;
  select g.grant_version,g.membership_id into v_grant,v_membership from private.attendance_v2_correction_grants g
    where g.organization_id=v_org and g.actor_id=v_actor and g.staff_id=v_staff
      and g.assignment_version=v_assignment and g.operation=p_operation and g.revoked_at is null for share;
  if not found then return; end if;
  perform 1 from public.organization_members m where m.id=v_membership and m.organization_id=v_org
    and m.user_id=v_actor for share;
  if not found then return; end if;
  return query select v_org,v_staff,v_label,v_actor,v_subject,v_assignment,v_mode,v_control,v_grant;
end;
$$;
revoke all on function private.attendance_v2_correction_scope(uuid,text)
  from public, anon, authenticated, service_role, mcp_import;

create function public.read_attendance_v2_correction(p_review_key uuid,p_kind text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_scope record;
  v_case private.attendance_v2_correction_cases%rowtype;
  v_request private.attendance_v2_correction_events%rowtype;
  v_last private.attendance_v2_correction_events%rowtype;
  v_approved private.attendance_v2_correction_events%rowtype;
  v_candidate private.attendance_v2_correction_candidates%rowtype;
  v_approve bigint;
  v_remand bigint;
  v_previous bigint;
  v_own_candidates jsonb;
  v_state text;
  v_source_current boolean;
begin
  if p_kind is null or p_kind not in ('own','review') then return null; end if;
  select * into v_scope from private.attendance_v2_correction_scope(p_review_key,
    case when p_kind='own' then 'request-own-correction' else 'view-review' end);
  if not found then return null; end if;
  if p_kind='review' then
    select s.grant_version into v_approve from private.attendance_v2_correction_scope(p_review_key,'approve') s;
    select s.grant_version into v_remand from private.attendance_v2_correction_scope(p_review_key,'remand') s;
  end if;
  select * into v_case from private.attendance_v2_correction_cases c where c.review_key=p_review_key
    and c.organization_id=v_scope.organization_id and c.staff_id=v_scope.staff_id
    and c.subject_actor_id=v_scope.subject_actor_id and c.assignment_version=v_scope.assignment_version for share;
  if not found or not private.is_session_active() then return null; end if;
  if p_kind='own' then
    v_state := private.attendance_v2_correction_owner_state(v_case);
    if v_state is null then return null; end if;
    -- Do not make a replacement selectable while the prior request is pending.
    -- A later input/rule version does not silently terminate the earlier request.
    v_own_candidates := case when v_state='pending' then '[]'::jsonb else
      private.attendance_v2_correction_selectable_candidates(
      p_review_key,v_case.input_revision,v_case.rule_revision) end;
    return pg_catalog.jsonb_build_object('kind','own','reviewKey',p_review_key,'expectedRevision',v_case.state_version::text,
      'modeVersion',v_scope.mode_version,'controlVersion',v_scope.control_version,'grantVersion',v_scope.grant_version,
      'assignmentVersion',v_scope.assignment_version,
      'workDate',pg_catalog.to_char(v_case.work_date,'YYYY-MM-DD'),'applicationState',v_state,'candidates',v_own_candidates);
  end if;

  select * into v_request from private.attendance_v2_correction_events e
    where e.review_key=p_review_key and e.event_key=v_case.application_event and e.operation='request-own-correction';
  if not found then return null; end if;
  select * into v_last from private.attendance_v2_correction_events e
    where e.review_key=p_review_key and e.event_key=v_case.last_event;
  if not found then return null; end if;
  select * into v_candidate from private.attendance_v2_correction_candidates c
    where c.review_key=p_review_key and c.candidate_key=v_request.candidate_key;
  if not found then return null; end if;
  if v_request.prior_approval_event is not null then
    select * into v_approved from private.attendance_v2_correction_events e where e.review_key=p_review_key
      and e.event_key=v_request.prior_approval_event and e.operation='approve';
    if not found then return null; end if;
    select c.worked_seconds into v_previous from private.attendance_v2_correction_candidates c
      where c.review_key=p_review_key and c.candidate_key=v_approved.candidate_key;
  end if;
  v_state := case v_last.operation when 'approve' then 'approved' when 'remand' then 'returned' else 'pending' end;
  v_source_current := v_candidate.input_revision=v_case.input_revision and v_candidate.rule_revision=v_case.rule_revision
    and v_request.input_revision=v_case.input_revision and v_request.rule_revision=v_case.rule_revision
    and (v_state<>'pending' or v_request.prior_approval_event is not distinct from v_case.approval_event);
  -- Keep a valid authorized review visible, but do not offer an operation
  -- the writer has to reject because the application's source is no longer current.
  return pg_catalog.jsonb_build_object('kind','review','reviewKey',p_review_key,'expectedRevision',v_case.state_version::text,
    'modeVersion',v_scope.mode_version,'controlVersion',v_scope.control_version,
    'assignmentVersion',v_scope.assignment_version,'viewGrantVersion',v_scope.grant_version,
    'approveGrantVersion',case when v_state='pending' and v_source_current and v_request.actor_id<>v_scope.actor_id then v_approve end,
    'remandGrantVersion',case when v_state='pending' and v_source_current and v_request.actor_id<>v_scope.actor_id then v_remand end,
    'state',v_state,'subjectLabel',v_scope.subject_label,'workDate',pg_catalog.to_char(v_case.work_date,'YYYY-MM-DD'),
    'reason',v_request.reason,'previousApprovedSeconds',v_previous,'proposedSeconds',v_candidate.worked_seconds,
    'evidence',case when not v_source_current then 'source-changed'
      when v_candidate.complete then 'complete' else 'incomplete' end);
end;
$$;

create function public.write_attendance_v2_correction(
  p_review_key uuid,p_operation text,p_expected_version bigint,p_mode_version bigint,p_control_version bigint,p_assignment_version bigint,
  p_grant_version bigint,p_view_grant_version bigint,p_request_id uuid,p_candidate_key uuid,p_reason text
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_scope record;
  v_view record;
  v_case private.attendance_v2_correction_cases%rowtype;
  v_pending private.attendance_v2_correction_events%rowtype;
  v_existing private.attendance_v2_correction_events%rowtype;
  v_candidate private.attendance_v2_correction_candidates%rowtype;
  v_reason text;
  v_candidate_key uuid;
  v_event uuid;
begin
  if p_reason is not null and pg_catalog.octet_length(p_reason)>2000 then return null; end if;
  v_reason := pg_catalog.regexp_replace(p_reason,'^[[:space:]]+|[[:space:]]+$','','g');
  if p_review_key is null or p_request_id is null or p_operation is null
    or p_operation not in ('request-own-correction','approve','remand')
    or p_expected_version is null or p_expected_version not between 1 and 9007199254740991
    or (p_operation='request-own-correction') is distinct from (p_candidate_key is not null)
    or (p_operation='request-own-correction') is distinct from (p_view_grant_version is null)
    or (p_operation='approve' and p_reason is not null)
    or (p_operation<>'approve' and (v_reason is null or pg_catalog.char_length(v_reason) not between 1 and 500
      or pg_catalog.octet_length(v_reason)>2000)) then return null; end if;

  -- Always acquire view grant before approval/remand to match the reader's lock order.
  if p_operation<>'request-own-correction' then
    select * into v_view from private.attendance_v2_correction_scope(p_review_key,'view-review');
    if not found or v_view.grant_version is distinct from p_view_grant_version then return null; end if;
  end if;
  select * into v_scope from private.attendance_v2_correction_scope(p_review_key,p_operation);
  if not found or p_mode_version is distinct from v_scope.mode_version
    or p_control_version is distinct from v_scope.control_version
    or p_assignment_version is distinct from v_scope.assignment_version
    or p_grant_version is distinct from v_scope.grant_version then return null; end if;
  select * into v_case from private.attendance_v2_correction_cases c where c.review_key=p_review_key
    and c.organization_id=v_scope.organization_id and c.staff_id=v_scope.staff_id
    and c.subject_actor_id=v_scope.subject_actor_id and c.assignment_version=v_scope.assignment_version for update;
  if not found or not private.is_session_active() or not exists (
    select from public.user_session_activity a where a.user_id=v_scope.actor_id and a.auth_session_id=auth.jwt()->>'session_id'
      and a.revoked_at is null and a.absolute_expires_at>pg_catalog.clock_timestamp()
  ) then return null; end if;

  select * into v_existing from private.attendance_v2_correction_events e where e.organization_id=v_scope.organization_id
    and e.actor_id=v_scope.actor_id and e.request_id=p_request_id;
  if found then
    if v_existing.review_key is distinct from p_review_key or v_existing.operation is distinct from p_operation
      or v_existing.base_version is distinct from p_expected_version
      or v_existing.mode_version is distinct from p_mode_version or v_existing.control_version is distinct from p_control_version
      or v_existing.grant_version is distinct from p_grant_version
      or v_existing.view_grant_version is distinct from p_view_grant_version
      or v_existing.subject_actor_id is distinct from v_scope.subject_actor_id
      or v_existing.assignment_version is distinct from p_assignment_version or v_existing.reason is distinct from v_reason
      or (p_operation='request-own-correction' and v_existing.candidate_key is distinct from p_candidate_key)
      or v_existing.input_revision is distinct from v_case.input_revision or v_existing.rule_revision is distinct from v_case.rule_revision
      or v_case.last_event is distinct from v_existing.event_key
      or v_case.state_version is distinct from v_case.last_event_version then
      return pg_catalog.jsonb_build_object('status','changed');
    end if;
  else
    if v_case.state_version is distinct from p_expected_version then return pg_catalog.jsonb_build_object('status','changed'); end if;
    if p_operation='request-own-correction' then
      -- This case is already locked. Exact acknowledged replay was checked above
      -- and never inserts again. New requests cannot replace an undecided one.
      if coalesce(private.attendance_v2_correction_owner_state(v_case),'pending')='pending' then
        return pg_catalog.jsonb_build_object('status','changed');
      end if;
      v_candidate_key := p_candidate_key;
      -- Do not trust the application allowlist. Re-evaluate exactly the same
      -- current, complete, distinct, bounded and unsubmitted set inside this write.
      if not exists (
        select from pg_catalog.jsonb_array_elements(private.attendance_v2_correction_selectable_candidates(
          p_review_key,v_case.input_revision,v_case.rule_revision)) c(item)
        where c.item->>'key'=v_candidate_key::text
      ) then return pg_catalog.jsonb_build_object('status','changed'); end if;
    else
      select * into v_pending from private.attendance_v2_correction_events e where e.review_key=p_review_key
        and e.event_key=v_case.application_event and e.event_key=v_case.last_event
        and e.operation='request-own-correction' and e.input_revision=v_case.input_revision
        and e.rule_revision=v_case.rule_revision and e.prior_approval_event is not distinct from v_case.approval_event;
      if not found then return pg_catalog.jsonb_build_object('status','changed'); end if;
      if v_pending.actor_id=v_scope.actor_id then return null; end if;
      v_candidate_key := v_pending.candidate_key;
    end if;
    select * into v_candidate from private.attendance_v2_correction_candidates c
      where c.review_key=p_review_key and c.candidate_key=v_candidate_key
        and c.input_revision=v_case.input_revision and c.rule_revision=v_case.rule_revision;
    if not found or (p_operation in ('request-own-correction','approve') and not v_candidate.complete) then
      return pg_catalog.jsonb_build_object('status','changed');
    end if;
    insert into private.attendance_v2_correction_events (
      review_key,organization_id,actor_id,request_id,operation,base_version,mode_version,control_version,grant_version,view_grant_version,
      subject_actor_id,assignment_version,input_revision,rule_revision,candidate_key,prior_application_event,prior_approval_event,reason
    ) values (p_review_key,v_scope.organization_id,v_scope.actor_id,p_request_id,p_operation,p_expected_version,
      p_mode_version,p_control_version,p_grant_version,p_view_grant_version,v_scope.subject_actor_id,p_assignment_version,v_case.input_revision,v_case.rule_revision,v_candidate_key,
      v_case.application_event,v_case.approval_event,v_reason)
    on conflict (organization_id,actor_id,request_id) do nothing returning event_key into v_event;
    if not found then return pg_catalog.jsonb_build_object('status','changed'); end if;

    update private.attendance_v2_correction_cases c set last_event=v_event,
      application_event=case when p_operation='request-own-correction' then v_event else c.application_event end,
      approval_event=case when p_operation='approve' then v_event else c.approval_event end
    where c.review_key=p_review_key;

    insert into public.audit_events (organization_id,actor_id,action_type,resource_type,resource_id,
      session_id,request_id,outcome,details)
    values (v_scope.organization_id,v_scope.actor_id,'attendance_v2.correction.'||p_operation,
      'attendance_v2_correction',p_review_key::text,auth.jwt()->>'session_id',p_request_id::text,'success','{}'::jsonb);
  end if;
  return pg_catalog.jsonb_build_object('status','confirmed','action',p_operation,'reviewKey',p_review_key,
    'expectedRevision',p_expected_version::text,'assignmentVersion',p_assignment_version,'requestId',p_request_id);
end;
$$;

alter function public.read_attendance_v2_correction(uuid,text) owner to postgres;
alter function public.write_attendance_v2_correction(uuid,text,bigint,bigint,bigint,bigint,bigint,bigint,uuid,uuid,text) owner to postgres;
revoke all on function public.read_attendance_v2_correction(uuid,text),
  public.write_attendance_v2_correction(uuid,text,bigint,bigint,bigint,bigint,bigint,bigint,uuid,uuid,text)
  from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.read_attendance_v2_correction(uuid,text),
  public.write_attendance_v2_correction(uuid,text,bigint,bigint,bigint,bigint,bigint,bigint,uuid,uuid,text) to authenticated;
