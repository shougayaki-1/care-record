-- #455. A genuine completion superseded during the last read closes its
-- lease. No late result, digest or retry deadline can become current.
create or replace function private.attendance_v2_recalc_step(
  p_target uuid,p_op text,p_lease uuid default null,p_digest text default null,p_delay_ms integer default null
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  t private.attendance_v2_recalc_targets%rowtype; e private.attendance_v2_recalc_events%rowtype;
  s jsonb; before_commit jsonb; ts timestamptz; leased uuid; due timestamptz; next_status text;
  changed_during_completion boolean:=false;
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
      changed_during_completion:=s is distinct from before_commit;
      if changed_during_completion and before_commit->>'status'='observed' then s:=before_commit; end if;
    end if;
    if not changed_during_completion then
      perform private.attendance_v2_dependency_lock(t.organization_id);
      before_commit:=private.attendance_v2_recalc_receipts(t);
      if before_commit->>'status' is distinct from 'observed' then return unavailable; end if;
      changed_during_completion:=before_commit->>'pin' is distinct from coalesce(s->>'receiptPin',s->>'pin');
      -- For metadata-only work the receipt IS the full basis. A sealed
      -- candidate must instead read the native basis outside this lock
      -- on its next claim. Queued events can never attest to a result.
      if t.case_id is null then s:=before_commit; end if;
    end if;
  end if;
  ts:=pg_catalog.clock_timestamp();
  if changed_during_completion or e.basis is distinct from s->>'pin' or (p_op='sweep' and e.status='held') then
    if p_op='inspect' then return stale; end if;
    -- The latest inputs are already durable in the receipt stream. Neither
    -- sweep nor a competing claim may hide the active lease behind a new
    -- queue entry. Only its owner can acknowledge that the work is stale.
    if e.status='running' and e.retry_at>ts and not completing then
      return pg_catalog.jsonb_build_object('status','running','attempt',e.attempt,
        'modeVersion',s->'modeVersion','formalRecalculation','not-attested',
        'lagMs',greatest(0,pg_catalog.floor(extract(epoch from (ts-e.pending_since))*1000)));
    end if;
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
revoke all on function private.attendance_v2_recalc_step(uuid,text,uuid,text,integer)
  from public,anon,authenticated,service_role,mcp_import;
