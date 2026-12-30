-- #455. One private, replayable work stream per target and dependency window.
-- This service-internal ledger has no runtime grants, publisher, V1 trigger,
-- cron or formal consumer. Only digests leave the native read boundary.
create table private.attendance_v2_recalc_targets (
  target_id uuid primary key default pg_catalog.gen_random_uuid(),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null, worker_id uuid not null,
  period_kind text not null check (period_kind in ('day','week','variable-period','premium-month','payroll-period')),
  period_start date not null, period_until date not null,
  window_start date not null, window_until date not null,
  effect text not null check (effect in ('time','payroll')),
  -- The optional close case binds a complete native #413 calculation. A
  -- receipt-only target is useful for invalidation, never proof of coverage.
  case_id uuid references private.attendance_v2_month_close_artifacts(case_id),
  check (window_start between date '1000-01-01' and date '9999-11-30'
    and window_until between date '1000-01-02' and date '9999-12-01'
    and window_until-window_start between 1 and 366
    and window_start<=period_start and period_start<period_until and period_until<=window_until),
  unique nulls not distinct (organization_id,employer_id,office_id,worker_id,period_kind,
    period_start,period_until,window_start,window_until,effect,case_id)
);
create table private.attendance_v2_recalc_events (
  target_id uuid not null references private.attendance_v2_recalc_targets,
  revision bigint not null check (revision>0),
  basis text not null check (basis~'^[0-9a-f]{64}$'),
  status text not null check (status in ('queued','running','failed','held','observed','candidate')),
  attempt integer not null check (attempt>=0),
  lease_id uuid unique, retry_at timestamptz,
  digest text check (digest~'^[0-9a-f]{64}$'),
  recorded_at timestamptz not null, pending_since timestamptz not null,
  primary key(target_id,revision),
  check ((status='running')=(lease_id is not null)),
  check ((status in ('running','failed'))=(retry_at is not null)),
  check ((status='candidate')=(digest is not null)),
  check ((status='queued')=(attempt=0))
);
alter table private.attendance_v2_recalc_targets enable row level security;
alter table private.attendance_v2_recalc_targets force row level security;
alter table private.attendance_v2_recalc_events enable row level security;
alter table private.attendance_v2_recalc_events force row level security;
revoke all on private.attendance_v2_recalc_targets,private.attendance_v2_recalc_events
 from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_recalc_targets_immutable before update or delete or truncate
 on private.attendance_v2_recalc_targets for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_recalc_events_immutable before update or delete or truncate
 on private.attendance_v2_recalc_events for each statement execute function private.attendance_v2_privilege_immutable();

-- Mirror #54001: time depends on the whole boundary window, rates and
-- payroll selections only on the target period, even for a wider window.
create function private.attendance_v2_recalc_receipts(t private.attendance_v2_recalc_targets)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare timed jsonb; paid jsonb;
begin
  if t.effect is null or t.effect not in ('time','payroll') then return '{"status":"held"}'::jsonb; end if;
  timed:=private.attendance_v2_dependency_snapshot(t.organization_id,t.employer_id,t.office_id,t.worker_id,
    t.window_start,t.window_until,'time');
  if timed->>'status' is distinct from 'observed' or t.effect='time' then return timed; end if;
  paid:=private.attendance_v2_dependency_snapshot(t.organization_id,t.employer_id,t.office_id,t.worker_id,
    t.period_start,t.period_until,'payroll');
  if paid->>'status' is distinct from 'observed' or paid->'modeVersion' is distinct from timed->'modeVersion'
    then return '{"status":"held"}'::jsonb; end if;
  return (timed-'receiptCount')||pg_catalog.jsonb_build_object('pin',private.attendance_v2_month_close_hash(
    pg_catalog.jsonb_build_array('payroll-job-v1',timed->'pin',paid->'pin')));
end$$;

-- A source version is the exact #54001 receipt set, augmented on a sealed
-- ordinary case with the native #393 report versions over ALL required days.
-- It is never a cursor based on allocation order, max(timestamp) or a count.
create function private.attendance_v2_recalc_basis(t private.attendance_v2_recalc_targets)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  s jsonb; a private.attendance_v2_month_close_artifacts%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype; rules jsonb;
  lo date; hi date; d date; ws integer; ms integer; at_time timestamptz;
  scope_pin jsonb; meta jsonb; pins jsonb:='[]'; close_version bigint;
  unavailable constant jsonb:='{"status":"held"}';
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return unavailable; end if;
  s:=private.attendance_v2_recalc_receipts(t);
  if s->>'status' is distinct from 'observed' then return s; end if;
  if t.case_id is null then return s; end if;
  select x.* into strict a from private.attendance_v2_month_close_artifacts x
   where (x.case_id,x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_start,x.period_end_exclusive,x.mode_version)
    =(t.case_id,t.organization_id,t.employer_id,t.office_id,t.worker_id,t.period_start,t.period_until,(s->>'modeVersion')::bigint);
  select h.head_version into strict close_version from private.attendance_v2_close_heads h
   where (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.state,h.active_result_version,h.head_version)
    =(a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,'finalized',a.result_version,a.head_version);
  select x.* into strict b from private.attendance_v2_privilege_bindings x
   join private.attendance_v2_month_close_cases c on c.binding_version=x.version
   where c.case_id=t.case_id and (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_kind)
     =(t.organization_id,t.employer_id,t.office_id,t.worker_id,'worker');
  rules:=private.resolve_attendance_v2_ordinary_rule_version(t.organization_id,t.employer_id,t.office_id,t.worker_id,
    b.assignment_version,b.employment_version,t.period_start,t.period_until,a.mode_version,null);
  if rules->>'status' is distinct from 'resolved' or rules->>'regime' is distinct from 'ordinary' then return unavailable; end if;
  ws:=(rules->>'weekStartsOn')::integer; ms:=(rules#>>'{monthlyOvertimePeriod,startDay}')::integer;
  if ws is null or ms is null or ws not between 0 and 6 or ms not between 1 and 28 then return unavailable; end if;
  lo:=case when ms=1 then t.period_start else (t.period_start-interval '1 month')::date+ms-1 end;
  hi:=t.period_until+ms-1;
  lo:=lo-((extract(dow from lo)::integer-ws+7)%7);
  hi:=hi+((ws-extract(dow from hi)::integer+7)%7);
  if (lo,hi) is distinct from (t.window_start,t.window_until) or hi-lo not between 1 and 80
    or private.resolve_attendance_v2_ordinary_rule_version(t.organization_id,t.employer_id,t.office_id,t.worker_id,
      b.assignment_version,b.employment_version,lo,hi,a.mode_version,(rules->>'ruleVersion')::bigint) is distinct from rules
  then return unavailable; end if;
  for d in select lo+i from pg_catalog.generate_series(0,hi-lo-1) i loop
    at_time:=pg_catalog.clock_timestamp();
    scope_pin:=private.attendance_v2_approved_actual_day_scope(t.organization_id,t.employer_id,t.office_id,t.worker_id,
      b.assignment_version,b.employment_version,d,a.mode_version,at_time);
    if scope_pin is null then return unavailable; end if;
    meta:=null;
    if scope_pin#>>'{selection,sourceSelection}'='care_records' then
      meta:=private.attendance_v2_visit_duty_native_meta(t.organization_id,(scope_pin->>'legacyStaff')::uuid,d,at_time);
      if meta->>'fingerprint' is null then return unavailable; end if;
    elsif scope_pin#>>'{selection,sourceSelection}' is distinct from 'manual' then return unavailable;
    end if;
    pins:=pins||pg_catalog.jsonb_build_array(private.attendance_v2_month_close_hash(
      pg_catalog.jsonb_build_array(d,scope_pin,meta->>'fingerprint')));
  end loop;
  return s||pg_catalog.jsonb_build_object('receiptPin',s->>'pin','sealVersion',a.result_version,'pin',private.attendance_v2_month_close_hash(
    pg_catalog.jsonb_build_array('native-job-v1',s->>'pin',a.case_id,a.result_version,close_version,rules,pins)));
exception when no_data_found or too_many_rows or data_exception then return unavailable;
end$$;

-- Registration is independent of delivery. Regular reconciliation enumerates
-- the authoritative catalog again, so a lost first delivery is recoverable.
create function private.attendance_v2_recalc_register(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_kind text,p_start date,p_until date,
  p_lo date,p_hi date,p_effect text,p_case uuid default null
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare t private.attendance_v2_recalc_targets%rowtype; id uuid;
begin
  t:=(pg_catalog.gen_random_uuid(),p_org,p_employer,p_office,p_worker,p_kind,p_start,p_until,p_lo,p_hi,p_effect,p_case);
  if p_kind is null or p_start is null or p_until is null or p_lo>p_start or p_start>=p_until or p_until>p_hi
    or p_kind not in ('day','week','variable-period','premium-month','payroll-period')
    or (p_case is not null and p_kind<>'payroll-period')
    or private.attendance_v2_recalc_basis(t)->>'status' is distinct from 'observed'
  then return null; end if;
  insert into private.attendance_v2_recalc_targets select (t).* on conflict do nothing returning target_id into id;
  if id is null then
    select x.target_id into id from private.attendance_v2_recalc_targets x
     where (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_kind,x.period_start,x.period_until,
       x.window_start,x.window_until,x.effect)=(p_org,p_employer,p_office,p_worker,p_kind,p_start,p_until,p_lo,p_hi,p_effect)
       and x.case_id is not distinct from p_case;
  end if;
  return id;
exception when check_violation or data_exception then return null;
end$$;

-- Poll/sweep and delivery share one transition function. Short transactions
-- only: release the target row before any external calculation. A lease is
-- single-use, never renewed by a replay. Revisions are local to the target.
create function private.attendance_v2_recalc_step(
  p_target uuid,p_op text,p_lease uuid default null,p_digest text default null,p_delay_ms integer default null
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  t private.attendance_v2_recalc_targets%rowtype; e private.attendance_v2_recalc_events%rowtype;
  s jsonb; before_commit jsonb; ts timestamptz; leased uuid; due timestamptz; next_status text;
  completing boolean:=p_op in ('candidate','observed','failed','held');
  unavailable constant jsonb:='{"status":"unavailable"}';
  stale constant jsonb:='{"status":"stale"}';
begin
  if p_target is null or p_op is null or p_op not in ('inspect','sweep','claim','candidate','observed','failed','held')
    or completing is distinct from (p_lease is not null)
    or (p_op='candidate') is distinct from (p_digest is not null) or p_digest !~ '^[0-9a-f]{64}$'
    or (p_op in ('claim','failed')) is distinct from (p_delay_ms is not null) or p_delay_ms not between 1 and 86400000
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
  then return unavailable; end if;
  select * into t from private.attendance_v2_recalc_targets where target_id=p_target for update;
  if not found or (p_op='candidate' and t.case_id is null) or (p_op='observed' and t.case_id is not null)
  then return unavailable; end if;
  select * into e from private.attendance_v2_recalc_events where target_id=p_target order by revision desc limit 1;
  if completing and (e.status is distinct from 'running' or e.lease_id is distinct from p_lease) then return stale; end if;
  s:=private.attendance_v2_recalc_basis(t);
  if s->>'status' is distinct from 'observed' then return unavailable; end if;
  if completing then
    -- Pin the active seal until commit. Do not lock any V1 record or perform
    -- the native calculation under the dependency receipt insertion lock.
    if t.case_id is not null then
      perform 1 from private.attendance_v2_close_heads h
       join private.attendance_v2_month_close_artifacts a on a.case_id=t.case_id
       where (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.state,h.head_version,h.active_result_version)
         =(t.organization_id,t.worker_id,'attendance',t.period_start,t.period_until,'finalized',a.head_version,a.result_version)
       for share of h;
      if not found then return unavailable; end if;
      before_commit:=private.attendance_v2_recalc_basis(t);
      if s is distinct from before_commit then return stale; end if;
    end if;
    perform private.attendance_v2_dependency_lock(t.organization_id);
    before_commit:=private.attendance_v2_recalc_receipts(t);
    if before_commit->>'status' is distinct from 'observed' then return unavailable; end if;
    if before_commit->>'pin' is distinct from coalesce(s->>'receiptPin',s->>'pin') then return stale; end if;
  end if;
  ts:=pg_catalog.clock_timestamp();
  if e.basis is distinct from s->>'pin' or (p_op='sweep' and e.status='held') then
    if p_op='inspect' then return stale; end if;
    insert into private.attendance_v2_recalc_events(target_id,revision,basis,status,attempt,recorded_at,pending_since)
      values(p_target,coalesce(e.revision,0)+1,s->>'pin','queued',0,ts,ts) returning * into e;
    if completing then return stale; end if;
  end if;
  if completing then
    if e.retry_at<=ts then return stale; end if;
    next_status:=p_op;
  elsif p_op='claim' and (e.status='queued' or (e.status in ('running','failed') and e.retry_at<=ts)) then
    next_status:='running'; leased:=pg_catalog.gen_random_uuid();
  end if;
  if next_status is not null then
    if p_delay_ms is not null then due:=ts+p_delay_ms*interval '1 millisecond'; end if;
    insert into private.attendance_v2_recalc_events(target_id,revision,basis,status,attempt,lease_id,retry_at,digest,recorded_at,pending_since)
     values(p_target,e.revision+1,e.basis,next_status,e.attempt+case when leased is null then 0 else 1 end,
       leased,due,p_digest,ts,e.pending_since) returning * into e;
  end if;
  return pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'status',case when leased is not null then 'claimed' else e.status end,
    'attempt',e.attempt,'lease',leased,'modeVersion',s->'modeVersion',
    'caseId',case when leased is not null then t.case_id end,
    'effect',case when leased is not null then t.effect end,
    'sealVersion',case when leased is not null then s->'sealVersion' end,
    'basis',case when leased is not null then e.basis end,
    'lagMs',greatest(0,pg_catalog.floor(extract(epoch from
      ((case when e.status in ('observed','candidate') then e.recorded_at else ts end)-e.pending_since))*1000)),
    'formalRecalculation','not-attested'));
end$$;
revoke all on function private.attendance_v2_recalc_receipts(private.attendance_v2_recalc_targets),
 private.attendance_v2_recalc_basis(private.attendance_v2_recalc_targets),
 private.attendance_v2_recalc_register(uuid,uuid,uuid,uuid,text,date,date,date,date,text,uuid),
 private.attendance_v2_recalc_step(uuid,text,uuid,text,integer)
 from public,anon,authenticated,service_role,mcp_import;

-- Reconstruct the #413 catalog even when the very first job was lost.
-- Eligible scopes come from the current seal and active mode only. Paging
-- uses the case UUID solely within this pass. Every new sweep starts at null.
create function private.attendance_v2_recalc_sweep(p_org uuid,p_after uuid,p_size integer)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  a record; target uuid; rules jsonb; effect_name text; result jsonb; last_case uuid;
  lo date; hi date; ws integer; ms integer; n integer:=0; missing integer:=0;
  waiting integer:=0; failed integer:=0; max_lag bigint:=0; ready integer:=0;
begin
  if p_org is null or p_size is null or p_size not between 1 and 20
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or not exists(select from private.attendance_v2_office_controls where organization_id=p_org and mode='formal')
  then return '{"status":"unavailable"}'::jsonb; end if;
  for a in
    select x.*,b.assignment_version,b.employment_version
    from private.attendance_v2_month_close_artifacts x
    join private.attendance_v2_close_heads h on
      (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.state,h.head_version,h.active_result_version)
      =(x.organization_id,x.worker_id,'attendance',x.period_start,x.period_end_exclusive,'finalized',x.head_version,x.result_version)
    join private.attendance_v2_office_controls m on (m.organization_id,m.mode,m.state_version)=(x.organization_id,'formal',x.mode_version)
    join private.attendance_v2_month_close_cases c on c.case_id=x.case_id
    left join private.attendance_v2_privilege_bindings b on b.version=c.binding_version
    where x.organization_id=p_org and (p_after is null or x.case_id>p_after) order by x.case_id limit p_size
  loop
    last_case:=a.case_id; n:=n+1;
    rules:=private.resolve_attendance_v2_ordinary_rule_version(p_org,a.employer_id,a.office_id,a.worker_id,
      a.assignment_version,a.employment_version,a.period_start,a.period_end_exclusive,a.mode_version,null);
    if rules->>'status' is distinct from 'resolved' or rules->>'regime' is distinct from 'ordinary' then
      missing:=missing+2; continue;
    end if;
    ws:=(rules->>'weekStartsOn')::integer; ms:=(rules#>>'{monthlyOvertimePeriod,startDay}')::integer;
    if ws is null or ms is null or ws not between 0 and 6 or ms not between 1 and 28 then
      missing:=missing+2; continue;
    end if;
    lo:=case when ms=1 then a.period_start else (a.period_start-interval '1 month')::date+ms-1 end;
    hi:=a.period_end_exclusive+ms-1;
    lo:=lo-((extract(dow from lo)::integer-ws+7)%7);
    hi:=hi+((ws-extract(dow from hi)::integer+7)%7);
    foreach effect_name in array array['time','payroll'] loop
      target:=private.attendance_v2_recalc_register(p_org,a.employer_id,a.office_id,a.worker_id,'payroll-period',
        a.period_start,a.period_end_exclusive,lo,hi,effect_name,a.case_id);
      result:=private.attendance_v2_recalc_step(target,'sweep');
      case result->>'status'
        when 'candidate' then ready:=ready+1;
        when 'failed' then failed:=failed+1;
        when 'running','queued' then waiting:=waiting+1;
        else missing:=missing+1;
      end case;
      max_lag:=greatest(max_lag,(result->>'lagMs')::bigint);
    end loop;
  end loop;
  return pg_catalog.jsonb_build_object('status','scanned','count',n,'pending',waiting,'failed',failed,
    'unavailable',missing,'candidates',ready,'maxLagMs',max_lag,'after',case when n=p_size then last_case end);
end$$;
revoke all on function private.attendance_v2_recalc_sweep(uuid,uuid,integer)
 from public,anon,authenticated,service_role,mcp_import;
