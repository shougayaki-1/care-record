-- #292: private read contract for a sealed V2 close result. No operational writer,
-- initial rows, client privileges, payroll data or V1 data migration. A review
-- candidate/approval/preflight alone is never a sealed result.
-- A head is independent for each kind, office, exact staff and period.
create table private.attendance_v2_sealed_results (
  organization_id uuid not null,
  staff_id uuid not null,
  close_kind text not null check (close_kind in ('attendance','payroll','billing')),
  period_start date not null,
  period_end_exclusive date not null,
  result_version bigint not null check (result_version between 1 and 9007199254740991),
  mode_version bigint not null check (mode_version between 1 and 9007199254740991),
  input_revision text not null check (input_revision ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  rule_revision text not null check (rule_revision ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  result_revision text not null check (result_revision ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  source_revision text not null check (source_revision ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  -- Only the attendance result's canonical confirmed seconds can be read by a
  -- later payroll trial. No cash amount, named payload, approval or sending.
  confirmed_worked_seconds bigint,
  primary key (organization_id, staff_id, close_kind, period_start, period_end_exclusive, result_version),
  unique (organization_id, staff_id, close_kind, period_start, period_end_exclusive, result_revision),
  check (period_start >= date '1000-01-01' and period_end_exclusive < date '10000-01-01'
    and period_start < period_end_exclusive),
  check (
    (close_kind = 'attendance'
      and extract(day from period_start) = 1
      and period_end_exclusive = (period_start + interval '1 month')::date
      and confirmed_worked_seconds is not null
      and confirmed_worked_seconds between 0 and ((period_end_exclusive - period_start)::bigint * 86400))
    or (close_kind in ('payroll','billing') and confirmed_worked_seconds is null)
  )
);

create table private.attendance_v2_close_heads (
  organization_id uuid not null,
  staff_id uuid not null,
  close_kind text not null check (close_kind in ('attendance','payroll','billing')),
  period_start date not null,
  period_end_exclusive date not null,
  state text not null check (state in ('open','finalized','reopened')),
  head_version bigint not null check (head_version between 1 and 9007199254740991),
  active_result_version bigint,
  -- Survives reopening; the old result cannot later become the current result.
  last_sealed_result_version bigint,
  primary key (organization_id, staff_id, close_kind, period_start, period_end_exclusive),
  foreign key (organization_id, staff_id, close_kind, period_start, period_end_exclusive, active_result_version)
    references private.attendance_v2_sealed_results (organization_id, staff_id, close_kind, period_start,
      period_end_exclusive, result_version),
  check (period_start >= date '1000-01-01' and period_end_exclusive < date '10000-01-01'
    and period_start < period_end_exclusive),
  check (close_kind <> 'attendance' or (extract(day from period_start) = 1
    and period_end_exclusive = (period_start + interval '1 month')::date)),
  check ((state = 'finalized') = (active_result_version is not null))
);

-- The private records are not Data API endpoints. #304 will add only the
-- dedicated authorized read policy/column ACL it needs after separate review.
alter table private.attendance_v2_sealed_results enable row level security;
alter table private.attendance_v2_sealed_results force row level security;
alter table private.attendance_v2_close_heads enable row level security;
alter table private.attendance_v2_close_heads force row level security;
revoke all on table private.attendance_v2_sealed_results, private.attendance_v2_close_heads
  from public, anon, authenticated, service_role, mcp_import;

create function private.assign_attendance_v2_sealed_result_version()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  new.result_version := pg_catalog.nextval('private.attendance_v2_gate_version'::regclass);
  return new;
end;
$$;

create function private.reject_attendance_v2_immutable_history_change()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  raise exception 'Immutable attendance V2 evidence cannot be changed.' using errcode = '23514';
end;
$$;

create function private.assign_attendance_v2_close_head_version()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  previous_result bigint;
  previous_head bigint;
begin
  if tg_op = 'UPDATE' then
    if (new.organization_id, new.staff_id, new.close_kind, new.period_start, new.period_end_exclusive)
        is distinct from (old.organization_id, old.staff_id, old.close_kind, old.period_start, old.period_end_exclusive) then
      raise exception 'Attendance V2 close scope cannot be changed.' using errcode = '23514';
    end if;
    if (old.state = 'finalized' and new.state <> 'reopened')
      or (old.state = 'open' and new.state = 'reopened')
      or (old.state = 'reopened' and new.state = 'open') then
      raise exception 'Attendance V2 close transition is not permitted.' using errcode = '23514';
    end if;
    previous_result := old.last_sealed_result_version;
    previous_head := old.head_version;
  elsif new.state = 'reopened' then
    raise exception 'Attendance V2 close cannot be created as reopened.' using errcode = '23514';
  end if;

  if new.state = 'finalized' then
    if new.active_result_version is null
      or (previous_result is not null and new.active_result_version <= previous_result)
      or (previous_head is not null and new.active_result_version <= previous_head) then
      raise exception 'Attendance V2 finalization requires a new sealed result.' using errcode = '23514';
    end if;
    if not exists (
      select 1
      from private.attendance_v2_sealed_results r
      join private.attendance_v2_office_controls c on c.organization_id = r.organization_id
      where r.organization_id = new.organization_id and r.staff_id = new.staff_id
        and r.close_kind = new.close_kind and r.period_start = new.period_start
        and r.period_end_exclusive = new.period_end_exclusive and r.result_version = new.active_result_version
        and c.mode = 'formal' and c.state_version = r.mode_version
    ) then
      raise exception 'Attendance V2 sealed result does not match scope or current formal state.' using errcode = '23514';
    end if;
    new.last_sealed_result_version := new.active_result_version;
  else
    new.last_sealed_result_version := previous_result;
  end if;

  new.head_version := pg_catalog.nextval('private.attendance_v2_gate_version'::regclass);
  return new;
end;
$$;

create trigger attendance_v2_sealed_result_version
  before insert on private.attendance_v2_sealed_results
  for each row execute function private.assign_attendance_v2_sealed_result_version();
create trigger attendance_v2_sealed_result_no_mutation
  before update or delete on private.attendance_v2_sealed_results
  for each row execute function private.reject_attendance_v2_immutable_history_change();
create trigger attendance_v2_sealed_result_no_truncate
  before truncate on private.attendance_v2_sealed_results
  for each statement execute function private.reject_attendance_v2_immutable_history_change();
create trigger attendance_v2_close_head_version
  before insert or update on private.attendance_v2_close_heads
  for each row execute function private.assign_attendance_v2_close_head_version();
create trigger attendance_v2_close_head_no_delete
  before delete on private.attendance_v2_close_heads
  for each row execute function private.reject_attendance_v2_immutable_history_change();
create trigger attendance_v2_close_head_no_truncate
  before truncate on private.attendance_v2_close_heads
  for each statement execute function private.reject_attendance_v2_immutable_history_change();

-- Narrow read shape for the later boundary to join to authoritative source
-- revisions and its dedicated scoped grant. No runtime role may execute it here.
-- A Stop -> Formal transition invalidates old mode epochs, even if the head
-- still exists. This proves the sealed pointer, not the underlying source head.
create function private.read_attendance_v2_sealed_attendance_result(
  p_organization_id uuid, p_staff_id uuid, p_period_start date
) returns table (
  mode_version bigint, head_version bigint, result_version bigint,
  input_revision text, rule_revision text, result_revision text, source_revision text,
  confirmed_worked_seconds bigint
) language sql stable security invoker set search_path = ''
as $$
  select c.state_version, h.head_version, r.result_version,
    r.input_revision, r.rule_revision, r.result_revision, r.source_revision, r.confirmed_worked_seconds
  from private.attendance_v2_close_heads h
  join private.attendance_v2_sealed_results r
    on r.organization_id = h.organization_id and r.staff_id = h.staff_id and r.close_kind = h.close_kind
      and r.period_start = h.period_start and r.period_end_exclusive = h.period_end_exclusive
      and r.result_version = h.active_result_version
  join private.attendance_v2_office_controls c on c.organization_id = h.organization_id
  where h.organization_id = p_organization_id and h.staff_id = p_staff_id and h.period_start = p_period_start
    and h.close_kind = 'attendance' and h.state = 'finalized'
    and c.mode = 'formal' and r.mode_version = c.state_version;
$$;

revoke all on function private.assign_attendance_v2_sealed_result_version(),
  private.reject_attendance_v2_immutable_history_change(), private.assign_attendance_v2_close_head_version(),
  private.read_attendance_v2_sealed_attendance_result(uuid,uuid,date)
  from public, anon, authenticated, service_role, mcp_import;
