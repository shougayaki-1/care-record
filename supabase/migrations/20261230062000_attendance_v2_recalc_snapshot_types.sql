-- Keep the existing invoker rights, ACLs, pins and stored events.
-- Explicit JSONB literals.

create or replace function private.attendance_v2_recalc_basis(t private.attendance_v2_recalc_targets)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  s jsonb; a private.attendance_v2_month_close_artifacts%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype; rules jsonb;
  lo date; hi date; d date; ws integer; ms integer; at_time timestamptz;
  scope_pin jsonb; meta jsonb; pins jsonb:='[]'::jsonb; close_version bigint;
  unavailable constant jsonb:='{"status":"held"}'::jsonb;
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

create or replace function private.attendance_v2_recalc_step(
  p_target uuid,p_op text,p_lease uuid default null,p_digest text default null,p_delay_ms integer default null
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  t private.attendance_v2_recalc_targets%rowtype; e private.attendance_v2_recalc_events%rowtype;
  s jsonb; before_commit jsonb; ts timestamptz; leased uuid; due timestamptz; next_status text;
  completing boolean:=p_op in ('candidate','observed','failed','held');
  unavailable constant jsonb:='{"status":"unavailable"}'::jsonb;
  stale constant jsonb:='{"status":"stale"}'::jsonb;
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
