-- #281 / #291 / #299 / #311. Reopening the office never revives an old
-- mandate, nor does it cancel an employee's approved absence. A new
-- application requires the employee's live self access. Only the newly
-- assigned independent reviewer may release a previous reservation.
-- The original ticket, approval and movements stay append-only.
create function private.attendance_v2_reserved_leave(p_ticket uuid)
returns uuid language sql stable security invoker set search_path='' as $$
 with recursive chain(ticket) as (
   select p_ticket
   union
   select r.previous_ticket from chain x
    join private.attendance_v2_workflow_reissues r on r.ticket=x.ticket
 )
 select (select m.ticket from chain x
   join private.attendance_v2_leave_movements m using(ticket)
   join private.attendance_v2_workflow_applied a on (a.ticket,a.approval)=(m.ticket,m.basis)
   where not m.reversed and not exists(
    select from private.attendance_v2_leave_movements z where z.ticket=m.ticket and z.reversed))
$$;

-- Re-resolve the current holder, binding, approvals and facts. The
-- original unit, date, employee, entitlement and quantities cannot be
-- changed in transit. If day evidence has changed, allow rejection or
-- explicit cancellation, never silent repricing.
create function private.attendance_v2_leave_recovery_plan(c private.attendance_v2_workflow_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 a private.attendance_v2_leave_applications; e private.attendance_v2_leave_entitlements;
 b private.attendance_v2_privilege_bindings; actor jsonb; reviewer jsonb; old_mode bigint:=c.mode_version;
 submission uuid; retained uuid; legacy uuid; t timestamptz:=clock_timestamp(); facts jsonb;
begin
 if c.actor_id is distinct from auth.uid() or c.purpose is distinct from 'leave_effect'
   or private.attendance_v2_manual_revision_browser(c.organization_id) is not true
   or private.attendance_v2_ordinary_active_member(c.organization_id,c.actor_id,t) is not true
   or private.attendance_v2_workflow_current(c) is true
   or exists(select from private.attendance_v2_workflow_revocations where ticket=c.ticket)
   or exists(select from private.attendance_v2_workflow_reissues where previous_ticket=c.ticket)
   or exists(select from private.attendance_v2_workflow_events where ticket=c.ticket and action in ('reject','cancel'))
 then return null;end if;
 select event_id into strict submission from private.attendance_v2_workflow_events
   where ticket=c.ticket and action='submit' and actor_id=c.actor_id;
 select * into strict a from private.attendance_v2_leave_applications where ticket=c.ticket;
 select * into strict e from private.attendance_v2_leave_entitlements
   where (entitlement_id,organization_id,employer_id,worker_id,actor_id)=
    (a.entitlement_id,c.organization_id,c.employer_id,c.worker_id,c.actor_id);
 b:=private.attendance_v2_leave_scope(e,c.effective_day);
 if b.assignment_version is distinct from c.assignment_version then return null;end if;
 select o.state_version,g.grant_version,i.legacy_staff_id into strict c.mode_version,c.grant_version,legacy
   from private.attendance_v2_office_controls o join private.attendance_v2_self_read_grants g using(organization_id)
   join private.attendance_v2_identity_revisions i on i.version=c.assignment_version and i.legacy_staff_id=g.staff_id
   where o.organization_id=c.organization_id and o.mode='formal' and g.actor_id=c.actor_id and g.revoked_at is null;
 if private.attendance_v2_actual_source_self_pin(c.organization_id,c.mode_version,c.grant_version,t)
    is distinct from legacy or legacy is null then return null;end if;
 if c.mode_version<>old_mode and not exists(
   select from private.attendance_v2_formal_mode_decisions d
    join private.attendance_v2_formal_mode_applications r using(decision_id)
    where (d.organization_id,d.employer_id,d.office_id,d.action,r.next_mode_version,r.next_mode)=
      (c.organization_id,c.employer_id,b.office_id,'resume',c.mode_version,'formal')
      and r.next_mode_version>old_mode)
 then return null;end if;
 actor:=private.resolve_attendance_v2_identity_person_at(c.employer_id,c.worker_id,c.actor_id,t);
 if actor is null or actor-'authorizationDate' is distinct from c.actor_proof-'authorizationDate' then return null;end if;
 reviewer:=private.attendance_v2_workflow_reviewer(c,t);
 if (reviewer->>'binding')::bigint is distinct from b.version then return null;end if;
 retained:=private.attendance_v2_reserved_leave(c.ticket);
 if exists(select from private.attendance_v2_workflow_applied where ticket=c.ticket)
    and retained is distinct from c.ticket then return null;end if;
 facts:=private.attendance_v2_leave_facts(e,c.effective_day,c.mode_version,a.unit,a.start_minute,a.end_minute);
 if (facts->'charge',facts->'scheduled',facts->'paid') is distinct from
    (to_jsonb(a.charge_minutes),to_jsonb(a.scheduled_seconds),to_jsonb(a.paid_seconds)) then facts:=null;end if;
 return reviewer||jsonb_build_object('actor',actor,'submission',submission,'reserved',retained,
    'reason',case when c.expires_at<=t then 'expired' else 'reviewer' end,
    'self',c.grant_version,'mode',c.mode_version,'schedule',coalesce((facts->>'schedule')::bigint,a.schedule_version),
    'calendar',coalesce((facts->>'calendar')::bigint,a.calendar_version));
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;

-- Pending leave uses the same #291 list and submit RPC. Previously
-- approved leave is offered only for the day explicitly opened by its
-- owner, not as a list of expired historical confirmations.
alter function private.attendance_v2_reissue_plan(private.attendance_v2_workflow_cases)
 rename to attendance_v2_original_reissue_plan;
create function private.attendance_v2_reissue_plan(c private.attendance_v2_workflow_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
 if c.purpose='leave_effect' and exists(select from private.attendance_v2_leave_applications where ticket=c.ticket) then
   return private.attendance_v2_leave_recovery_plan(c);
 end if;
 return private.attendance_v2_original_reissue_plan(c);
end $$;

-- Never release an approved balance just because its owner requested
-- re-review. Unapproved predecessors are revoked in the usual way.
alter function public.reissue_attendance_v2_workflow(uuid,uuid) set schema private;
alter function private.reissue_attendance_v2_workflow(uuid,uuid) security invoker;
revoke all on function private.reissue_attendance_v2_workflow(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;
create function public.reissue_attendance_v2_workflow(p_org uuid,p_ticket uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_workflow_cases; a private.attendance_v2_leave_applications;
 plan jsonb; successor uuid;
begin
 if p_org is null or p_ticket is null or current_setting('transaction_isolation')<>'read committed'
  or private.attendance_v2_manual_revision_browser(p_org) is not true then return null;end if;
 select * into c from private.attendance_v2_workflow_cases
   where ticket=p_ticket and organization_id=p_org and actor_id=auth.uid();
 if not found then return null;end if;
 select * into a from private.attendance_v2_leave_applications where ticket=p_ticket;
 if not found then return private.reissue_attendance_v2_workflow(p_org,p_ticket);end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_workflow_cases where ticket=p_ticket for update;
 perform 1 from private.attendance_v2_self_read_grants g join private.attendance_v2_office_controls o using(organization_id)
   join public.staffs st on (st.organization_id,st.id,st.user_id)=(g.organization_id,g.staff_id,g.actor_id)
   where g.organization_id=p_org and g.actor_id=c.actor_id and g.revoked_at is null and o.mode='formal' for share of g,o,st;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 select ticket into successor from private.attendance_v2_workflow_reissues
  where previous_ticket=c.ticket and actor_id=auth.uid() and organization_id=p_org;
 if found then
   if public.attendance_v2_workflow(p_org,successor,'read') is null then return null;end if;
   return jsonb_build_object('ticket',successor);
 end if;
 plan:=private.attendance_v2_leave_recovery_plan(c);
 if plan is null then return null;end if;
 perform 1 from public.organization_members m join auth.users u on u.id=m.user_id
   join public.organizations o on o.id=m.organization_id
   where m.organization_id=p_org and m.user_id in (c.actor_id,(plan->>'reviewer')::uuid)
   order by m.user_id for share of m,u,o;
 if private.attendance_v2_privilege_bootstrap_assignment(p_org,c.employer_id,
      (plan->>'staff')::uuid,(plan->>'reviewer')::uuid,clock_timestamp(),true) is distinct from (plan->>'assignment')::bigint
   or private.attendance_v2_leave_recovery_plan(c) is distinct from plan then return null;end if;
 insert into private.attendance_v2_workflow_cases(organization_id,employer_id,worker_id,actor_id,reviewer,reviewer_staff,
    reviewer_assignment,reviewer_proof,actor_proof,grant_version,mode_version,assignment_version,
    authority_id,source_version,purpose,effective_day,expires_at)
 values(p_org,c.employer_id,c.worker_id,c.actor_id,(plan->>'reviewer')::uuid,(plan->>'staff')::uuid,
   (plan->>'assignment')::bigint,plan->'proof',plan->'actor',(plan->>'self')::bigint,(plan->>'mode')::bigint,c.assignment_version,
   gen_random_uuid(),gen_random_uuid(),c.purpose,c.effective_day,
   greatest(clock_timestamp(),c.effective_day::timestamp at time zone 'Asia/Tokyo')+interval '31 days')
 returning ticket into successor;
 insert into private.attendance_v2_workflow_reissues
    (previous_ticket,ticket,previous_submission,organization_id,actor_id,reason,view_grant,approve_grant)
 values(c.ticket,successor,(plan->>'submission')::uuid,p_org,auth.uid(),plan->>'reason',
   (plan->>'viewGrant')::bigint,(plan->>'approveGrant')::bigint);
 if (plan->>'reserved')::uuid is distinct from c.ticket then
   insert into private.attendance_v2_workflow_revocations(ticket) values(c.ticket);
 end if;
 a.ticket:=successor;a.request_id:=gen_random_uuid();
 a.schedule_version:=(plan->>'schedule')::bigint;a.calendar_version:=(plan->>'calendar')::bigint;
 a.view_grant:=(plan->>'viewGrant')::bigint;a.approve_grant:=(plan->>'approveGrant')::bigint;
 insert into private.attendance_v2_leave_applications select (a).*;
 insert into private.attendance_v2_workflow_details values(successor,array[a.charge_minutes,0,a.scheduled_seconds,a.paid_seconds,1]::bigint[]);
 if private.attendance_v2_reserved_leave(successor) is distinct from (plan->>'reserved')::uuid
   or public.attendance_v2_workflow(p_org,successor,'submit')->>'phase' is distinct from 'submit' then raise check_violation;end if;
 perform private.create_notification((plan->>'reviewer')::uuid,p_org,'attendance.pending',null,null,successor);
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
   values(p_org,auth.uid(),'attendance_v2.workflow.reissue','attendance_v2_workflow_case',successor::text,auth.jwt()->>'session_id',p_ticket::text,'success');
 if public.attendance_v2_workflow(p_org,successor,'read')->>'phase' is distinct from 'submit'
   or private.attendance_v2_manual_revision_browser(p_org) is not true then raise serialization_failure;end if;
 return jsonb_build_object('ticket',successor);
exception when integrity_constraint_violation or serialization_failure or deadlock_detected or no_data_found or too_many_rows
 then return null;
end $$;

create or replace function public.attendance_v2_workflow(p_org uuid,p_ticket uuid,p_action text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype; phase text; own boolean; event uuid;
 prior_id uuid; prior_source uuid; reversal uuid;
begin
 if p_action is null or p_action not in ('read','submit','approve','reject','cancel','renew-approval','cancel-approval')
   or current_setting('transaction_isolation')<>'read committed'
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 select * into c from private.attendance_v2_workflow_cases where ticket=p_ticket and organization_id=p_org
  and auth.uid() in (actor_id,reviewer);
 if not found then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for share;
 if not found then return null;end if;
 -- Same employer -> case ordering as changes from a native approval.
 -- Assignments are immutable. Re-check any withdrawals after acquiring the lock.
 perform 1 from private.attendance_v2_workflow_cases where ticket=c.ticket for update;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles where id=auth.uid() and last_organization_id=p_org and deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_self_read_grants g join private.attendance_v2_office_controls o on o.organization_id=g.organization_id
  where g.organization_id=p_org and g.actor_id=c.actor_id for share of g,o;
 perform 1 from public.organization_members m join auth.users u on u.id=m.user_id
  where m.organization_id=p_org and m.user_id in (c.reviewer,c.actor_id) order by m.user_id for share of m,u;
 if private.attendance_v2_workflow_current(c) is not true then return null;end if;
 own:=auth.uid()=c.actor_id;
 select coalesce(max(case action when 'cancel' then 4 when 'reject' then 3 when 'approve' then 2 else 1 end),0)::text
  into phase from private.attendance_v2_workflow_events where ticket=c.ticket;
 phase:=case phase when '4' then 'cancel' when '3' then 'reject' when '2' then 'approve' when '1' then 'submit'
  when '0' then case when c.purpose='gross_lines' then 'prepared' else 'draft' end end;
 if (phase='draft' and not own) or (own and c.purpose='gross_lines') then return null;end if;
 if not own and phase='submit' and c.purpose='leave_effect' and p_action<>'read' then
  prior_id:=private.attendance_v2_reserved_leave(c.ticket);
  if prior_id is not null then
    -- A stale client sending an ordinary rejection must never implicitly
    -- cancel a prior approval. Only these explicit choices can release it.
    if p_action not in ('renew-approval','cancel-approval') or prior_id=c.ticket then return null;end if;
    select prior.source_version into strict prior_source from private.attendance_v2_workflow_cases prior
     join private.attendance_v2_leave_applications a on a.ticket=prior.ticket
     join private.attendance_v2_leave_applications b on b.ticket=c.ticket
     where prior.ticket=prior_id and
      (prior.organization_id,prior.employer_id,prior.worker_id,prior.actor_id,prior.assignment_version,prior.purpose,prior.effective_day)
       =(p_org,c.employer_id,c.worker_id,c.actor_id,c.assignment_version,c.purpose,c.effective_day)
      and (a.entitlement_id,a.unit,a.start_minute,a.end_minute,a.charge_minutes,a.scheduled_seconds,a.paid_seconds)
       is not distinct from (b.entitlement_id,b.unit,b.start_minute,b.end_minute,b.charge_minutes,b.scheduled_seconds,b.paid_seconds)
      and not exists(select from private.attendance_v2_workflow_events v where v.ticket=prior_id and v.action='cancel')
      for update of prior;
    perform 1 from private.attendance_v2_leave_entitlements e join private.attendance_v2_leave_applications a using(entitlement_id)
      where a.ticket=c.ticket for update of e;
    perform private.attendance_v2_dependency_lock(p_org);
    if private.attendance_v2_reserved_leave(c.ticket) is distinct from prior_id
      or private.attendance_v2_workflow_current(c) is not true then return null;end if;
    -- The ordinary cancellation posts the inverse using the original
    -- approval ticket. Any failure of replacement approval rolls it back.
    insert into private.attendance_v2_workflow_events(ticket,actor_id,action)
     values(prior_id,auth.uid(),'cancel') returning event_id into reversal;
    insert into private.attendance_v2_comparison_cancellations(source_version,cancellation_basis)
     values(prior_source,reversal);
    if private.attendance_v2_reserved_leave(c.ticket) is not null then raise check_violation;end if;
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
     values(p_org,auth.uid(),'attendance_v2.workflow.cancel','attendance_v2_workflow_case',prior_id::text,
       auth.jwt()->>'session_id',c.ticket::text,'success');
    p_action:=case p_action when 'renew-approval' then 'approve' else 'reject' end;
  end if;
 end if;
 if p_action<>'read' then
  if not ((own and phase='draft' and p_action='submit')
   or (not own and phase in ('prepared','submit') and p_action in ('approve','reject'))
   or (not own and phase='approve' and p_action='cancel')) then return null;end if;
  insert into private.attendance_v2_workflow_events(ticket,actor_id,action)
   values(c.ticket,auth.uid(),p_action) returning event_id into event;
  if p_action='approve' and not exists(select from private.attendance_v2_workflow_applied where ticket=c.ticket and approval=event)
    then raise exception 'missing source';end if;
  if p_action='cancel' then
   insert into private.attendance_v2_comparison_cancellations(source_version,cancellation_basis) values(c.source_version,event);
  end if;
  phase:=p_action;
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.workflow.'||p_action,'attendance_v2_workflow_case',c.ticket::text,'success');
 if private.attendance_v2_workflow_current(c) is not true then raise exception using errcode='40001',message='authorization changed';end if;
 return jsonb_build_object('day',c.effective_day,'purpose',c.purpose,'phase',phase,'own',own,'figures',(select figures from private.attendance_v2_workflow_details where ticket=c.ticket));
end$$;


create or replace function public.attendance_v2_own_leave(
 p_org uuid,p_mode bigint,p_grant bigint,p_day date,p_request uuid default null,
 p_lot uuid default null,p_unit text default null,p_from int default null,p_until int default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare staff uuid; b private.attendance_v2_privilege_bindings; e private.attendance_v2_leave_entitlements;
 c private.attendance_v2_workflow_cases; a private.attendance_v2_leave_applications; grant_pair jsonb;
 recovery jsonb; facts jsonb; task jsonb; result jsonb; choices jsonb:='[]'::jsonb; history jsonb:='[]'::jsonb;
begin
 if p_day is null or p_day not between date '1000-01-01' and date '9999-12-30'
   or auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true
   or current_setting('transaction_isolation')<>'read committed' then return null; end if;
 staff:=private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,clock_timestamp());
 if staff is null or not exists(select from public.profiles
    where id=auth.uid() and last_organization_id=p_org and deleted_at is null) then return null; end if;
 if p_request is null then
   if num_nonnulls(p_lot,p_unit,p_from,p_until)>0 then return null; end if;
   for e in select * from private.attendance_v2_leave_entitlements x
      where (x.organization_id,x.actor_id)=(p_org,auth.uid()) and x.valid_from<=p_day and p_day<x.expires
      order by x.kind desc,x.label,x.entitlement_id
   loop
     b:=private.attendance_v2_leave_scope(e,p_day);
     if b.version is null or (clock_timestamp() at time zone 'Asia/Tokyo')::date>=e.expires
       or not exists(select from private.attendance_v2_identity_revisions where version=b.assignment_version
       and legacy_staff_id=staff) or private.resolve_attendance_v2_identity_person_at(e.employer_id,e.worker_id,
       auth.uid(),clock_timestamp()) is null then continue; end if;
     choices:=choices||jsonb_build_array(private.attendance_v2_leave_summary(e)||jsonb_build_object('id',e.entitlement_id));
     if jsonb_array_length(choices)>48 then return null; end if;
   end loop;
   for c in select x.* from private.attendance_v2_workflow_cases x join private.attendance_v2_leave_applications y using(ticket)
     where (x.organization_id,x.actor_id,x.mode_version,x.grant_version,x.effective_day)=(p_org,auth.uid(),p_mode,p_grant,p_day)
       and not exists(select from private.attendance_v2_workflow_revocations r where r.ticket=x.ticket)
     order by x.expires_at desc limit 30
   loop
     task:=public.attendance_v2_workflow(p_org,c.ticket,'read');
     if task is not null then history:=history||jsonb_build_array(jsonb_build_object('ticket',c.ticket,'phase',task->>'phase')); end if;
   end loop;
   result:=jsonb_build_object('choices',choices,'history',history);
   -- A calendar-day lookup is independent from pagination of the
   -- pending request inbox. Do not expose other dates or old role IDs.
   for c in select x.* from private.attendance_v2_workflow_cases x
      join private.attendance_v2_leave_applications a using(ticket)
      where (x.organization_id,x.actor_id,x.effective_day)=(p_org,auth.uid(),p_day)
       and not exists(select from private.attendance_v2_workflow_reissues r where r.previous_ticket=x.ticket)
       and not exists(select from private.attendance_v2_workflow_events v where v.ticket=x.ticket and v.action in ('cancel','reject'))
      order by x.ticket for share of x
   loop
     recovery:=private.attendance_v2_leave_recovery_plan(c);
     if recovery is not null then
       if result?'recovery' or (recovery->>'self',recovery->>'mode') is distinct from (p_grant::text,p_mode::text)
         then raise check_violation;end if;
       result:=result||jsonb_build_object('recovery',jsonb_build_object(
         'ticket',c.ticket,'reserved',recovery->>'reserved' is not null));
     end if;
   end loop;
 else
   select * into strict e from private.attendance_v2_leave_entitlements
     where (organization_id,actor_id,entitlement_id)=(p_org,auth.uid(),p_lot);
   perform 1 from private.attendance_v2_identity_employers where employer_id=e.employer_id for no key update;
   perform 1 from private.attendance_v2_leave_entitlements where entitlement_id=e.entitlement_id for update;
   select * into a from private.attendance_v2_leave_applications where request_id=p_request;
   if found then
     if (a.entitlement_id,a.unit,a.start_minute,a.end_minute) is distinct from (p_lot,p_unit,p_from,p_until)
       or not exists(select from private.attendance_v2_workflow_cases where ticket=a.ticket and effective_day=p_day
          and mode_version=p_mode and grant_version=p_grant and actor_id=auth.uid())
       or public.attendance_v2_workflow(p_org,a.ticket,'read') is null then return null; end if;
     result:=jsonb_build_object('ticket',a.ticket);
   else
     b:=private.attendance_v2_leave_scope(e,p_day);
     if b.version is null or not exists(select from private.attendance_v2_identity_revisions
       where version=b.assignment_version and legacy_staff_id=staff)
       or exists(select from private.attendance_v2_workflow_cases x join private.attendance_v2_leave_applications y using(ticket)
          where (x.employer_id,x.worker_id,x.effective_day)=(e.employer_id,e.worker_id,p_day)
            and not exists(select from private.attendance_v2_workflow_revocations r where r.ticket=x.ticket)
            and not exists(select from private.attendance_v2_workflow_events z where z.ticket=x.ticket and z.action in ('reject','cancel')))
       then return null; end if;
     c.organization_id:=p_org; c.employer_id:=e.employer_id; c.worker_id:=e.worker_id; c.actor_id:=auth.uid();
     c.actor_proof:=private.resolve_attendance_v2_identity_person_at(e.employer_id,e.worker_id,c.actor_id,clock_timestamp());
     c.mode_version:=p_mode; c.grant_version:=p_grant; c.assignment_version:=b.assignment_version;
     c.effective_day:=p_day; c.purpose:='leave_effect';
     grant_pair:=private.attendance_v2_workflow_reviewer(c,clock_timestamp());
     if (grant_pair->>'binding')::bigint is distinct from b.version then return null; end if;
     facts:=private.attendance_v2_leave_facts(e,p_day,p_mode,p_unit,p_from,p_until);
     if facts is null then return null; end if;
     c.ticket:=gen_random_uuid(); c.source_version:=gen_random_uuid(); c.authority_id:=gen_random_uuid();
     c.reviewer:=(grant_pair->>'reviewer')::uuid; c.reviewer_staff:=(grant_pair->>'staff')::uuid;
     c.reviewer_assignment:=(grant_pair->>'assignment')::bigint; c.reviewer_proof:=grant_pair->'proof';
     -- The authority is checked at each use. This finite deadline only
     -- bounds the case, not the retention of the approved movement.
     c.expires_at:=greatest(clock_timestamp(),p_day::timestamp at time zone 'Asia/Tokyo')+interval '31 days';
     insert into private.attendance_v2_workflow_cases select (c).*;
     insert into private.attendance_v2_leave_applications values(c.ticket,p_request,e.entitlement_id,p_unit,p_from,p_until,
       (grant_pair->>'viewGrant')::bigint,(grant_pair->>'approveGrant')::bigint,
       (facts->>'schedule')::bigint,(facts->>'calendar')::bigint,(facts->>'charge')::int,
       (facts->>'scheduled')::int,(facts->>'paid')::int) returning * into a;
     if private.attendance_v2_leave_applicable(c,a,true) is not true then raise check_violation; end if;
     insert into private.attendance_v2_workflow_details values(c.ticket,array[a.charge_minutes,0,a.scheduled_seconds,a.paid_seconds,1]::bigint[]);
     task:=public.attendance_v2_workflow(p_org,c.ticket,'submit');
     if task->>'phase' is distinct from 'submit' then raise check_violation; end if;
     perform private.create_notification(c.reviewer,p_org,'attendance.pending',null,null,c.ticket);
     result:=jsonb_build_object('ticket',c.ticket);
   end if;
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
 values(p_org,auth.uid(),case when p_request is null then 'attendance_v2.leave.balance' else 'attendance_v2.leave.request' end,
   'attendance_v2_leave',coalesce(result->>'ticket',p_day::text),auth.jwt()->>'session_id','success');
 if private.attendance_v2_privilege_session_at(clock_timestamp()) is not true
    or private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,clock_timestamp()) is distinct from staff
    then raise check_violation; end if;
 return result;
exception when no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected
 or data_exception then return null;
end $$;

create or replace function public.read_attendance_v2_leave_application(p_org uuid,p_ticket uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_workflow_cases; a private.attendance_v2_leave_applications;
 e private.attendance_v2_leave_entitlements; task jsonb; result jsonb; reserved boolean;
begin
 task:=public.attendance_v2_workflow(p_org,p_ticket,'read');
 if task->>'purpose' is distinct from 'leave_effect' then return null; end if;
 select * into strict c from private.attendance_v2_workflow_cases where ticket=p_ticket;
 select * into strict a from private.attendance_v2_leave_applications where ticket=p_ticket;
 select * into strict e from private.attendance_v2_leave_entitlements where entitlement_id=a.entitlement_id;
 reserved:=task->>'phase'='submit' and private.attendance_v2_reserved_leave(c.ticket) is not null;
 result:=private.attendance_v2_leave_summary(e)||jsonb_build_object(
   'worker',(select s.name from public.staffs s join private.attendance_v2_identity_revisions r on r.legacy_staff_id=s.id
      where r.version=c.assignment_version and s.organization_id=c.organization_id and s.user_id=c.actor_id),
   'phase',task->>'phase','unit',a.unit,'start',a.start_minute,'end',a.end_minute,'charge',a.charge_minutes,
   'scheduled',a.scheduled_seconds,'paid',a.paid_seconds,
   'reserved',reserved,
   'current',private.attendance_v2_leave_applicable(c,a,task->>'phase'='submit' and not reserved)
     and (not reserved or (clock_timestamp() at time zone 'Asia/Tokyo')::date<e.expires));
 if private.attendance_v2_workflow_current(c) is not true then raise check_violation; end if;
 return result;
exception when no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected
 or data_exception then return null;
end $$;

revoke all on function private.attendance_v2_reserved_leave(uuid),
 private.attendance_v2_leave_recovery_plan(private.attendance_v2_workflow_cases),
 private.attendance_v2_original_reissue_plan(private.attendance_v2_workflow_cases),
 private.attendance_v2_reissue_plan(private.attendance_v2_workflow_cases),
 public.reissue_attendance_v2_workflow(uuid,uuid),
 public.attendance_v2_workflow(uuid,uuid,text),
 public.read_attendance_v2_leave_application(uuid,uuid),
 public.attendance_v2_own_leave(uuid,bigint,bigint,date,uuid,uuid,text,int,int)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.reissue_attendance_v2_workflow(uuid,uuid),
 public.attendance_v2_workflow(uuid,uuid,text),
 public.read_attendance_v2_leave_application(uuid,uuid),
 public.attendance_v2_own_leave(uuid,bigint,bigint,date,uuid,uuid,text,int,int) to authenticated;
