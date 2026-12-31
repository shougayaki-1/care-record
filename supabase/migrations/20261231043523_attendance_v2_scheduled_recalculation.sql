-- #455. A period observation records only the dependency version, work
-- seconds and hold class. It cannot confirm, pay or issue anything.
create table private.attendance_v2_period_observations(
 period_id uuid not null references private.attendance_v2_contract_periods,
 revision bigint not null check(revision>0),
 input_pin text not null check(input_pin~'^[0-9a-f]{64}$'),
 status text not null check(status in ('incomplete','allocation','check-close','current','reopen','difference')),
 actual_pin text not null check(actual_pin~'^[0-9a-f]{64}$'),
 worked_seconds integer check(worked_seconds between 0 and 2678400),
 missing_days integer not null check(missing_days between 0 and 31),
 recorded_at timestamptz not null default clock_timestamp(),
 primary key(period_id,revision),
 check((missing_days=0)=(worked_seconds is not null))
);
-- A rotating cursor for each authorized mandate. Continue after a restart
-- from the last committed window. No execution token or personal payload.
create table private.attendance_v2_period_scans(
 mandate_id uuid primary key references private.attendance_v2_statement_terms,
 checked_at timestamptz not null, next_at timestamptz not null,
 next_period date not null, checked_cycle date, failures int not null check(failures>=0),
 outcome text not null check(outcome in ('held','failed','current','changed','retry'))
);
do $$
declare rel text;
begin
 foreach rel in array array['attendance_v2_period_scans','attendance_v2_period_observations'] loop
   execute format('alter table private.%I enable row level security',rel);
   execute format('alter table private.%I force row level security',rel);
   execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',rel);
 end loop;
end$$;
create trigger immutable_period_observations before update or delete or truncate
 on private.attendance_v2_period_observations for each statement execute function private.attendance_v2_privilege_immutable();

-- Re-read the selected time sources without persisting personnel, report
-- facts, amounts or IDs from the original records. No full-history scan.
create function private.attendance_v2_period_input(r private.attendance_v2_contract_periods,p_refresh boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 day_key date; observed jsonb; absence jsonb; internal jsonb; native jsonb; legacy uuid; actual jsonb;
 core_days jsonb:='[]'::jsonb; series jsonb:='[]'::jsonb; deps jsonb; payable jsonb; cal jsonb; schedule jsonb; rules jsonb; seals jsonb; pin text;
 total int:=0; missing int:=0; allocation boolean:=false; gap boolean:=false; closed int;
 today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
begin
 if r.period_id is null or r.terms_pin is null or (private.attendance_v2_period_scope(r.mandate_id,r.period_start)).terms_pin
   is distinct from r.terms_pin then return null;end if;
 select legacy_staff_id into strict legacy from private.attendance_v2_identity_revisions
  where (version,organization_id,employer_id,staff_id,kind)=(r.assignment_version,r.organization_id,r.employer_id,r.worker_id,'assignment');
 rules:=private.resolve_attendance_v2_ordinary_rule_version(r.organization_id,r.employer_id,r.office_id,r.worker_id,
  r.assignment_version,r.employment_version,r.window_start,r.window_end,r.mode_version,r.rule_version);
 cal:=private.resolve_attendance_v2_holiday_calendar(r.organization_id,r.employer_id,r.office_id,r.worker_id,
  r.assignment_version,r.employment_version,r.window_start,r.window_end,r.mode_version,null);
 schedule:=private.resolve_attendance_v2_confirmed_schedule_range(r.organization_id,r.employer_id,r.office_id,r.worker_id,
  r.assignment_version,r.employment_version,r.window_start,r.window_end,r.mode_version,null);
 gap:=rules->>'status' is distinct from 'resolved' or cal->>'status' is distinct from 'approved'
   or schedule->>'status' is distinct from 'complete' or cal->'ruleVersion' is distinct from rules->'ruleVersion';
 for day_key in select r.window_start+i from generate_series(0,r.window_end-r.window_start-1) i loop
   actual:=null;
   absence:=private.attendance_v2_leave_seconds(r.organization_id,r.employer_id,r.worker_id,day_key);
   internal:=private.attendance_v2_internal_day(r.organization_id,legacy,day_key,clock_timestamp());
   native:=private.attendance_v2_visit_duty_native_meta(r.organization_id,legacy,day_key,clock_timestamp());
   if day_key<today and absence is not null and internal is not null and native is not null then
     actual:=private.attendance_v2_employer_day(r.organization_id,r.employer_id,r.office_id,r.worker_id,
       r.assignment_version,r.employment_version,day_key,r.mode_version,p_refresh);
     if absence->>'fullDay'='true' and absence->>'source' is not null then
       -- Only a confirmed full-day absence with a complete, conflict-free
       -- single employment scope may independently attest zero.
       if internal='{}' and native->'refs'='[]' and private.attendance_v2_approved_actual_day_scope(
        r.organization_id,r.employer_id,r.office_id,r.worker_id,r.assignment_version,r.employment_version,
        day_key,r.mode_version,clock_timestamp()) is not null
        and private.has_attendance_v2_manual_day_evidence(r.organization_id,r.employer_id,r.office_id,
          r.worker_id,day_key,r.mode_version) is false and not exists(
         select from private.attendance_v2_visit_duty_declarations x
          where (x.employer_id,x.worker_id,x.work_date)=(r.employer_id,r.worker_id,day_key))
       then actual:=jsonb_build_object('workedSeconds',0,'allocationPending',false,'pin',absence->'source');
       else actual:=null;end if;
     end if;
   end if;
   if actual->>'workedSeconds' is null then gap:=true;end if;
   if day_key>=r.period_start and day_key<r.period_end then
     core_days:=core_days||jsonb_build_array(jsonb_build_array(day_key,actual->'pin',internal->'version'));
     if actual->>'workedSeconds' is null then missing:=missing+1;
     else total:=total+(actual->>'workedSeconds')::int;end if;
     if actual->>'allocationPending'='true' then allocation:=true;end if;
   end if;
   series:=series||jsonb_build_array(jsonb_build_array(day_key,actual->'pin',internal->'version',native->'fingerprint',absence));
 end loop;
 select coalesce(jsonb_agg(jsonb_build_array(h.period_start,h.head_version,h.active_result_version,h.state)
   order by h.period_start,h.head_version),'[]'),count(*) filter(where h.state='finalized') into seals,closed
 from private.attendance_v2_close_heads h
 where (h.organization_id,h.staff_id,h.close_kind)=(r.organization_id,r.worker_id,'attendance')
  and h.period_start<r.period_end and h.period_end_exclusive>r.period_start;
 deps:=private.attendance_v2_dependency_snapshot(r.organization_id,r.employer_id,r.office_id,r.worker_id,
  r.window_start,r.window_end,'time');
 payable:=private.attendance_v2_dependency_snapshot(r.organization_id,r.employer_id,r.office_id,r.worker_id,
  r.period_start,r.period_end,'payroll');
 if deps->>'status' is distinct from 'observed' or payable->>'status' is distinct from 'observed'
  or (deps->>'modeVersion',payable->>'modeVersion') is distinct from (r.mode_version::text,r.mode_version::text)
  or (private.attendance_v2_period_scope(r.mandate_id,r.period_start)).terms_pin is distinct from r.terms_pin
  then return null;end if;
 pin:=private.attendance_v2_month_close_hash(jsonb_build_array(r.terms_pin,series,rules,cal->'versionPins',
   schedule->'scheduleRevision',seals,deps->'pin',payable->'pin'));
 observed:=jsonb_build_object('pin',pin,'actualPin',private.attendance_v2_month_close_hash(core_days),'missing',missing,'seconds',case when missing=0 then total end,
   'status',case when gap then 'incomplete' when allocation then 'allocation'
     when closed<>(case when date_trunc('month',r.period_start::timestamp)=date_trunc('month',(r.period_end-1)::timestamp)
       then 1 else 2 end) or exists(select from jsonb_array_elements(seals) h where h->>3<>'finalized')
     then 'check-close' else 'current' end);
 return observed;
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;

-- A change to mutable native evidence is added to the existing dependency
-- stream exactly once, even if observations cycle A -> B -> A. Re-read after
-- the receipt. The private ledger is never accepted as a formal pay result.
create function private.attendance_v2_run_period(p_id uuid)
returns text language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_contract_periods%rowtype; prior private.attendance_v2_period_observations%rowtype;
 sample jsonb; receipt jsonb; leased uuid; n bigint; state text; check_pin text;
begin
 if auth.uid() is not null or auth.jwt()->>'client_id' is not null
  or current_setting('transaction_isolation')<>'read committed' then return 'held';end if;
 select * into r from private.attendance_v2_contract_periods where period_id=p_id for update skip locked;
 if not found then return 'held';end if;
 select * into prior from private.attendance_v2_period_observations where period_id=r.period_id order by revision desc limit 1;
 n:=coalesce(prior.revision,0)+1;
 sample:=private.attendance_v2_period_input(r,true);
 if sample is null then return 'held';end if;
 if prior.input_pin=sample->>'pin' and private.attendance_v2_recalc_step(r.target_id,'inspect')->>'status'='observed'
 then return 'current';end if;
 if prior.input_pin is distinct from sample->>'pin'
   and private.attendance_v2_recalc_step(r.target_id,'inspect')->>'status'='observed' then
   perform private.attendance_v2_capture_dependency_change('actual','period:'||p_id||':'||n,
    r.organization_id,r.employer_id,r.office_id,r.worker_id,r.period_start,r.period_end,'time');
   sample:=private.attendance_v2_period_input(r,false);
   if sample is null then return 'held';end if;
 end if;
 receipt:=private.attendance_v2_recalc_step(r.target_id,'claim',null,null,90000);
 if receipt->>'status' is distinct from 'claimed' then return 'retry';end if;
 leased:=(receipt->>'lease')::uuid;
 begin
   if sample is distinct from private.attendance_v2_period_input(r,false) then
     perform private.attendance_v2_recalc_step(r.target_id,'failed',leased,null,300000);
     return 'retry';
   end if;
   state:=sample->>'status';
   if exists(select from private.attendance_v2_statements d join private.attendance_v2_statement_events e using(statement_id)
     where (d.organization_id,d.employer_id,d.contract_id,d.period_start,d.period_end)=
       (r.organization_id,r.employer_id,r.contract_id,r.period_start,r.period_end) and e.stage='finalize') then
     if prior.input_pin is not null and prior.input_pin<>sample->>'pin' then state:='difference';end if;
   elsif prior.actual_pin is not null and prior.actual_pin<>sample->>'actualPin' and exists(
     select from private.attendance_v2_close_heads h where
      (h.organization_id,h.staff_id,h.close_kind,h.state)=(r.organization_id,r.worker_id,'attendance','finalized')
      and h.period_start<r.period_end and h.period_end_exclusive>r.period_start) then state:='reopen';
   end if;
   if private.attendance_v2_recalc_step(r.target_id,'observed',leased)->>'status' is distinct from 'observed'
     then return 'retry';end if;
   check_pin:=(private.attendance_v2_period_scope(r.mandate_id,r.period_start)).terms_pin;
   if check_pin is distinct from r.terms_pin then raise check_violation;end if;
   insert into private.attendance_v2_period_observations(period_id,revision,input_pin,actual_pin,status,worked_seconds,missing_days)
    values(p_id,n,sample->>'pin',sample->>'actualPin',state,(sample->>'seconds')::integer,(sample->>'missing')::integer);
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
    values(r.organization_id,null,'attendance_v2.period.refresh','attendance_v2_contract_period',p_id::text,'success');
   return 'changed';
 exception when others then
   perform private.attendance_v2_recalc_step(r.target_id,'failed',leased,null,
     least(3600000,300000*(1<<least(4,(receipt->>'attempt')::int-1))));
   return 'failed';
 end;
end$$;

-- Same exact revision / former assignment receipts as #290. The existing
-- reconciliation API remains available for independent manual reconciliation.
create function private.attendance_v2_sync_report_changes(p_org uuid,p_limit int,p_lo date,p_hi date)
returns integer language plpgsql volatile security invoker set search_path='' as $$
declare v record; scope record; prior jsonb; next_shape jsonb; old_report jsonb;
 old_deleted boolean; impact uuid; seen int:=0;
begin
 if (p_lo is null)<>(p_hi is null) or p_hi-p_lo not between 1 and 100 or p_org is null or p_limit is null or p_limit not between 1 and 500
   or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org and c.mode='formal' for share;
 if not found then return null;end if;
 for v in
  select x.id,x.resource_id,x.version_number,private.attendance_v2_report_shape(x.snapshot) as shape,
    coalesce(x.snapshot->'report'->>'deleted_at',x.snapshot->>'deleted_at') is not null as deleted
  from public.record_versions x where x.organization_id=p_org and x.resource_type='report'
   and not exists(select from private.attendance_v2_report_observations y where y.revision_id=x.id)
   -- Include both sides of a move or soft deletion. An earlier irrelevant
   -- revision must not consume a slot or become an implicit watermark.
   and (p_lo is null or exists(
    select from private.attendance_v2_visit_assignment_days(private.attendance_v2_report_shape(x.snapshot)) a
      where a.work_day>=p_lo and a.work_day<p_hi
    union all
    select from private.attendance_v2_visit_assignment_days((
      select private.attendance_v2_report_shape(s.snapshot) from public.record_versions s
       where s.organization_id=p_org and s.resource_id=x.resource_id and s.resource_type='report'
        and s.version_number<x.version_number and s.snapshot?'report' order by s.version_number desc limit 1
    )) a where a.work_day>=p_lo and a.work_day<p_hi))
  order by x.created_at,x.id limit p_limit
 loop
  select private.attendance_v2_report_shape(s.snapshot) into old_report
   from public.record_versions s where s.resource_type='report' and s.organization_id=p_org and s.resource_id=v.resource_id
   and s.version_number<v.version_number and s.snapshot?'report'
   order by s.version_number desc limit 1;
  select coalesce(s.snapshot->'report'->>'deleted_at',s.snapshot->>'deleted_at') is not null into old_deleted
   from public.record_versions s where s.resource_type='report' and s.organization_id=p_org and s.resource_id=v.resource_id
    and s.version_number<v.version_number order by s.version_number desc limit 1;
  prior:=case when old_deleted then null else old_report end;
  next_shape:=case when v.deleted then null else coalesce(v.shape,old_report) end;
  insert into private.attendance_v2_report_observations(revision_id,organization_id,report_id,changed)
   values(v.id,p_org,v.resource_id,prior is distinct from next_shape) on conflict do nothing;
  if not found then continue;end if;
  seen:=seen+1;
  if prior is not distinct from next_shape then continue;end if;
  for scope in
   with affected as (
    select legacy,work_day,bool_or(was) previously,bool_or(not was) currently from (
     select *,true was from private.attendance_v2_visit_assignment_days(prior)
     union all select *,false from private.attendance_v2_visit_assignment_days(next_shape)
    ) s group by legacy,work_day
   )
   select distinct f.*,b.employer_id,b.staff_id,b.office_id
   from affected f
   left join lateral (
    select distinct bb.employer_id,bb.staff_id,bb.office_id
    from private.attendance_v2_identity_revisions a join private.attendance_v2_privilege_bindings bb
     on (bb.organization_id,bb.employer_id,bb.staff_id,bb.assignment_version)=(p_org,a.employer_id,a.staff_id,a.version)
    where a.organization_id=p_org and a.kind='assignment' and a.legacy_staff_id=f.legacy and a.state='approved'
     and a.effective_from<=f.work_day and (a.effective_until is null or f.work_day<a.effective_until)
     and bb.binding_kind='worker' and bb.valid_from<=f.work_day and bb.valid_until>f.work_day
   ) b on true
  loop
   insert into private.attendance_v2_report_impacts(revision_id,organization_id,legacy_staff_id,worker_id,employer_id,
    office_id,work_date,previous,current_assignment)
   values(v.id,p_org,scope.legacy,scope.staff_id,scope.employer_id,scope.office_id,scope.work_day,scope.previously,scope.currently)
   on conflict do nothing returning impact_id into impact;
   if impact is not null and scope.staff_id is not null then
    perform private.attendance_v2_capture_dependency_change('actual','visit-report:'||impact::text,p_org,
      scope.employer_id,scope.office_id,scope.staff_id,scope.work_day,scope.work_day+1,'time');
   end if;
  end loop;
 end loop;
 return seen;
end$$;

create or replace function private.attendance_v2_sync_report_changes(p_org uuid,p_limit int)
returns integer language sql volatile security invoker set search_path='' as $$
 select private.attendance_v2_sync_report_changes(p_org,p_limit,null,null)
$$;
revoke all on function private.attendance_v2_sync_report_changes(uuid,int,date,date),
 private.attendance_v2_sync_report_changes(uuid,int) from public,anon,authenticated,service_role,mcp_import;

-- Pg_cron entry. A protected statement mandate is the scope ceiling.
-- Scan one current period and rotate through the previously launched periods.
-- Process the first requested period before advancing any cursor. Updates
-- to the cursor never grant authority; retry on lease loss and on failures.
create function private.attendance_v2_period_tick(p_limit int default 8)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare item record; cycle date; since_day date; scope private.attendance_v2_contract_periods; stamp timestamptz; today date; work_day date; advance date; r record;
 id uuid; outcome text; errors int; processed int:=0; changed int:=0; failed int:=0; held int:=0;
begin
 if p_limit is null or p_limit not between 1 and 20 or auth.uid() is not null or auth.role() is not null
  or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed'
  or not pg_try_advisory_xact_lock(hashtextextended('attendance-v2-period-worker',455))
 then return null;end if;
 stamp:=clock_timestamp();today:=(stamp at time zone 'Asia/Tokyo')::date;
 for item in
   select t.mandate_id,t.first_period_start,t.organization_id,s.mode_version,
     least(s.effective_until,m.effective_until) as until_day,
     q.next_period,q.failures,q.checked_cycle from private.attendance_v2_statement_terms t
   join private.attendance_v2_payroll_source_offers s on (s.offer_id,s.organization_id)=(t.source_id,t.organization_id)
   join private.attendance_v2_payroll_item_master_offers m on (m.offer_id,m.organization_id)=(t.master_id,t.organization_id)
   join private.attendance_v2_office_controls c on (c.organization_id,c.state_version,c.mode)=(s.organization_id,s.mode_version,'formal')
   left join private.attendance_v2_period_scans q using(mandate_id)
   where t.first_period_start<=today and t.valid_until>stamp and t.recorded_at<=stamp
    and coalesce(q.next_at,stamp)<=stamp
    and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=t.mandate_id)
   order by case when q.checked_cycle is null or q.checked_cycle<((stamp at time zone 'Asia/Tokyo')-interval '3 hours')::date
        then 0 else 1 end,q.checked_at nulls first,t.mandate_id limit p_limit
 loop
   work_day:=coalesce(item.next_period,item.first_period_start);
   advance:=work_day;
   cycle:=item.checked_cycle;
   -- The day rolls at 03:00 JST. An interrupted sweep resumes at the
   -- outstanding window instead of abandoning the tail at midnight.
   since_day:=((stamp at time zone 'Asia/Tokyo')-interval '3 hours')::date;
   begin
     select * into strict r from private.attendance_v2_period_bounds(item.first_period_start,work_day,0,1);
     id:=private.attendance_v2_register_contract_period(item.mandate_id,r.starts);
     if id is not null then
       select * into strict scope from private.attendance_v2_contract_periods where period_id=id;
       perform private.attendance_v2_sync_report_changes(item.organization_id,40,scope.window_start,scope.window_end);
     end if;
     outcome:=case when id is null then 'held' else private.attendance_v2_run_period(id) end;
     if outcome not in ('retry','failed') then
       advance:=case when r.ends<=today and r.ends<item.until_day then r.ends else item.first_period_start end;
       if advance=item.first_period_start then cycle:=since_day;end if;
     end if;
   exception when others then outcome:='failed';end;
   errors:=case when outcome='failed' then least(12,coalesce(item.failures,0)+1) else 0 end;
   insert into private.attendance_v2_period_scans(mandate_id,checked_at,next_at,next_period,checked_cycle,failures,outcome)
    values(item.mandate_id,stamp,stamp+make_interval(mins=>least(60,5*(1<<least(errors,4)))),advance,cycle,errors,outcome)
    on conflict(mandate_id) do update set checked_at=excluded.checked_at,next_at=excluded.next_at,
     next_period=excluded.next_period,checked_cycle=excluded.checked_cycle,failures=excluded.failures,outcome=excluded.outcome;
   processed:=processed+1;
   if outcome='failed' then failed:=failed+1;
   elsif outcome='changed' then changed:=changed+1;
   elsif outcome='held' then held:=held+1;end if;
 end loop;
 return jsonb_build_object('processed',processed,'changed',changed,'failed',failed,'held',held);
end$$;
revoke all on function private.attendance_v2_period_input(private.attendance_v2_contract_periods,boolean),
 private.attendance_v2_run_period(uuid),private.attendance_v2_period_tick(int)
 from public,anon,authenticated,service_role,mcp_import;

-- Never return a worker, a day, a total or a contract outside the exact
-- payroll case. The observation is informational, never an approval proof.
create function public.read_attendance_v2_period_progress(p_org uuid,p_case uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb; r private.attendance_v2_contract_periods; prior private.attendance_v2_period_observations;
 scanner private.attendance_v2_period_scans; state text; sample jsonb; ticket uuid;
begin
 if public.probe_attendance_v2_statement(p_org,p_case) is not true then return null;end if;
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_org,p_case);
 if ctx is null then return null;end if;
 select x.mandate_id into strict ticket from private.attendance_v2_statement_terms x
 join private.attendance_v2_payroll_source_offers s on s.offer_id=x.source_id
 where x.organization_id=p_org and auth.uid()=any(x.actors) and x.valid_until>clock_timestamp()
  and s.binding_version=(ctx->>'bindingVersion')::bigint and s.contract_id=(ctx->>'contractId')::uuid
  and x.first_period_start<=(ctx->>'periodStart')::date
  and not exists(select from private.attendance_v2_statement_terms n where n.supersedes=x.mandate_id);
 select * into scanner from private.attendance_v2_period_scans where mandate_id=ticket;
 select * into r from private.attendance_v2_contract_periods p where p.mandate_id=ticket
   and (p.organization_id,p.worker_id,p.period_start,p.period_end)=(p_org,(ctx->>'staffId')::uuid,
      (ctx->>'periodStart')::date,(ctx->>'periodEndExclusive')::date)
   and p.terms_pin=(private.attendance_v2_period_scope(ticket,p.period_start)).terms_pin;
 select * into prior from private.attendance_v2_period_observations o where o.period_id=r.period_id
   order by revision desc limit 1;
 if prior.period_id is not null then sample:=private.attendance_v2_period_input(r,false);end if;
 state:=case when prior.input_pin is not null and prior.input_pin=sample->>'pin'
              and private.attendance_v2_recalc_step(r.target_id,'inspect')->>'status'='observed'
             then prior.status
             when scanner.outcome in ('failed','retry') then 'retry'
             when scanner.outcome='held' or r.period_id is null and scanner.checked_at is not null then 'incomplete'
             else 'pending' end;
 if public.probe_attendance_v2_statement(p_org,p_case) is not true or clock_timestamp()>=(ctx->>'expiresAt')::timestamptz
   or ctx is distinct from private.attendance_v2_ordinary_payroll_candidate_context(p_org,p_case)
   then return null;end if;
 return jsonb_build_object('status',state,'updatedAt',prior.recorded_at);
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return null;
end$$;
revoke all on function public.read_attendance_v2_period_progress(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_period_progress(uuid,uuid) to authenticated;
