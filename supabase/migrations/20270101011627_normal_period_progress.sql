-- #301 / #455. Shared period status for the payroll register and worker.
-- No dispatch or inferred "current" state while the first job is pending.
-- Mutable dispatch cursor only. No second queue of results and no payroll
-- amounts. The version ledger remains append-only even after a failed run.
create table private.attendance_recalc_progress (
  target_id uuid primary key references private.attendance_v2_recalc_targets,
  generation uuid not null default gen_random_uuid(),
  state text not null default 'queued' check (state in ('queued','current','held','excluded','retry','failed')),
  pending_since timestamptz not null default clock_timestamp(),
  due_at timestamptz default clock_timestamp(),
  attempts integer not null default 0 check (attempts between 0 and 5),
  checked_at timestamptz,
  checked_snapshot pg_snapshot,
  input_pin text,
  -- Multiple contracts may share one nominal cut-off. One blocked contract
  -- must not hide another contract's candidate for the same employee.
  contract_pins jsonb,
  contract_reasons jsonb,
  check ((contract_pins is null and contract_reasons is null) or
    (state in ('current','held') and contract_pins is not null and contract_reasons is not null
      and jsonb_typeof(contract_pins)='object' and jsonb_typeof(contract_reasons)='object')),
  worked_seconds integer check (worked_seconds between 0 and 86400),
  reason text,
  check (state='held' or (state in ('queued','retry'))=(due_at is not null))
);
create index attendance_recalc_due on private.attendance_recalc_progress(due_at,target_id)
  where due_at is not null;
create index attendance_recalc_failed on private.attendance_recalc_progress(target_id)
  where state='failed';

alter table private.attendance_recalc_progress enable row level security;
alter table private.attendance_recalc_progress force row level security;
revoke all on private.attendance_recalc_progress
  from public,anon,authenticated,service_role,mcp_import;

create function private.recalc_status(p_org uuid,p_staff uuid,p_start date,p_end date,p_effect text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce((
    select jsonb_build_object('state',p.state,'checkedAt',p.checked_at,
      'reason',case when p.state in ('held','excluded') then p.reason end,
      'workedSeconds',p.worked_seconds,'pin',p.input_pin,
      'contractPins',p.contract_pins,'contractReasons',p.contract_reasons)
    from private.attendance_v2_recalc_targets t join private.attendance_recalc_progress p using(target_id)
    where t.employer_id is null and
      (t.organization_id,t.worker_id,t.period_start,t.period_until,t.effect)=(p_org,p_staff,p_start,p_end,p_effect)
  ),'{"state":"unrequested","checkedAt":null,"reason":null,"workedSeconds":null,"pin":null}'::jsonb)
$$;

revoke all on function private.recalc_status(uuid,uuid,date,date,text)
  from public,anon,authenticated,service_role,mcp_import;
