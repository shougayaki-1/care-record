-- #300. The employer assigns a signed assessment separately from the
-- worker's optional target. No health details or names of possible substitutes.
create table private.attendance_v2_limit_rules(
 ticket uuid primary key references private.attendance_v2_limit_periods,
 basis_id uuid not null unique, care_mandate uuid unique, target_mandate uuid unique,
 required_gap integer check(required_gap>=0), observed_gap integer check(observed_gap>=0),
 max_run integer check(max_run>0), work_run integer check(work_run>=0),
 minimum_days_off integer check(minimum_days_off>=0), days_off integer check(days_off>=0),
 history_from date not null, history_until date not null, history_complete boolean not null,
 annual_start date not null check(extract(day from annual_start)=1), annual_cap_seconds bigint check(annual_cap_seconds>0),
 special_clause boolean, special_count integer check(special_count>=0), special_limit integer check(special_limit>=0),
 special_procedure_basis uuid,
 check(isfinite(history_from) and isfinite(history_until) and history_until>history_from and isfinite(annual_start)),
 check(days_off is null or days_off<=history_until-history_from)
);
create table private.attendance_v2_limit_actions(
 version bigint primary key default nextval('private.attendance_v2_gate_version'),
 ticket uuid not null references private.attendance_v2_limit_rules, actor_id uuid not null, request_id uuid not null unique,
 operation text not null check(operation in ('target','contact','follow-up','reviewed')),
 seconds integer, threshold integer, recorded_at timestamptz not null default clock_timestamp(),
 check(case when operation='target' then seconds is not null and seconds between 1 and 2678400 and
   threshold is not null and threshold between 1 and 100 else seconds is null and threshold is null end)
);
create unique index one_limit_followup on private.attendance_v2_limit_actions(ticket,operation) where operation<>'target';
create index limit_action_latest on private.attendance_v2_limit_actions(ticket,version desc);
create table private.attendance_v2_shift_controls(
 version bigint primary key default nextval('private.attendance_v2_gate_version'),
 ticket uuid not null references private.attendance_v2_limit_rules, work_date date not null check(isfinite(work_date)),
 proposal_id uuid not null unique references private.attendance_v2_schedule_proposals,
 origin uuid not null unique, mode text not null check(mode in ('notify','hold-over-target')),
 expires_at timestamptz not null check(isfinite(expires_at))
);
create table private.attendance_v2_shift_alternatives(
 ticket uuid not null references private.attendance_v2_limit_rules, idx integer not null check(idx>0),
 qualification_basis uuid not null, client_assignment_basis uuid not null, availability_basis uuid not null,
 qualification_needed uuid[] not null, qualification_held uuid[] not null,
 required_coverage uuid[] not null, confirmed_coverage uuid[] not null,
 availability int8multirange not null, required_period int8multirange not null,
 within_limits boolean not null, expires_at timestamptz not null check(isfinite(expires_at)),
 primary key(ticket,idx),
 check(cardinality(required_coverage)>0 and cardinality(qualification_needed)>0 and not isempty(required_period)),
 check(array_position(required_coverage,null) is null and array_position(qualification_needed,null) is null)
);
do $$declare t text;begin
 foreach t in array array['attendance_v2_limit_rules','attendance_v2_limit_actions','attendance_v2_shift_controls','attendance_v2_shift_alternatives'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('alter table private.%I force row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute format('create trigger immutable_work_limit before update or delete or truncate on private.%I for each statement
    execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end$$;

create function private.attendance_v2_limit_forecast(
 c private.attendance_v2_workflow_cases,p_candidate int8multirange
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare s private.attendance_v2_work_limit_sources%rowtype; threshold_now int; target bigint;
 worked bigint; remaining bigint; version_now bigint;
begin
 if c.purpose is distinct from 'work_limit' or p_candidate is null or c.expires_at<=clock_timestamp()
   or exists(select 1 from private.attendance_v2_reassessment where ticket=c.ticket)
   or exists(select 1 from private.attendance_v2_workflow_revocations where ticket=c.ticket)
   or exists(select 1 from private.attendance_v2_comparison_cancellations where source_version=c.source_version)
   or not exists(select from private.attendance_v2_workflow_applied where ticket=c.ticket) then return null;end if;
 select * into s from private.attendance_v2_work_limit_sources where source_version=c.source_version;
 if not found or not exists(select from private.attendance_v2_limit_periods m where m.ticket=c.ticket and m.target_revision=s.target_revision
   and m.valid_from<=c.effective_day and m.valid_until>c.effective_day) then return null;end if;
 select seconds,threshold,version into target,threshold_now,version_now
  from private.attendance_v2_limit_actions where ticket=c.ticket and operation='target' order by version desc limit 1;
 target:=coalesce(target,s.target_seconds);
 threshold_now:=coalesce(threshold_now,s.threshold);
 select coalesce(sum(upper(i)-lower(i)),0) into worked from unnest(s.actual) i;
 select coalesce(sum(upper(i)-lower(i)),0) into remaining from unnest((s.planned+p_candidate)-s.actual) i;
 return jsonb_build_object('worked',worked,'remaining',remaining,'seconds',target,'threshold',threshold_now,
  'warn',(worked+remaining)*100>=target*threshold_now,'over',worked+remaining>target,'targetVersion',version_now);
end $$;

-- A shift confirmation can be held only for explicitly covered workers.
-- Once enabled a new proposal needs corresponding current clearance. No
-- change to V1 shifts, visit saves or the acceptance of actual time.
create function private.attendance_v2_enforce_shift_forecast()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_schedule_proposals%rowtype; c private.attendance_v2_workflow_cases%rowtype;
 ctl private.attendance_v2_shift_controls%rowtype; projected jsonb; extra int8multirange; base bigint;
begin
 select * into strict p from private.attendance_v2_schedule_proposals where proposal_id=new.proposal_id;
 select sc.* into ctl from private.attendance_v2_shift_controls sc join private.attendance_v2_workflow_cases w on w.ticket=sc.ticket
 where (w.organization_id,w.employer_id,w.worker_id,w.mode_version,sc.work_date)
   =(p.organization_id,p.employer_id,p.worker_id,p.mode_version,p.work_date)
 order by sc.version desc limit 1;
 if not found then return new;end if;
 select * into strict c from private.attendance_v2_workflow_cases where ticket=ctl.ticket for update;
 if ctl.proposal_id<>p.proposal_id or ctl.expires_at<=clock_timestamp()
  or date_trunc('month',c.effective_day::timestamp)<>date_trunc('month',p.work_date::timestamp)
  or not exists(select from private.attendance_v2_privilege_bindings b where b.version=p.binding_version and b.assignment_version=c.assignment_version)
  or not exists(select from private.attendance_v2_work_limit_sources s where s.source_version=c.source_version and s.schedule_revision=p.proposal_id)
  then raise check_violation;end if;
 base:=(p.work_date-date_trunc('month',p.work_date::timestamp)::date)::bigint*86400;
 select coalesce(range_agg(int8range((v->>'startSecond')::bigint+base,(v->>'endSecond')::bigint+base,'[)')),'{}'::int8multirange)
  into extra from jsonb_array_elements(private.attendance_v2_schedule_projection(p.source_snapshot)->'intervals') v;
 if not (extra <@ int8multirange(int8range(0,extract(day from (date_trunc('month',p.work_date::timestamp)+interval '1 month - 1 day'))::bigint*86400,'[)')))
   then raise check_violation;end if;
 projected:=private.attendance_v2_limit_forecast(c,extra);
 if projected is null or (ctl.mode='hold-over-target' and (projected->>'over')::boolean) then raise check_violation;end if;
 return new;
end $$;
create trigger enforce_shift_forecast before insert on private.attendance_v2_schedule_versions
 for each row execute function private.attendance_v2_enforce_shift_forecast();

create function public.manage_attendance_v2_work_limit(p_org uuid,p_ticket uuid,p_action text,p_input jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare r private.attendance_v2_limit_rules%rowtype; c private.attendance_v2_workflow_cases%rowtype;
 phase jsonb; fc jsonb; hist jsonb; total bigint; last_v bigint; x bigint; own boolean; next_step text; rid uuid;
 year_through date; t date; annual_months int; result jsonb;
begin
 if p_action is null or p_action not in ('read','target','contact','follow-up','reviewed') then return null;end if;
 phase:=public.attendance_v2_workflow(p_org,p_ticket,'read');
 if phase->>'phase' is distinct from 'approve' or phase->>'purpose' is distinct from 'work_limit' then return null;end if;
 select * into strict c from private.attendance_v2_workflow_cases where ticket=p_ticket;
 select * into r from private.attendance_v2_limit_rules where ticket=p_ticket;
 if not found then return null;end if;
 own:=c.actor_id=auth.uid();
 if not own and (r.care_mandate is null or c.reviewer is distinct from auth.uid()) then return null;end if;
 fc:=private.attendance_v2_limit_forecast(c,'{}'::int8multirange);
 if fc is null then return null;end if;
 select max(version) into last_v from private.attendance_v2_limit_actions where ticket=p_ticket
  and (operation='target')=own;
 if not own then
  select coalesce(jsonb_agg(jsonb_build_object('operation',operation,'at',recorded_at) order by version),'[]'::jsonb)
   into hist from private.attendance_v2_limit_actions where ticket=p_ticket and operation<>'target';
  next_step:=(array['contact','follow-up','reviewed'])[jsonb_array_length(hist)+1];
 end if;
 if p_action<>'read' then
  rid:=(p_input->>'request')::uuid;
  if rid is null or last_v is distinct from (p_input->>'version')::bigint then return null;end if;
  if p_action='target' then
   if not own or r.target_mandate is null or (p_input->>'seconds') !~ '^[1-9][0-9]{0,6}$'
      or (p_input->>'threshold') !~ '^[1-9][0-9]{0,2}$'
      or (fc->>'seconds',fc->>'threshold') is not distinct from (p_input->>'seconds',p_input->>'threshold') then return null;end if;
  elsif own or p_action is distinct from next_step then return null;end if;
  insert into private.attendance_v2_limit_actions(ticket,actor_id,operation,request_id,seconds,threshold)
    values(p_ticket,auth.uid(),p_action,rid,case when own then (p_input->>'seconds')::int end,
      case when own then (p_input->>'threshold')::int end) returning version into x;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_org,auth.uid(),'attendance_v2.limit.'||case when own then 'target' else 'care' end,
     'attendance_v2_limit_rule',p_ticket::text,auth.jwt()->>'session_id',rid::text,'success',jsonb_build_object('version',x));
  result:='{"status":"saved"}'::jsonb;
 else
  t:=date_trunc('month',c.effective_day::timestamp)::date;
  year_through:=(r.annual_start+interval '1 year')::date;
  -- Annual overtime and rolling averages are separate indicators. Do not
  -- carry a missing month or infer special-clause clearance.
  select count(*),sum(overtime) into annual_months,total from private.attendance_v2_limit_months
    where ticket=c.ticket and month_start>=r.annual_start and month_start<year_through;
  result:=(fc-'targetVersion')||jsonb_build_object('version',last_v,'canEdit',own and r.target_mandate is not null,
   'history',hist,'next',next_step,
   'shortGap',case when r.history_complete then r.observed_gap<r.required_gap end,
   'longRun',case when r.history_complete then r.work_run>r.max_run end,
   'shortRest',case when r.history_complete then r.days_off<r.minimum_days_off end,
   'annualExceeded',case when annual_months=12 and r.annual_start<=t and t<year_through then total>r.annual_cap_seconds end,
   'specialExceeded',case when r.special_clause and r.special_procedure_basis is not null then r.special_count>r.special_limit end);
 end if;
 if private.attendance_v2_workflow_current(c) is not true then raise check_violation;end if;
 return result;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected or no_data_found then return null;
end $$;
revoke all on function private.attendance_v2_limit_forecast(private.attendance_v2_workflow_cases,int8multirange),
 private.attendance_v2_enforce_shift_forecast(),public.manage_attendance_v2_work_limit(uuid,uuid,text,jsonb)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.manage_attendance_v2_work_limit(uuid,uuid,text,jsonb) to authenticated;

-- #300 Only the authorized #286 connector path may read the separately released personal plan.
create function private.attendance_v2_connector_alternative(
 p_org uuid,p_actor uuid,p_resource uuid,p_mode bigint,p_grant bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_published_comparisons%rowtype; staff uuid; person record; c private.attendance_v2_workflow_cases%rowtype; result jsonb;
begin
 if auth.role() is distinct from 'mcp_import' or p_actor is distinct from auth.uid()
   or private.is_mcp_oauth_active() is not true or current_setting('transaction_isolation')<>'read committed'
   then return null;end if;
 select * into r from private.attendance_v2_published_comparisons
 where (decision_id,organization_id,actor_id,mode_version,grant_version,purpose)=
  (p_resource,p_org,p_actor,p_mode,p_grant,'work_limit')
  and cardinality(measures)=5 and recorded_at<=clock_timestamp() and expires_at>clock_timestamp() for share;
 if not found or exists(select from private.attendance_v2_comparison_withdrawals where decision_id=r.decision_id)
  then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=r.employer_id for share;
 if not found then return null;end if;
 select g.staff_id into staff from private.attendance_v2_self_read_grants g
 join private.attendance_v2_office_controls office on office.organization_id=g.organization_id
 join public.organization_members m on (m.id,m.organization_id,m.user_id)=(g.membership_id,g.organization_id,g.actor_id)
 join public.staffs s on (s.id,s.organization_id,s.user_id)=(g.staff_id,g.organization_id,g.actor_id)
 where (g.organization_id,g.actor_id,g.grant_version,office.state_version)=(p_org,p_actor,p_grant,p_mode)
   and g.revoked_at is null and office.mode='formal' and s.deleted_at is null and s.archived_at is null
 for share of g,office,m,s;
 if not found then return null;end if;
 select * into strict person from private.attendance_v2_actual_source_person_day(p_org,staff,p_actor,r.effective_day,clock_timestamp());
 if (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint)
  is distinct from (r.employer_id,r.worker_id,r.assignment_version) or r.expires_at<=clock_timestamp()
  then return null;end if;
 select * into c from private.attendance_v2_workflow_cases where ticket=p_resource
   and (organization_id,actor_id,employer_id,worker_id,grant_version,mode_version,purpose,assignment_version,source_version)
   =(p_org,p_actor,r.employer_id,r.worker_id,p_grant,p_mode,r.purpose,r.assignment_version,r.source_version)
   and expires_at>clock_timestamp();
 if not found or exists(select 1 from private.attendance_v2_workflow_revocations where ticket=c.ticket)
    or not private.attendance_v2_ordinary_active_member(p_org,p_actor,clock_timestamp())
    or private.resolve_attendance_v2_identity_person_at(c.employer_id,c.worker_id,p_actor,clock_timestamp()) is distinct from c.actor_proof
   then return null;end if;
 if private.attendance_v2_limit_forecast(c,'{}'::int8multirange) is null then return null;end if;
 select jsonb_build_object('candidateIndex',a.idx,'proposalOnly',true) into result
  from private.attendance_v2_shift_alternatives a
  where a.ticket=c.ticket and a.expires_at>clock_timestamp() and a.within_limits
   and a.qualification_needed<@a.qualification_held and a.required_coverage<@a.confirmed_coverage
   and a.required_period<@a.availability
 order by a.idx limit 1;
 return result;
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_connector_alternative(uuid,uuid,uuid,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;
