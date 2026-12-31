-- #281 §13. Never initialize a completed period before operational start.
-- The period containing that day remains whole, including boundary weeks.
-- A later mandate (new hire, new contract) may start after the first period.
create function private.attendance_v2_period_admissible(p_org uuid,p_mode bigint,p_end date)
returns boolean language sql stable strict security invoker set search_path='' as $$
 select exists(select from private.attendance_v2_office_controls c
   where (c.organization_id,c.mode,c.state_version)=(p_org,'formal',p_mode)
    and isfinite(p_end) and p_end>coalesce(private.attendance_v2_formal_start(p_org,p_mode),'-infinity'::date))
$$;

create function private.attendance_v2_check_first_period()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select from private.attendance_v2_payroll_source_offers o
    where (o.offer_id,o.organization_id)=(new.source_id,new.organization_id)
      and private.attendance_v2_period_admissible(o.organization_id,o.mode_version,new.first_period_end))
 then raise check_violation;end if;
 return new;
end$$;
revoke all on function private.attendance_v2_period_admissible(uuid,bigint,date),
 private.attendance_v2_check_first_period() from public,anon,authenticated,service_role,mcp_import;
create trigger check_first_period before insert on private.attendance_v2_statement_offers
 for each row execute function private.attendance_v2_check_first_period();
create trigger check_first_period before insert on private.attendance_v2_statement_terms
 for each row execute function private.attendance_v2_check_first_period();

-- A newly finalized correction must invalidate a prior difference even
-- if the observed daily inputs did not change again.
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
   schedule->'versionPins',seals,deps->'pin',payable->'pin',
   (select e.event_id from private.attendance_v2_statements d join private.attendance_v2_statement_events e using(statement_id)
      where (d.organization_id,d.employer_id,d.contract_id,d.period_start,d.period_end)=
       (r.organization_id,r.employer_id,r.contract_id,r.period_start,r.period_end) and e.stage='finalize'
      order by d.created_at desc limit 1)));
 observed:=jsonb_build_object('pin',pin,'actualPin',private.attendance_v2_month_close_hash(core_days),'missing',missing,'seconds',case when missing=0 then total end,
   'status',case when gap then 'incomplete' when allocation then 'allocation'
     when closed<>(case when date_trunc('month',r.period_start::timestamp)=date_trunc('month',(r.period_end-1)::timestamp)
       then 1 else 2 end) or exists(select from jsonb_array_elements(seals) h where h->>3<>'finalized')
     then 'check-close' else 'current' end);
 return observed;
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;
