-- #288 / #281 §9. A versioned self-month reading store. No source coverage is
-- inferred, imported from V1, or seeded. No runtime writer or activation.
create table private.attendance_v2_self_month_snapshots (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  staff_id uuid not null references public.staffs(id) on delete cascade,
  month_start date not null check (isfinite(month_start) and extract(day from month_start) = 1),
  snapshot_version bigint not null check (snapshot_version between 1 and 9007199254740991),
  mode_version bigint not null check (mode_version between 1 and 9007199254740991),
  grant_version bigint not null check (grant_version between 1 and 9007199254740991),
  captured_at timestamptz not null check (isfinite(captured_at) and
    pg_catalog.date_trunc('milliseconds',captured_at at time zone 'UTC') = captured_at at time zone 'UTC'),
  complete boolean not null default false,
  attendance_revision uuid not null,
  shifts_revision uuid not null,
  applications_revision uuid not null,
  attendance_state text not null check (attendance_state in ('current','updating','unavailable')),
  -- The runtime reader can distinguish updating, never infer the raw state.
  is_updating boolean generated always as (attendance_state = 'updating') stored,
  worked_seconds bigint check (worked_seconds between 0 and 9007199254740991),
  overtime_seconds bigint check (overtime_seconds between 0 and 9007199254740991),
  expected_shifts integer not null check (expected_shifts between 0 and 500),
  expected_applications integer not null check (expected_applications between 0 and 500),
  check (attendance_state = 'current' or (worked_seconds is null and overtime_seconds is null)),
  primary key (organization_id,staff_id,month_start,snapshot_version)
);

create table private.attendance_v2_self_month_heads (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  staff_id uuid not null references public.staffs(id) on delete cascade,
  month_start date not null check (isfinite(month_start) and extract(day from month_start) = 1),
  -- A head may be held without a current snapshot. A NULL pointer never yields values.
  snapshot_version bigint,
  head_version bigint not null check (head_version between 1 and 9007199254740991),
  mode_version bigint not null check (mode_version between 1 and 9007199254740991),
  grant_version bigint not null check (grant_version between 1 and 9007199254740991),
  attendance_revision uuid not null,
  shifts_revision uuid not null,
  applications_revision uuid not null,
  primary key (organization_id,staff_id,month_start),
  foreign key (organization_id,staff_id,month_start,snapshot_version)
    references private.attendance_v2_self_month_snapshots(organization_id,staff_id,month_start,snapshot_version)
    on delete cascade
);

-- Keep rows structured and minimal. Do not persist a free-form JSON/client name,
-- notes, or wage information in this reading projection.
create table private.attendance_v2_self_month_shifts (
  organization_id uuid not null,
  staff_id uuid not null,
  month_start date not null,
  snapshot_version bigint not null,
  source_key uuid not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  shift_state text not null check (shift_state in ('scheduled','changed','cancelled')),
  check (isfinite(start_at) and isfinite(end_at) and start_at < end_at
    and pg_catalog.date_trunc('milliseconds',start_at at time zone 'UTC') = start_at at time zone 'UTC'
    and pg_catalog.date_trunc('milliseconds',end_at at time zone 'UTC') = end_at at time zone 'UTC'),
  -- Permit a physical crossing interval, but never rows unrelated to this JST month.
  check (end_at > (month_start::timestamp at time zone 'Asia/Tokyo')
     and start_at < ((month_start + interval '1 month') at time zone 'Asia/Tokyo')),
  primary key (organization_id,staff_id,month_start,snapshot_version,source_key),
  foreign key (organization_id,staff_id,month_start,snapshot_version)
    references private.attendance_v2_self_month_snapshots(organization_id,staff_id,month_start,snapshot_version)
    on delete cascade
);

create table private.attendance_v2_self_month_applications (
  organization_id uuid not null,
  staff_id uuid not null,
  month_start date not null,
  snapshot_version bigint not null,
  source_key uuid not null,
  kind text not null check (kind in ('correction','leave','expense')),
  application_status text not null check (application_status in ('pending','approved','rejected','returned')),
  submitted_at timestamptz not null check (isfinite(submitted_at) and
    pg_catalog.date_trunc('milliseconds',submitted_at at time zone 'UTC') = submitted_at at time zone 'UTC'),
  response_due_at timestamptz check (isfinite(response_due_at) and
    pg_catalog.date_trunc('milliseconds',response_due_at at time zone 'UTC') = response_due_at at time zone 'UTC'),
  attendance_effect text check (attendance_effect in ('pending','included')),
  -- Explicit pending only; absence does not classify legacy inclusion.
  is_explicitly_pending boolean generated always as (coalesce(attendance_effect = 'pending',false)) stored,
  included_attendance_revision uuid,
  check (response_due_at is null or application_status = 'returned'),
  check (attendance_effect is null or (kind <> 'expense' and application_status = 'approved')),
  check (coalesce(attendance_effect = 'included',false) = (included_attendance_revision is not null)),
  primary key (organization_id,staff_id,month_start,snapshot_version,source_key),
  foreign key (organization_id,staff_id,month_start,snapshot_version)
    references private.attendance_v2_self_month_snapshots(organization_id,staff_id,month_start,snapshot_version)
    on delete cascade
);

create function private.manage_attendance_v2_self_snapshot_version()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.snapshot_version := pg_catalog.nextval('private.attendance_v2_gate_version'::regclass);
    new.complete := false;
  -- Stored generated fields are computed after BEFORE triggers. Compare
  -- the underlying state, not the yet-uncomputed projection.
  elsif old.complete or not new.complete
    or (pg_catalog.to_jsonb(new) - 'complete' - 'is_updating')
      is distinct from (pg_catalog.to_jsonb(old) - 'complete' - 'is_updating') then
    raise exception 'attendance_v2_snapshot_immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

create function private.assign_attendance_v2_self_month_head_version()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  new.head_version := pg_catalog.nextval('private.attendance_v2_gate_version'::regclass);
  return new;
end;
$$;

create function private.guard_attendance_v2_self_snapshot_row()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op <> 'INSERT' then
    raise exception 'attendance_v2_snapshot_row_immutable' using errcode = '23514';
  end if;
  -- Serialize with a future writer sealing the parent. A complete snapshot
  -- cannot be enlarged or changed in place. Deletion yields count mismatch.
  perform 1 from private.attendance_v2_self_month_snapshots s
  where s.organization_id = new.organization_id and s.staff_id = new.staff_id
    and s.month_start = new.month_start and s.snapshot_version = new.snapshot_version
    and not s.complete for share;
  if not found then
    raise exception 'attendance_v2_snapshot_not_building' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger attendance_v2_self_month_snapshot_revision
  before insert or update on private.attendance_v2_self_month_snapshots
  for each row execute function private.manage_attendance_v2_self_snapshot_version();
create trigger attendance_v2_self_month_head_revision
  before insert or update on private.attendance_v2_self_month_heads
  for each row execute function private.assign_attendance_v2_self_month_head_version();
create trigger attendance_v2_self_month_shift_row_immutable
  before insert or update on private.attendance_v2_self_month_shifts
  for each row execute function private.guard_attendance_v2_self_snapshot_row();
create trigger attendance_v2_self_month_application_row_immutable
  before insert or update on private.attendance_v2_self_month_applications
  for each row execute function private.guard_attendance_v2_self_snapshot_row();

revoke all on function private.manage_attendance_v2_self_snapshot_version(),
  private.assign_attendance_v2_self_month_head_version(), private.guard_attendance_v2_self_snapshot_row()
  from public, anon, authenticated, service_role, mcp_import;

alter table private.attendance_v2_self_month_snapshots enable row level security;
alter table private.attendance_v2_self_month_snapshots force row level security;
alter table private.attendance_v2_self_month_heads enable row level security;
alter table private.attendance_v2_self_month_heads force row level security;
alter table private.attendance_v2_self_month_shifts enable row level security;
alter table private.attendance_v2_self_month_shifts force row level security;
alter table private.attendance_v2_self_month_applications enable row level security;
alter table private.attendance_v2_self_month_applications force row level security;
revoke all on table private.attendance_v2_self_month_snapshots, private.attendance_v2_self_month_heads,
  private.attendance_v2_self_month_shifts, private.attendance_v2_self_month_applications
  from public, anon, authenticated, service_role, mcp_import;

grant select (organization_id,staff_id,month_start,snapshot_version,mode_version,grant_version,captured_at,complete,
  attendance_revision,shifts_revision,applications_revision,is_updating,
  expected_shifts,expected_applications) on private.attendance_v2_self_month_snapshots to authenticated;
grant select (organization_id,staff_id,month_start,snapshot_version,head_version,mode_version,grant_version,
  attendance_revision,shifts_revision,applications_revision) on private.attendance_v2_self_month_heads to authenticated;
grant select (organization_id,staff_id,month_start,snapshot_version,source_key,start_at,end_at,shift_state)
  on private.attendance_v2_self_month_shifts to authenticated;
grant select (organization_id,staff_id,month_start,snapshot_version,source_key,kind,application_status,submitted_at,
  response_due_at,is_explicitly_pending)
  on private.attendance_v2_self_month_applications to authenticated;

create policy attendance_v2_read_own_current_month_heads
on private.attendance_v2_self_month_heads for select to authenticated using (
  exists (
    select 1 from (
      select public.read_attendance_v2_self_context(attendance_v2_self_month_heads.organization_id,'current') as c
    ) own where (own.c->>'staffId')::uuid = attendance_v2_self_month_heads.staff_id
      and (own.c->>'modeVersion')::bigint = attendance_v2_self_month_heads.mode_version
      and (own.c->>'grantVersion')::bigint = attendance_v2_self_month_heads.grant_version
  )
);

create policy attendance_v2_read_own_selected_snapshot
on private.attendance_v2_self_month_snapshots for select to authenticated using (
  complete and exists (
    select 1 from private.attendance_v2_self_month_heads h
    where (h.organization_id,h.staff_id,h.month_start,h.snapshot_version,h.mode_version,h.grant_version,
            h.attendance_revision,h.shifts_revision,h.applications_revision)
      = (attendance_v2_self_month_snapshots.organization_id,attendance_v2_self_month_snapshots.staff_id,
         attendance_v2_self_month_snapshots.month_start,attendance_v2_self_month_snapshots.snapshot_version,
         attendance_v2_self_month_snapshots.mode_version,attendance_v2_self_month_snapshots.grant_version,
         attendance_v2_self_month_snapshots.attendance_revision,attendance_v2_self_month_snapshots.shifts_revision,
         attendance_v2_self_month_snapshots.applications_revision)
  )
);

create policy attendance_v2_read_own_selected_snapshot_shifts
on private.attendance_v2_self_month_shifts for select to authenticated using (
  exists (
    select 1 from private.attendance_v2_self_month_snapshots s
    where (s.organization_id,s.staff_id,s.month_start,s.snapshot_version)
      = (attendance_v2_self_month_shifts.organization_id,attendance_v2_self_month_shifts.staff_id,
         attendance_v2_self_month_shifts.month_start,attendance_v2_self_month_shifts.snapshot_version)
  )
);
create policy attendance_v2_read_own_selected_snapshot_applications
on private.attendance_v2_self_month_applications for select to authenticated using (
  exists (
    select 1 from private.attendance_v2_self_month_snapshots s
    where (s.organization_id,s.staff_id,s.month_start,s.snapshot_version)
      = (attendance_v2_self_month_applications.organization_id,attendance_v2_self_month_applications.staff_id,
         attendance_v2_self_month_applications.month_start,attendance_v2_self_month_applications.snapshot_version)
  )
);

create function public.read_attendance_v2_self_month_heads(
  p_organization_id uuid,p_start_date date,p_end_date date,p_mode_version bigint,p_grant_version bigint
) returns jsonb language sql stable security invoker set search_path = ''
as $$
  with own as materialized (
    select public.read_attendance_v2_self_context(p_organization_id,'current') as c
  )
  select pg_catalog.jsonb_build_object(
    'actorId',own.c->>'actorId',
    'scope',pg_catalog.jsonb_build_object('tenantId',h.organization_id,'organizationId',h.organization_id,'staffId',h.staff_id),
    'mode','formal','projection','current','modeVersion',h.mode_version,'grantVersion',h.grant_version,
    'period',pg_catalog.jsonb_build_object('startDate',pg_catalog.to_char(p_start_date,'YYYY-MM-DD'),
      'endDate',pg_catalog.to_char(p_end_date,'YYYY-MM-DD')),
    'snapshotVersion',h.snapshot_version,'headVersion',h.head_version,
    'currentRevisions',pg_catalog.jsonb_build_object('attendance',h.attendance_revision,'shifts',h.shifts_revision,
      'applications',h.applications_revision)
  )
  from own
  join private.attendance_v2_self_month_heads h on h.organization_id = p_organization_id
    and h.staff_id = (own.c->>'staffId')::uuid and h.month_start = p_start_date
    and h.mode_version = p_mode_version and h.grant_version = p_grant_version
  join private.attendance_v2_self_month_snapshots s using (organization_id,staff_id,month_start,snapshot_version)
  where (own.c->>'mode') = 'formal'
    and (own.c->>'modeVersion')::bigint = p_mode_version and (own.c->>'grantVersion')::bigint = p_grant_version
    and case when p_start_date between date '0001-01-01' and date '9999-12-01'
                 and extract(day from p_start_date) = 1
      then p_end_date = (p_start_date + interval '1 month' - interval '1 day')::date
      else false end
    and s.expected_shifts = (
      select pg_catalog.count(*) from private.attendance_v2_self_month_shifts w
      where (w.organization_id,w.staff_id,w.month_start,w.snapshot_version)
        = (h.organization_id,h.staff_id,h.month_start,h.snapshot_version)
    )
    and s.expected_applications = (
      select pg_catalog.count(*) from private.attendance_v2_self_month_applications a
      where (a.organization_id,a.staff_id,a.month_start,a.snapshot_version)
        = (h.organization_id,h.staff_id,h.month_start,h.snapshot_version)
    );
$$;

create function public.read_attendance_v2_self_month_snapshot(
  p_organization_id uuid,p_start_date date,p_end_date date,p_mode_version bigint,p_grant_version bigint
) returns jsonb language sql stable security invoker set search_path = ''
as $$
  with current_read as materialized (
    select public.read_attendance_v2_self_month_heads(
      p_organization_id,p_start_date,p_end_date,p_mode_version,p_grant_version) as f
  )
  select pg_catalog.jsonb_build_object('facts',current_read.f,'snapshot',
    pg_catalog.jsonb_build_object(
      'scope',current_read.f->'scope','period',current_read.f->'period','complete',true,
      'capturedAt',pg_catalog.to_char(s.captured_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'attendance',pg_catalog.jsonb_build_object('revision',s.attendance_revision,'summary',
        -- A sealed snapshot/head only attests source continuity, not completion
        -- of every required approval (#281 §10 Q20). Publish no worked/overtime amounts.
        pg_catalog.jsonb_build_object('state',
          case when s.is_updating then 'updating' else 'unavailable' end)),
      'shifts',pg_catalog.jsonb_build_object('revision',s.shifts_revision,'rows',coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'sourceKey',w.source_key,'scope',current_read.f->'scope','state',w.shift_state,
          'startAt',pg_catalog.to_char(w.start_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'endAt',pg_catalog.to_char(w.end_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
          order by w.start_at,w.source_key)
        from private.attendance_v2_self_month_shifts w
        where (w.organization_id,w.staff_id,w.month_start,w.snapshot_version)
          = (s.organization_id,s.staff_id,s.month_start,s.snapshot_version)
      ),'[]'::jsonb)),
      'applications',pg_catalog.jsonb_build_object('revision',s.applications_revision,'rows',coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'sourceKey',a.source_key,'scope',current_read.f->'scope','kind',a.kind,'status',a.application_status,
          'submittedAt',pg_catalog.to_char(a.submitted_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
          || case when a.application_status = 'returned'
               then pg_catalog.jsonb_build_object('responseDueAt',
                 pg_catalog.to_char(a.response_due_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
               else '{}'::jsonb end
          -- Legacy inclusion metadata does not attest formal reflection.
          || case when a.is_explicitly_pending then pg_catalog.jsonb_build_object('attendanceEffect',
                 pg_catalog.jsonb_build_object('state','pending'))
               else '{}'::jsonb end
          order by a.submitted_at,a.source_key)
        from private.attendance_v2_self_month_applications a
        where (a.organization_id,a.staff_id,a.month_start,a.snapshot_version)
          = (s.organization_id,s.staff_id,s.month_start,s.snapshot_version)
      ),'[]'::jsonb))
    ))
  from current_read
  join private.attendance_v2_self_month_snapshots s
    on s.organization_id = p_organization_id and s.staff_id = (current_read.f->'scope'->>'staffId')::uuid
    and s.month_start = p_start_date and s.snapshot_version = (current_read.f->>'snapshotVersion')::bigint;
$$;

revoke all on function public.read_attendance_v2_self_month_heads(uuid,date,date,bigint,bigint),
  public.read_attendance_v2_self_month_snapshot(uuid,date,date,bigint,bigint)
  from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.read_attendance_v2_self_month_heads(uuid,date,date,bigint,bigint),
  public.read_attendance_v2_self_month_snapshot(uuid,date,date,bigint,bigint) to authenticated;
