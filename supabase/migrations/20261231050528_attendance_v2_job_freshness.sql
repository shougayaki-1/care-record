-- #455. Scoped unattended schedule reads and exact close/statement comparison.
create or replace function private.attendance_v2_period_input(r private.attendance_v2_contract_periods,p_refresh boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 day_key date; observed jsonb; absence jsonb; internal jsonb; native jsonb; legacy uuid; person uuid; actual jsonb;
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
 -- The browser reader deliberately requires an interactive session. Use
 -- the same approved source underneath, scoped to the resolved mandate.
 select w.person_id into strict person from private.attendance_v2_identity_staff w
   where (w.employer_id,w.staff_id)=(r.employer_id,r.worker_id);
 schedule:=private.attendance_v2_complete_schedule_snapshot(r.organization_id,r.employer_id,r.office_id,r.worker_id,
   person,r.assignment_version,r.employment_version,legacy,r.window_start,r.window_end,r.mode_version);
 gap:=rules->>'status' is distinct from 'resolved' or cal->>'status' is distinct from 'approved'
   or schedule->'versionPins' is null or cal->'ruleVersion' is distinct from rules->'ruleVersion';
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
       if actual is not null then
         if actual->>'workedSeconds' is distinct from '0' or actual->>'multiple' is distinct from 'false'
            or internal<>'{}' or native->'refs'<>'[]' then actual:=null;end if;
       elsif internal='{}' and native->'refs'='[]' and private.attendance_v2_approved_actual_day_scope(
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
   schedule->'versionPins',seals,deps->'pin',payable->'pin'));
 observed:=jsonb_build_object('pin',pin,'actualPin',private.attendance_v2_month_close_hash(core_days),'missing',missing,'seconds',case when missing=0 then total end,
   'status',case when gap then 'incomplete' when allocation then 'allocation'
     when closed<>(case when date_trunc('month',r.period_start::timestamp)=date_trunc('month',(r.period_end-1)::timestamp)
       then 1 else 2 end) or exists(select from jsonb_array_elements(seals) h where h->>3<>'finalized')
     then 'check-close' else 'current' end);
 return observed;
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;

create or replace function private.attendance_v2_run_period(p_id uuid)
returns text language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_contract_periods%rowtype; prior private.attendance_v2_period_observations%rowtype;
 doc private.attendance_v2_statements; origin private.attendance_v2_payroll_source_offers;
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
   if prior.actual_pin is not null and prior.actual_pin<>sample->>'actualPin' then
     perform private.attendance_v2_capture_dependency_change('actual','period:'||p_id||':'||n,
       r.organization_id,r.employer_id,r.office_id,r.worker_id,r.period_start,r.period_end,'time');
     sample:=private.attendance_v2_period_input(r,false);
     if sample is null then return 'held';end if;
   else
     -- A seal or an additional observation of the same inputs must never
     -- create a fictitious work revision. Inspect holds the target lock.
     insert into private.attendance_v2_recalc_events(target_id,revision,basis,status,attempt,recorded_at,pending_since)
       select e.target_id,e.revision+1,e.basis,'queued',0,clock_timestamp(),clock_timestamp()
       from private.attendance_v2_recalc_events e where e.target_id=r.target_id
       order by e.revision desc limit 1;
   end if;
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
   select d.* into doc from private.attendance_v2_statements d join private.attendance_v2_statement_events e using(statement_id)
     where (d.organization_id,d.employer_id,d.contract_id,d.period_start,d.period_end)=
       (r.organization_id,r.employer_id,r.contract_id,r.period_start,r.period_end) and e.stage='finalize'
     order by d.created_at desc limit 1;
   if found then
     select o.* into strict origin from private.attendance_v2_payroll_source_offers o
       join private.attendance_v2_statement_terms t on o.offer_id=t.source_id where t.mandate_id=r.mandate_id;
     -- Compare with what was actually approved. A scan taken before the
     -- closing or pricing decision is not a reference for its difference.
     if doc.mandate_id<>r.mandate_id or
       private.attendance_v2_statement_dependencies(origin,doc.snapshot->'frame') is distinct from doc.snapshot->'dependencies'
       or exists(select from jsonb_array_elements(coalesce(doc.snapshot#>'{frame,months}',
         jsonb_build_array(doc.snapshot->'frame'))) f where not exists(
          select from private.attendance_v2_close_heads h where
           (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.state)=
           (r.organization_id,r.worker_id,'attendance',(f->>'periodStart')::date,(f->>'periodEndExclusive')::date,
            (f->>'sealVersion')::bigint,'finalized'))) then state:='difference';end if;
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

create or replace function public.read_attendance_v2_period_progress(p_org uuid,p_case uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb; r private.attendance_v2_contract_periods; scope private.attendance_v2_contract_periods; prior private.attendance_v2_period_observations;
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
 scope:=private.attendance_v2_period_scope(ticket,(ctx->>'periodStart')::date);
 select * into r from private.attendance_v2_contract_periods p where p.mandate_id=ticket
   and (p.organization_id,p.worker_id,p.period_start,p.period_end)=(p_org,(ctx->>'staffId')::uuid,
      scope.period_start,scope.period_end)
   and p.terms_pin=scope.terms_pin;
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
revoke all on function private.attendance_v2_period_input(private.attendance_v2_contract_periods,boolean),
 private.attendance_v2_run_period(uuid),public.read_attendance_v2_period_progress(uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_period_progress(uuid,uuid) to authenticated;
