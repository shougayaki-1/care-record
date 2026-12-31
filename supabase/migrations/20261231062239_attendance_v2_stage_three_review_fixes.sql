-- Compare quantities at the native internal work_hours precision (0.01 hours).
-- Actual elapsed work stays in integer seconds. No source record is rewritten.
create or replace function private.attendance_v2_visit_duty_eligible(p_payload jsonb,p_source jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare work int4multirange; span int4range; x jsonb;
begin
 if private.attendance_v2_service_eligible(p_payload,p_source) is not true then return false;end if;
 if not (p_source ? 'internal') then return true;end if;
 if p_payload->>'kind'<>'work' or jsonb_typeof(p_source->'internal')<>'array'
    or jsonb_array_length(p_source->'internal') not between 1 and 64 then return false;end if;
 select range_agg(int4range((v->>'startSecond')::int,(v->>'endSecond')::int,'[)')) into work
 from jsonb_array_elements(p_payload->'intervals') v where v->>'kind'='work';
 for x in select value from jsonb_array_elements(p_source->'internal') loop
   span:=int4range((x->>'startSecond')::int,(x->>'endSecond')::int,'[)');
   -- For a quantity discrepancy only an explicit breakdown of actual
   -- work and breaks matching the reported amount can clear the hold.
   if (select round(coalesce(sum(upper(r)-lower(r)),0)::numeric / 36)*36 from unnest(work * int4multirange(span)) r)
      is distinct from (x->>'declaredSeconds')::numeric then return false;end if;
 end loop;
 return true;
exception when data_exception then return false;
end$$;

-- Exact selection only for a stored statement. Current calculation continues to require the active selection.
create function private.attendance_v2_statement_rate_receipt(
 t private.attendance_v2_statement_terms,s private.attendance_v2_payroll_source_offers,env jsonb,p_version uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 o private.attendance_v2_multirate_offers; receipt jsonb; at_time timestamptz;
 g private.attendance_v2_privilege_events; h private.attendance_v2_privilege_events;
begin
 select x.* into strict o from private.attendance_v2_multirate_offers x
 join private.attendance_v2_multirate_confirmations c using(offer_id)
 join private.attendance_v2_multirate_proposals p using(offer_id)
 where (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_version,x.payroll_version,x.contract_id,
        x.mode_version,x.source_selection_id,x.master_selection_id,x.period_from,x.period_until,x.close_case_id,x.close_version)=
       (s.organization_id,s.employer_id,s.office_id,s.staff_id,s.binding_version,s.payroll_version,s.contract_id,
        s.mode_version,t.source_id,t.master_id,(env->>'periodStart')::date,(env->>'periodEndExclusive')::date,
        (env->>'caseId')::uuid,(env->>'sealVersion')::bigint)
 and (case when p_version is not null then x.offer_id=p_version else
   not exists(select from private.attendance_v2_multirate_offers n join private.attendance_v2_multirate_confirmations q using(offer_id)
   where n.previous_id=x.offer_id) end)
 and not exists(select from private.attendance_v2_multirate_withdrawals w where w.offer_id=x.offer_id)
 and (p.actor_id,p.person_id,p.grant_version)=(x.proposer_actor,x.proposer_person,x.proposer_grant)
 and (c.actor_id,c.person_id,c.grant_version)=(x.confirmer_actor,x.confirmer_person,x.confirmer_grant)
 and p.recorded_at<=c.recorded_at and c.recorded_at<x.expires_at;
 receipt:=private.attendance_v2_multirate_basis(o,clock_timestamp());
 if receipt is null or private.attendance_v2_month_close_hash(receipt) is distinct from o.basis_pin
   or (select count(*) from private.attendance_v2_multirate_materials m
     where m.offer_id=o.offer_id and m.purpose in ('source','independent','policy'))<>3 then return null;end if;
 at_time:=clock_timestamp();
 g:=private.attendance_v2_multirate_grant(o,o.proposer_grant,'payroll-ordinary-value-propose',at_time);
 h:=private.attendance_v2_multirate_grant(o,o.confirmer_grant,'payroll-ordinary-value-confirm',at_time);
 if (g.holder_actor_id,g.holder_person_id,h.holder_actor_id,h.holder_person_id)
   is distinct from (o.proposer_actor,o.proposer_person,o.confirmer_actor,o.confirmer_person) then return null;end if;
 return jsonb_build_object('basis',receipt,'version',o.offer_id);
exception when no_data_found or too_many_rows or data_exception then return null;
end $$;

revoke all on function private.attendance_v2_statement_rate_receipt(private.attendance_v2_statement_terms,
 private.attendance_v2_payroll_source_offers,jsonb,uuid) from public,anon,authenticated,service_role,mcp_import;

-- A successor confirmation alone does not invalidate an already released statement.
-- Reconstruct only the original payroll receipt set, omitting independently confirmed
-- successors of the exact pinned rates. Any other dependency change still fails closed.
create function private.attendance_v2_statement_self_dependencies(
 s private.attendance_v2_payroll_source_offers,doc private.attendance_v2_statements)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 deps jsonb; expected jsonb:=doc.snapshot->'dependencies'; frame jsonb:=doc.snapshot->'frame';
 d1 date:=(frame->>'periodStart')::date; d2 date:=(frame->>'periodEndExclusive')::date;
 m record; keys jsonb; n bigint;
begin
 deps:=private.attendance_v2_statement_dependencies(s,frame);
 if deps is null or deps is distinct from expected and deps-'payroll' is distinct from expected-'payroll' then return null;end if;
 if deps=expected then return deps;end if;
 select mode,state_version into strict m from private.attendance_v2_office_controls
   where organization_id=s.organization_id and state_version=s.mode_version and mode='formal';
 with recursive successors as (
   select x.*,0 as depth from private.attendance_v2_multirate_offers x
   where x.offer_id in ((doc.snapshot#>>'{value,version}')::uuid,(doc.snapshot#>>'{value,firstVersion}')::uuid)
     and (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_version,x.payroll_version,x.contract_id,x.mode_version)
       =(s.organization_id,s.employer_id,s.office_id,s.staff_id,s.binding_version,s.payroll_version,s.contract_id,s.mode_version)
   union all
   select x.*,p.depth+1 from successors p join private.attendance_v2_multirate_offers x on x.previous_id=p.offer_id
   join private.attendance_v2_multirate_confirmations c on c.offer_id=x.offer_id
   join private.attendance_v2_multirate_proposals q on q.offer_id=x.offer_id
   where p.depth<64 and c.recorded_at>=doc.created_at and
     (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_version,x.payroll_version,x.contract_id,x.mode_version,
      x.source_selection_id,x.master_selection_id,x.period_from,x.period_until,x.close_case_id,x.close_version)
       =(p.organization_id,p.employer_id,p.office_id,p.staff_id,p.binding_version,p.payroll_version,p.contract_id,p.mode_version,
      p.source_selection_id,p.master_selection_id,p.period_from,p.period_until,p.close_case_id,p.close_version)
     and (q.actor_id,q.person_id,q.grant_version)=(x.proposer_actor,x.proposer_person,x.proposer_grant)
     and (c.actor_id,c.person_id,c.grant_version)=(x.confirmer_actor,x.confirmer_person,x.confirmer_grant)
     and q.recorded_at<=c.recorded_at and c.recorded_at<x.expires_at
     and not exists(select from private.attendance_v2_multirate_withdrawals w where w.offer_id=x.offer_id)
 ), observed as (
   select r.source_kind,r.source_key from private.attendance_v2_dependency_receipts r
   where r.organization_id=s.organization_id and r.effective_from<d2 and d1<r.effective_until
     and (r.effect='mode' or (r.employer_id=s.employer_id and (r.worker_id is null or r.worker_id=s.staff_id)
       and (r.office_id is null or r.office_id=s.office_id)))
     and not (r.source_kind='payroll-rate' and exists(select from successors x
       where x.depth>0 and r.source_key='multirate-confirm:'||x.offer_id::text))
   order by r.source_kind,r.source_key limit 10001
 )
 select count(*),coalesce(jsonb_agg(jsonb_build_array(source_kind,source_key) order by source_kind,source_key),'[]'::jsonb)
 into n,keys from observed;
 if n>10000 or d2-d1 not between 1 and 366 then return null;end if;
 return jsonb_set(deps,'{payroll}',to_jsonb(private.attendance_v2_month_close_hash(jsonb_build_array(
   'dependency-v1',s.organization_id,s.employer_id,s.office_id,s.staff_id,d1,d2,'payroll',m.mode,m.state_version,keys))));
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;
revoke all on function private.attendance_v2_statement_self_dependencies(private.attendance_v2_payroll_source_offers,
 private.attendance_v2_statements) from public,anon,authenticated,service_role,mcp_import;

create or replace function public.read_attendance_v2_own_statement(
 p_org uuid,p_mode bigint,p_grant bigint,p_month date default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 emp uuid;person record;doc private.attendance_v2_statements;released private.attendance_v2_statements;t private.attendance_v2_statement_terms;
 s private.attendance_v2_payroll_source_offers;published uuid;signed jsonb;months jsonb;
 approved jsonb;v uuid;parties jsonb;ts timestamptz:=clock_timestamp();entry boolean:=p_month is null;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or current_setting('transaction_isolation')<>'read committed' or isfinite(p_month) is false
  or private.attendance_v2_privilege_session_at(ts) is not true then return null;end if;
 emp:=private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,ts);
 if emp is null then return null;end if;
 if p_month is not null and extract(day from p_month)=1 then
   -- The month picker identifies the month in which a period begins.
   -- Resolve the employee's one published start, including mid-month starts.
   select distinct d.period_start into strict p_month
    from private.attendance_v2_statements d join private.attendance_v2_statement_terms x using(mandate_id)
    join private.attendance_v2_statement_events e using(statement_id)
    where (d.organization_id,x.disclosure_actor,x.disclosure_grant,e.stage)=(p_org,auth.uid(),p_grant,'release')
      and e.publication is not null and d.period_start>=p_month and d.period_start<(p_month+interval '1 month')::date;
 end if;
 if p_month is null then
   select max(x.period_start) into p_month
   from private.attendance_v2_statements x
   join private.attendance_v2_statement_terms y using(mandate_id)
   join private.attendance_v2_statement_events e using(statement_id)
   where (x.organization_id,y.disclosure_actor,y.disclosure_grant,e.stage)=(p_org,auth.uid(),p_grant,'release')
     and e.publication is not null;
   if p_month is null then return null;end if;
 end if;
 select * into strict person from private.attendance_v2_actual_source_person_day(p_org,emp,auth.uid(),p_month,ts);
 perform 1 from private.attendance_v2_identity_employers where employer_id=person.employer_id for share;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles p join private.attendance_v2_office_controls x on x.organization_id=p.last_organization_id
  where p.id=auth.uid() and p.deleted_at is null and p.last_organization_id=p_org
   and x.state_version=p_mode and x.mode='formal' for share of p,x;
 if not found then return null;end if;
 select d.* into strict doc from private.attendance_v2_statements d
  where (d.organization_id,d.employer_id,d.worker_id,d.period_start)=(p_org,person.employer_id,person.worker_id,p_month)
   and not exists(select 1 from private.attendance_v2_statements n where n.prior_id=d.statement_id);
 select * into strict t from private.attendance_v2_statement_terms where mandate_id=doc.mandate_id
  and (organization_id,disclosure_actor,disclosure_grant)=(p_org,auth.uid(),p_grant) and valid_until>clock_timestamp();
 select * into strict s from private.attendance_v2_payroll_source_offers where offer_id=t.source_id
  and (organization_id,employer_id,staff_id,contract_id,mode_version)=(p_org,doc.employer_id,doc.worker_id,doc.contract_id,p_mode);
 -- Find the most recent release along the unique chain. Never fall
 -- through a release that omitted employee publication or was stopped.
 with recursive chain as (
   select doc.statement_id as id,doc.prior_id as parent,0 as depth
   union all
   select d.statement_id,d.prior_id,c.depth+1 from chain c
     join private.attendance_v2_statements d on d.statement_id=c.parent
 )
 select d.* into strict released from chain c join private.attendance_v2_statements d on d.statement_id=c.id
   join private.attendance_v2_statement_events e on e.statement_id=c.id and e.stage='release'
   order by c.depth limit 1;
 if (released.organization_id,released.employer_id,released.worker_id,released.contract_id,released.mandate_id,
      released.period_start,released.period_end,released.snapshot->'participants')
    is distinct from (doc.organization_id,doc.employer_id,doc.worker_id,doc.contract_id,doc.mandate_id,
      doc.period_start,doc.period_end,doc.snapshot->'participants')
    or private.attendance_v2_month_close_hash(released.snapshot) is distinct from released.evidence_pin
    or not exists(select from private.attendance_v2_statement_events e where e.statement_id=released.statement_id and e.stage='finalize')
    or private.attendance_v2_statement_lineage(t,s,doc,doc.snapshot) is distinct from doc.snapshot->'lineage'
 then return null;end if;
 select e.publication into strict published from private.attendance_v2_statement_events e
  where e.statement_id=released.statement_id and e.stage='release' and e.actor_id=t.actors[3] and e.publication is not null;
 if published is distinct from private.attendance_v2_statement_visibility(t,s,p_month)
   or private.attendance_v2_month_close_hash(doc.snapshot) is distinct from doc.evidence_pin
   or (case when doc.snapshot#>'{frame,months}' is not null then
    jsonb_array_length(doc.snapshot#>'{frame,months}')<>2 or exists(
      select from jsonb_array_elements(doc.snapshot#>'{frame,months}') m where not exists(
       select from private.attendance_v2_close_heads h where
       (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.state)
       =(p_org,doc.worker_id,'attendance',(m->>'periodStart')::date,(m->>'periodEndExclusive')::date,(m->>'sealVersion')::bigint,'finalized')))
   else not exists(select from private.attendance_v2_close_heads h where
     (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.state)
       =(p_org,doc.worker_id,'attendance',doc.period_start,doc.period_end,(doc.snapshot#>>'{frame,sealVersion}')::bigint,'finalized')) end)
 then return null;end if;
 v:=(doc.snapshot#>>'{value,version}')::uuid;
 if t.calculation='ordinary' and doc.snapshot#>'{frame,months}' is not null then
   approved:=jsonb_build_array(
    private.resolve_attendance_v2_payroll_ordinary_value(p_org,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,(doc.snapshot#>>'{frame,months,0,periodStart}')::date,
     (doc.snapshot#>>'{frame,months,0,periodEndExclusive}')::date,(doc.snapshot#>>'{value,firstVersion}')::uuid),
    private.resolve_attendance_v2_payroll_ordinary_value(p_org,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,(doc.snapshot#>>'{frame,months,1,periodStart}')::date,
     (doc.snapshot#>>'{frame,months,1,periodEndExclusive}')::date,v));
 elsif t.calculation='ordinary' then
   approved:=private.resolve_attendance_v2_payroll_ordinary_value(p_org,s.employer_id,s.office_id,s.staff_id,
     s.binding_version,s.payroll_version,s.contract_id,doc.period_start,doc.period_end,v);
 else
   months:=doc.snapshot#>'{frame,months}';
   signed:=private.attendance_v2_statement_rate_receipt(t,s,coalesce(months->1,doc.snapshot->'frame'),v);
   if signed is null or signed->>'version' is distinct from v::text then return null;end if;
   approved:=signed->'basis';
   if months is not null then
     signed:=private.attendance_v2_statement_rate_receipt(t,s,months->0,(doc.snapshot#>>'{value,firstVersion}')::uuid);
     if signed is null or signed->'version' is distinct from doc.snapshot#>'{value,firstVersion}' then return null;end if;
     approved:=jsonb_build_array(signed->'basis',approved);
   end if;
 end if;
 if approved is null or private.attendance_v2_month_close_hash(approved) is distinct from doc.snapshot#>>'{value,basis}'
 then return null;end if;
 if not entry then
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
   values(p_org,auth.uid(),'attendance_v2.statement.self','attendance_v2_statement',released.statement_id::text,auth.jwt()->>'session_id','success');
 end if;
 parties:=private.attendance_v2_verification_parties(private.attendance_v2_statement_scope(t),t.actors,clock_timestamp());
 if parties is null or parties is distinct from doc.snapshot->'participants'
   or (case when t.calculation='ordinary' then private.attendance_v2_statement_dependencies(s,doc.snapshot->'frame')
     else private.attendance_v2_statement_self_dependencies(s,doc) end) is distinct from doc.snapshot->'dependencies'
   or private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,clock_timestamp()) is distinct from emp
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true or clock_timestamp()>=t.valid_until
 then raise check_violation;end if;
 if entry then return jsonb_build_object('start',released.period_start,'calculation',t.calculation);end if;
 return released.snapshot->'detail'||case when released.statement_id=doc.statement_id then '{}'::jsonb
   else '{"archived":true}'::jsonb end;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation
 or serialization_failure or deadlock_detected or lock_not_available then return null;
end $$;

-- Compare a replacement against its preceding confirmed schedule, not an artificial zero.
create function private.attendance_v2_limit_day(b private.attendance_v2_privilege_bindings,
 p_mode bigint,d date,today date,p_previous boolean)
returns int8multirange language plpgsql volatile security invoker set search_path='' as $$
declare m jsonb; source jsonb; spans int8multirange; person uuid; legacy uuid;
 base bigint:=extract(epoch from d::timestamp at time zone 'Asia/Tokyo')::bigint;
 absence jsonb; excused int8multirange; head record; prior record;
begin
 if d<today then
   m:=private.attendance_v2_employer_day(b.organization_id,b.employer_id,b.office_id,b.staff_id,
     b.assignment_version,b.employment_version,d,p_mode,false);
   if m is null then
     -- As for #455, only an approved, conflict-free whole-day absence
     -- with a verified single-office scope can independently attest zero.
     absence:=private.attendance_v2_leave_seconds(b.organization_id,b.employer_id,b.staff_id,d);
     if absence->>'fullDay'='true' and absence->>'source' is not null
       and private.attendance_v2_approved_actual_day_scope(b.organization_id,b.employer_id,b.office_id,
        b.staff_id,b.assignment_version,b.employment_version,d,p_mode,clock_timestamp()) is not null
       and private.has_attendance_v2_manual_day_evidence(b.organization_id,b.employer_id,b.office_id,b.staff_id,d,p_mode) is false
       and not exists(select from private.attendance_v2_visit_duty_declarations x
         where (x.employer_id,x.worker_id,x.work_date)=(b.employer_id,b.staff_id,d))
      then return '{}'::int8multirange;end if;
     return null;
   end if;
   if (m->>'multiple')::boolean then spans:=coalesce((m->>'spans')::int8multirange,'{}'::int8multirange);
   else
     source:=private.attendance_v2_approved_actual_day_snapshot(b.organization_id,b.employer_id,b.office_id,b.staff_id,
       b.assignment_version,b.employment_version,d,p_mode,clock_timestamp());
     if source->>'sourcePin' is distinct from m->>'pin' then return null;end if;
     select coalesce(range_agg(int8range((v->>'startSecond')::bigint,(v->>'endSecond')::bigint,'[)')),'{}'::int8multirange)
       into spans from jsonb_array_elements(source->'duties') x
       cross join lateral jsonb_array_elements(x->'evidence') v where v->>'kind' in ('confirmed-attendance','confirmed-task');
   end if;
   if (select coalesce(sum(upper(s)-lower(s)),0) from unnest(spans) s) is distinct from (m->>'workedSeconds')::bigint
    then return null; end if;
 else
   select s.person_id,a.legacy_staff_id into strict person,legacy
    from private.attendance_v2_identity_revisions a join private.attendance_v2_identity_staff s
     on (s.employer_id,s.staff_id)=(a.employer_id,a.staff_id) where a.version=b.assignment_version;
   if p_previous then
     -- Candidate is the latest confirmed row in the same transaction; its
     -- predecessor is independently confirmed but intentionally no longer
     -- matches the changed V1 schedule. This baseline is for comparison only.
     select p.*,v.version into strict head from private.attendance_v2_schedule_proposals p
       join private.attendance_v2_schedule_versions v using(proposal_id)
       where (p.organization_id,p.employer_id,p.office_id,p.worker_id,p.worker_person_id,p.work_date,p.mode_version)
         =(b.organization_id,b.employer_id,b.office_id,b.staff_id,person,d,p_mode)
       order by v.version desc limit 1;
     if head.previous_proposal_id is null then return '{}'::int8multirange;end if;
     select p.*,v.version,v.reviewer_actor_id,v.reviewer_person_id,v.confirmed_at into strict prior
       from private.attendance_v2_schedule_proposals p join private.attendance_v2_schedule_versions v using(proposal_id)
       where p.proposal_id=head.previous_proposal_id and v.version<head.version;
     if (prior.organization_id,prior.employer_id,prior.office_id,prior.worker_id,prior.worker_person_id,prior.work_date,prior.mode_version)
       is distinct from (b.organization_id,b.employer_id,b.office_id,b.staff_id,person,d,p_mode)
       or prior.reviewer_actor_id=prior.proposer_actor_id or prior.reviewer_person_id in (prior.proposer_person_id,person)
       or prior.proposer_person_id=person or prior.confirmed_at<prior.proposed_at or prior.confirmed_at>=prior.expires_at
       or private.attendance_v2_schedule_digest(prior.source_snapshot) is distinct from prior.source_pin
       or not exists(select from private.attendance_v2_privilege_bindings x where x.version=prior.binding_version
         and (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.assignment_version,x.employment_version)
           =(b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version)
         and private.attendance_v2_privilege_binding_is_current(x.version,clock_timestamp()))
       or not private.attendance_v2_privilege_binding_is_current(prior.office_binding_version,clock_timestamp())
       then return null;end if;
     source:=jsonb_build_object('days',jsonb_build_array(private.attendance_v2_schedule_projection(prior.source_snapshot)));
   else
     source:=private.attendance_v2_complete_schedule_snapshot(b.organization_id,b.employer_id,b.office_id,b.staff_id,
       person,b.assignment_version,b.employment_version,legacy,d,d+1,p_mode);
   end if;
   if source is null then return null;end if;
   select coalesce(range_agg(int8range(base+(v->>'startSecond')::bigint,base+(v->>'endSecond')::bigint,'[)')),'{}'::int8multirange)
     into spans from jsonb_array_elements(source#>'{days,0,intervals}') v;
   absence:=private.attendance_v2_leave_seconds(b.organization_id,b.employer_id,b.staff_id,d);
   if absence is null then return null;end if;
   if absence->>'source' is not null then
     select int8multirange(int8range(base+60*case a.unit when 'hour' then a.start_minute when 'pm' then e.half_boundary else 0 end,
       base+60*case a.unit when 'hour' then a.end_minute when 'am' then e.half_boundary else 1440 end,'[)'))
     into strict excused from private.attendance_v2_workflow_cases c
       join private.attendance_v2_leave_applications a using(ticket) join private.attendance_v2_leave_entitlements e using(entitlement_id)
       where c.source_version=(absence->>'source')::uuid;
     spans:=spans-excused;
   end if;
 end if;
 if spans <@ int8multirange(int8range(base,base+86400,'[)')) then return spans;end if;
 return null;
exception when no_data_found or too_many_rows or data_exception then return null;
end $$;


revoke all on function private.attendance_v2_limit_day(private.attendance_v2_privilege_bindings,bigint,date,date,boolean)
 from public,anon,authenticated,service_role,mcp_import;
create or replace function private.attendance_v2_limit_day(b private.attendance_v2_privilege_bindings,
 p_mode bigint,d date,today date)
returns int8multirange language sql volatile security invoker set search_path='' as $$
 select private.attendance_v2_limit_day(b,p_mode,d,today,false)
$$;
create or replace function private.attendance_v2_measure_work_agreement(r private.attendance_v2_work_agreements,
 today date,skip_plan date default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings;d date; spans int8multirange;
 rules jsonb; calendar jsonb; holiday boolean; elapsed int; worked int:=0; scheduled int:=0;
 regular int; weekly int; ot int:=0; holiday_seconds int:=0; past_ot int:=0; past_holiday int:=0;
 daily_cap int; weekly_cap int; week_start int;
 history boolean; missing_actual int:=0; missing_plan int:=0; complete boolean; target int;
 checked jsonb; actual_checks jsonb; held boolean; control boolean; actual_over boolean;
 previous_end bigint; rest int; run int:=0; longest int:=0; days_off int:=0; issues text[]:='{}'::text[];
begin
 if private.attendance_v2_work_agreement_current(r) is not true then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings where version=r.binding_version;
 history:=r.opening_basis is not null and not exists(
   select from private.attendance_v2_dependency_receipts h where h.organization_id=r.organization_id
    and (h.employer_id=r.employer_id or h.employer_id is null) and (h.worker_id=r.worker_id or h.worker_id is null)
    and h.effect in ('time','mode') and h.captured_at>r.approved_at and h.effective_from<r.period_from
    and h.effective_until>least(r.annual_from,r.period_from-interval '6 months'));
 rules:=private.resolve_attendance_v2_ordinary_rule_version(r.organization_id,r.employer_id,b.office_id,r.worker_id,
   b.assignment_version,b.employment_version,r.period_from,r.period_until,r.mode_version);
 if rules->>'status'='resolved' and rules->>'regime'='ordinary' then
   daily_cap:=(rules->>'dailyLimitSeconds')::int; weekly_cap:=(rules->>'weeklyLimitSeconds')::int;
   week_start:=(rules->>'weekStartsOn')::int;
   if history then weekly:=r.week_regular;end if;
 end if;
 for d in select r.period_from+i from generate_series(0,r.period_until-r.period_from-1) i loop
   spans:=case when d=skip_plan and d>=today then private.attendance_v2_limit_day(b,r.mode_version,d,today,true)
     else private.attendance_v2_limit_day(b,r.mode_version,d,today) end;
   if spans is null then
     if d<today then missing_actual:=missing_actual+1;else missing_plan:=missing_plan+1;end if;
     previous_end:=null;run:=0;weekly:=null;ot:=null;holiday_seconds:=null;
   else
     select coalesce(sum(upper(x)-lower(x)),0) into elapsed from unnest(spans) x;
     if d<today then worked:=worked+elapsed;else scheduled:=scheduled+elapsed;end if;
     if elapsed=0 then run:=0; days_off:=days_off+1;
     else
       run:=run+1;longest:=greatest(longest,run);
       if previous_end is not null then rest:=least(rest,lower(spans)-previous_end);end if;
       previous_end:=upper(spans);
     end if;
     if extract(dow from d)::int=week_start then weekly:=0;end if;
     calendar:=private.attendance_v2_effective_holiday_day(b,d,r.mode_version);
     holiday:=case when calendar->'ruleVersion'=rules->'ruleVersion'
       then (calendar->>'statutoryHoliday')::boolean end;
     if elapsed>0 then
       if holiday is null or daily_cap is null then ot:=null; holiday_seconds:=null;
       elsif holiday then holiday_seconds:=holiday_seconds+elapsed;
       elsif weekly is null then ot:=null;
       else
         -- D and U are disjoint. Never count holiday hours in either.
         regular:=least(elapsed,daily_cap);
         ot:=ot+(elapsed-regular)+greatest(0,weekly+regular-weekly_cap);
         weekly:=least(weekly+regular,weekly_cap);
       end if;
     end if;
   end if;
   if d<today then past_ot:=ot;past_holiday:=holiday_seconds;end if;
 end loop;
 complete:=missing_actual+missing_plan=0;
 if complete and r.target_seconds is not null then
   target:=case when (worked+scheduled)*100>=r.target_seconds*r.second_percent then r.second_percent
    when (worked+scheduled)*100>=r.target_seconds*r.first_percent then r.first_percent else 0 end;
 end if;
 checked:=private.attendance_v2_agreement_checks(r,ot,holiday_seconds,history);
 actual_checks:=private.attendance_v2_agreement_checks(r,past_ot,past_holiday,history);
 held:=exists(select from jsonb_each(checked) x where x.value='null');
 control:=exists(select from jsonb_each(checked) x where x.value='true');
 actual_over:=exists(select from jsonb_each(actual_checks) x where x.value='true');
 if rest<r.minimum_rest then issues:=array_append(issues,'rest');end if;
 if longest>r.maximum_run then issues:=array_append(issues,'run');end if;
 if complete and days_off<r.minimum_off then issues:=array_append(issues,'days');end if;
 return jsonb_build_object('from',r.period_from,'until',r.period_until-1,
   'actual',case when missing_actual=0 then worked end,'plan',case when missing_plan=0 then scheduled end,
   'target',r.target_seconds,'reached',target,'missing',missing_actual+missing_plan,
   'overtime',ot,'holiday',holiday_seconds,'checks',checked,'actualExceeded',actual_over,
   'risk',issues,'serious',control or actual_over or cardinality(issues)>0,
   'hold',control and r.hold_excess,'incomplete',held or not complete or checked='{}');
end $$;

create or replace function private.attendance_v2_check_agreed_schedule()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare p private.attendance_v2_schedule_proposals;r private.attendance_v2_work_agreements;
 today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;after_plan jsonb;without_plan jsonb;
begin
 select * into strict p from private.attendance_v2_schedule_proposals where proposal_id=new.proposal_id;
 if p.work_date<today or p.source_snapshot->>'kind'='no-schedule' then return new;end if;
 -- The signed native cancellation has no published interval. It cannot
 -- contribute work, even if the predecessor belongs to a stopped mode.
 if p.source_snapshot->>'kind'='cancelled' and
    private.attendance_v2_schedule_projection(p.source_snapshot)->'intervals'='[]'::jsonb
 then return new;end if;
 for r in select * from private.attendance_v2_work_agreements a where
   (a.organization_id,a.employer_id,a.worker_id,a.binding_version,a.mode_version)
    =(p.organization_id,p.employer_id,p.worker_id,p.binding_version,p.mode_version)
    and a.hold_excess and a.active and p.work_date>=a.period_from and p.work_date<a.period_until loop
   after_plan:=private.attendance_v2_measure_work_agreement(r,today);
   if after_plan->>'hold'='true' then
     without_plan:=private.attendance_v2_measure_work_agreement(r,today,p.work_date);
     if exists(select from jsonb_each(after_plan->'checks') x where x.value='true'
         and without_plan->'checks'->x.key is distinct from 'true'::jsonb)
       or (after_plan->>'overtime')::int>(without_plan->>'overtime')::int and exists(
           select from jsonb_each(after_plan->'checks') x where x.value='true' and x.key in ('annual','monthly','frequency','procedure'))
       or (after_plan->>'holiday')::int+(after_plan->>'overtime')::int>
           (without_plan->>'holiday')::int+(without_plan->>'overtime')::int and exists(
           select from jsonb_each(after_plan->'checks') x where x.value='true' and (x.key='combined' or x.key like 'average%'))
       then raise check_violation using message='attendance_v2_agreement_excess';end if;
   end if;
 end loop;
 return new;
end $$;
