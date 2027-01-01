-- #286 / #510. Attach ordinary offices to the existing private, signed
-- records. Never substitute a job role for a permit. A legacy mode and an
-- office version are mutually exclusive even if their integers happen to
-- match. Nothing in this migration grants write access to a runtime role.
--
-- A staff assignment for an ordinary office is the approved employment
-- revision. An explicit multi-office assignment keeps its own additional
-- identity version. The actor, reviewer and release issuer remain distinct.
create function private.attendance_disclosure_identity(
 p_org uuid,p_actor uuid,p_staff uuid,p_day date,p_office bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare m public.organization_members; e private.attendance_staff_settings;
 sc jsonb; person uuid; today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
begin
 select a.* into strict m from public.organization_members a
 join public.organizations o on o.id=a.organization_id and o.deleted_at is null
 join public.profiles f on f.id=a.user_id and f.deleted_at is null
 join auth.users u on u.id=a.user_id and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
 join public.staffs s on (s.organization_id,s.user_id,s.id)=(a.organization_id,a.user_id,p_staff)
   and s.deleted_at is null and s.archived_at is null
 where (a.organization_id,a.user_id)=(p_org,p_actor)
 for share of o,a,f,u,s;
 if (select version from private.attendance_office_settings where organization_id=p_org order by version desc limit 1)
    is distinct from p_office or p_office is null or not private.attendance_enabled(p_org)
  or private.attendance_payee(p_org,p_staff,p_day,p_day+1) is distinct from p_actor then return null; end if;
 select * into strict e from private.attendance_employments(p_org,p_staff)
  where not excluded and daterange(starts_on,ends_before,'[)') @> p_day
    and daterange(starts_on,ends_before,'[)') @> today;
 sc:=private.attendance_staff_scope(p_org,p_staff,p_day);
 if (sc->>'eligible')::boolean is not true or sc->>'employerId' is null then return null; end if;
 if sc->>'assignmentVersion' is null then
   person:=p_staff;
 else
   select person_id into strict person from private.attendance_v2_identity_staff
    where (employer_id,staff_id)=((sc->>'employerId')::uuid,(sc->>'workerId')::uuid);
   if (private.attendance_staff_scope(p_org,p_staff,today)->>'workerId') is distinct from sc->>'workerId'
    or (private.attendance_staff_scope(p_org,p_staff,today)->>'employerId') is distinct from sc->>'employerId'
    then return null; end if;
 end if;
 return jsonb_build_object('personId',person,'staffId',p_staff,'workerId',sc->>'workerId',
   'employerId',sc->>'employerId','assignment',sc->>'assignmentVersion','membership',m.id,'role',m.role,
   'employment',e.version,'binding',coalesce((select max(version) from private.attendance_account_bindings
      where (organization_id,staff_id)=(p_org,p_staff)),0),
   'access',coalesce((select max(version) from private.attendance_account_access
      where (organization_id,membership_id,user_id)=(p_org,m.id,p_actor)),0));
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_disclosure_identity(uuid,uuid,uuid,date,bigint)
 from public,anon,authenticated,service_role,mcp_import;

-- The actors and facts on a comparison are fixed by the independent
-- mandate. A real leave application does not generate this publication.
alter table private.attendance_v2_workflow_cases
 add column office_version bigint references private.attendance_office_settings(version),
 alter column mode_version drop not null,
 add constraint workflow_release_origin check (
   (office_version is null and mode_version is not null) or
   (office_version is not null and mode_version is null and purpose in ('leave_effect','work_limit')));
alter table private.attendance_v2_comparison_intakes
 add column office_version bigint references private.attendance_office_settings(version),
 alter column mode_version drop not null,
 add constraint intake_release_origin check (
   (office_version is null and mode_version is not null) or
   (office_version is not null and mode_version is null and purpose in ('leave_effect','work_limit')));
alter table private.attendance_v2_published_comparisons
 add column office_version bigint references private.attendance_office_settings(version),
 alter column mode_version drop not null,
 add constraint comparison_release_origin check (
   (office_version is null and mode_version is not null) or
   (office_version is not null and mode_version is null and purpose in ('leave_effect','work_limit')));

create function private.attendance_comparison_current(c private.attendance_v2_workflow_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_self_read_grants; subject jsonb; reviewer jsonb;
begin
 select * into strict g from private.attendance_v2_self_read_grants where
  (organization_id,actor_id,grant_version)=(c.organization_id,c.actor_id,c.grant_version)
   and revoked_at is null for share;
 if c.office_version is null or c.expires_at<=clock_timestamp()
   or not exists(select from private.attendance_v2_workflow_details where ticket=c.ticket)
   or exists(select from private.attendance_v2_workflow_revocations where ticket=c.ticket)
   or exists(select from private.attendance_v2_leave_applications where ticket=c.ticket)
   then return false;end if;
 subject:=private.attendance_disclosure_identity(c.organization_id,c.actor_id,g.staff_id,c.effective_day,c.office_version);
 reviewer:=private.attendance_disclosure_identity(c.organization_id,c.reviewer,c.reviewer_staff,c.effective_day,c.office_version);
 return subject is not null and reviewer is not null
   and (subject,reviewer)=(c.actor_proof,c.reviewer_proof)
   and ((subject->>'membership')::uuid,(subject->>'employerId')::uuid,(subject->>'workerId')::uuid,
       (subject->>'employment')::bigint,(reviewer->>'employerId')::uuid,(reviewer->>'employment')::bigint)
    =(g.membership_id,c.employer_id,c.worker_id,c.assignment_version,c.employer_id,c.reviewer_assignment);
exception when no_data_found or too_many_rows then return false;
end$$;
revoke all on function private.attendance_comparison_current(private.attendance_v2_workflow_cases)
 from public,anon,authenticated,service_role,mcp_import;

-- Keep the existing protected review receipts, not a second path to submit
-- or approve in the attendance or MCP UI. For an ordinary office only a
-- signed comparison assignment may be admitted by the trusted source.
create function private.attendance_comparison_review(c private.attendance_v2_workflow_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
 if c.office_version is null then return private.attendance_v2_workflow_current(c); end if;
 return auth.uid()=c.reviewer and auth.role()='authenticated' and not (auth.jwt() ? 'client_id')
   and private.is_session_active_at_write()
   and exists(select from public.profiles where id=c.reviewer and last_organization_id=c.organization_id)
   and exists(select from private.attendance_v2_workflow_events where ticket=c.ticket
     and actor_id=c.actor_id and action='submit' and recorded_at<=clock_timestamp())
   and private.attendance_comparison_current(c);
end$$;
revoke all on function private.attendance_comparison_review(private.attendance_v2_workflow_cases)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_approve_leave_effect()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases; a private.attendance_v2_leave_applications;
begin
 select * into strict c from private.attendance_v2_workflow_cases where ticket=new.ticket;
 if c.purpose<>'leave_effect' then return new; end if;
 if c.reviewer<>new.actor_id or c.reviewer is distinct from auth.uid()
   or private.attendance_comparison_review(c) is not true then raise check_violation; end if;
 -- Cancellation and #455 follow-up already key off this private origin.
 -- No comparison, extra disclosure, or permission is issued for a real request.
 insert into private.attendance_v2_comparison_intakes(decision_id,organization_id,actor_id,employer_id,worker_id,
  assignment_version,mode_version,grant_version,purpose,source_version,effective_day,expires_at,approval_basis,office_version)
 values(c.ticket,c.organization_id,c.actor_id,c.employer_id,c.worker_id,c.assignment_version,c.mode_version,
  c.grant_version,c.purpose,c.source_version,c.effective_day,c.expires_at,new.event_id,c.office_version);
 select * into a from private.attendance_v2_leave_applications where ticket=c.ticket;
 if found then
   -- Serialize consumption of the same opening lot even on different dates.
   perform 1 from private.attendance_v2_leave_entitlements where entitlement_id=a.entitlement_id for update;
   perform private.attendance_v2_dependency_lock(c.organization_id);
   if private.attendance_v2_leave_applicable(c,a,true) is not true or exists(
      select from private.attendance_v2_workflow_cases x
      join private.attendance_v2_workflow_applied y using(ticket)
      where (x.employer_id,x.worker_id,x.effective_day,x.purpose)=(c.employer_id,c.worker_id,c.effective_day,c.purpose)
       and x.ticket<>c.ticket and not exists(select from private.attendance_v2_comparison_cancellations z where z.source_version=x.source_version))
     then raise check_violation using constraint='attendance_v2_leave_approval_held'; end if;
   insert into private.attendance_v2_leave_movements(ticket,reversed,basis,balance_minutes,schedule_seconds,payroll_seconds)
    values(c.ticket,false,new.event_id,-a.charge_minutes,a.scheduled_seconds,a.paid_seconds);
 else
   insert into private.attendance_v2_leave_effect_sources
    select * from private.attendance_v2_leave_effect_requests where source_version=c.source_version;
   if not found then raise check_violation; end if;
 end if;
 insert into private.attendance_v2_workflow_applied values(c.ticket,new.event_id);
 return new;
end $$;
create or replace function private.attendance_v2_approve_work_limit()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype;
begin
 select * into strict c from private.attendance_v2_workflow_cases where ticket=new.ticket;
 if c.purpose<>'work_limit' then return new;end if;
 if c.reviewer<>new.actor_id or c.reviewer is distinct from auth.uid()
  or private.attendance_comparison_review(c) is not true then raise exception 'invalid review';end if;
 insert into private.attendance_v2_comparison_intakes(decision_id,organization_id,actor_id,employer_id,worker_id,
  assignment_version,mode_version,grant_version,purpose,source_version,effective_day,expires_at,approval_basis,office_version)
 values(c.ticket,c.organization_id,c.actor_id,c.employer_id,c.worker_id,c.assignment_version,c.mode_version,
  c.grant_version,c.purpose,c.source_version,c.effective_day,c.expires_at,new.event_id,c.office_version);
 insert into private.attendance_v2_work_limit_sources
  select * from private.attendance_v2_work_limit_requests where source_version=c.source_version;
 if not found then raise exception 'missing request';end if;
 insert into private.attendance_v2_workflow_applied values(c.ticket,new.event_id);
 return new;
end$$;
create or replace function private.attendance_v2_release_projection(p_version uuid,p_purpose text,p_measures bigint[])
returns void language plpgsql security invoker set search_path='' as $$
declare i private.attendance_v2_comparison_intakes%rowtype; person record; staff uuid; c private.attendance_v2_workflow_cases;
begin
 select * into strict i from private.attendance_v2_comparison_intakes where source_version=p_version and purpose=p_purpose for update;
 if exists(select from private.attendance_v2_comparison_cancellations where source_version=p_version)
  or i.expires_at<=clock_timestamp() then raise exception 'inactive comparison';end if;
 if i.office_version is not null then
   select w.* into strict c from private.attendance_v2_workflow_cases w
     join private.attendance_v2_workflow_events e on e.ticket=w.ticket
    where (w.ticket,w.source_version,w.purpose,w.organization_id,w.actor_id,w.grant_version,w.office_version)
       =(i.decision_id,i.source_version,i.purpose,i.organization_id,i.actor_id,i.grant_version,i.office_version)
      and (e.action,e.actor_id,e.event_id)=('approve',w.reviewer,i.approval_basis)
      and (w.employer_id,w.worker_id,w.assignment_version,w.effective_day,w.expires_at)
         =(i.employer_id,i.worker_id,i.assignment_version,i.effective_day,i.expires_at)
    for share of w;
   if private.attendance_comparison_review(c) is not true then raise check_violation; end if;
 else
   select g.staff_id into strict staff from private.attendance_v2_self_read_grants g
    join private.attendance_v2_office_controls office using(organization_id)
    where (g.organization_id,g.actor_id,g.grant_version,office.state_version,office.mode)=
     (i.organization_id,i.actor_id,i.grant_version,i.mode_version,'formal') for share of g,office;
   select * into strict person from private.attendance_v2_actual_source_person_day(
      i.organization_id,staff,i.actor_id,i.effective_day,clock_timestamp());
   if (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint)
     is distinct from (i.employer_id,i.worker_id,i.assignment_version) then raise exception 'invalid assignment';end if;
 end if;
 insert into private.attendance_v2_published_comparisons(decision_id,organization_id,actor_id,employer_id,worker_id,
 assignment_version,mode_version,grant_version,purpose,source_version,effective_day,measures,expires_at,office_version)
 values(i.decision_id,i.organization_id,i.actor_id,i.employer_id,i.worker_id,i.assignment_version,i.mode_version,
 i.grant_version,i.purpose,i.source_version,i.effective_day,p_measures,i.expires_at,i.office_version);
end$$;
create or replace function private.attendance_v2_leave_plan(c private.attendance_v2_workflow_cases,p_asof date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_leave_rules%rowtype; l private.attendance_v2_leave_lots%rowtype;
 s private.attendance_v2_leave_effect_sources%rowtype; x text; b bigint; sched bigint; paid bigint;
 required_left integer; expired boolean; current_balance bigint; adopted boolean:=false; v bigint;
begin
 select * into r from private.attendance_v2_leave_rules where ticket=c.ticket;
 if not found or r.recorded_at>clock_timestamp() or p_asof is null or not isfinite(p_asof) then return null;end if;
 select * into l from private.attendance_v2_leave_lots where ticket=c.ticket;
 select * into s from private.attendance_v2_leave_effect_sources where source_version=c.source_version;
 if not found or l.grant_revision<>s.grant_revision or l.valid_from>p_asof or c.effective_day>p_asof or
    c.purpose<>'leave_effect' or r.full_day is not true or s.worked<>0 or
    not exists(select from private.attendance_v2_published_comparisons q where
      (q.decision_id,q.actor_id,q.organization_id,q.employer_id,q.worker_id,q.mode_version,q.grant_version,q.purpose,q.office_version)
       is not distinct from (c.ticket,c.actor_id,c.organization_id,c.employer_id,c.worker_id,c.mode_version,c.grant_version,c.purpose,c.office_version)
      and q.recorded_at<=clock_timestamp() and q.expires_at>clock_timestamp()
      and not exists(select from private.attendance_v2_comparison_withdrawals w where w.decision_id=q.decision_id))
   or exists(select from private.attendance_v2_comparison_cancellations where source_version=s.source_version)
   or exists(select from private.attendance_v2_workflow_revocations where ticket=c.ticket)
 then return null;end if;
 select label into x from private.attendance_v2_custom_leave_types where
   (employer_id,leave_type_id,policy_version)=(c.employer_id,r.leave_type_id,r.policy_version);
 if l.leave_kind='custom' and x is null then return null;end if;
 select sum(delta) filter(where destination='balance'),sum(delta) filter(where destination='schedule'),
   sum(delta) filter(where destination='payroll') into b,sched,paid
 from private.attendance_v2_leave_postings where source_version=s.source_version;
 if (b,sched,paid) is distinct from (-2::bigint,s.scheduled::bigint,s.paid::bigint) then return null;end if;
 if r.native_sources then
  select a.schedule_version into v from private.attendance_v2_leave_adoptions a
   where (a.source_version,a.selection_id)=(s.source_version,s.payroll_revision);
  if v is null or v is distinct from private.attendance_v2_leave_native_version(c,s) then return null;end if;
  adopted:=true;
 end if;
 expired:=p_asof>=l.expires;
 current_balance:=case when expired then 0 else s.prior_half_days+b end;
 if l.obligation_due is not null and r.required_half_days is not null then
   required_left:=greatest(0,r.required_half_days-r.credited_half_days-case when c.effective_day<=l.obligation_due then 2 else 0 end);
 end if;
 return jsonb_build_object('label',case when l.leave_kind='custom' then x else '年次有給休暇' end,
   'remainingHalfDays',current_balance,'requestedHalfDays',r.requested_half_days,
   'feasible',not expired and current_balance>=r.requested_half_days and
      (r.requested_half_days%2=0 or r.half_day is true),
   'expired',expired,'requiredLeft',required_left,'due',l.obligation_due,
   'pastDue',case when required_left is not null then required_left>0 and p_asof>l.obligation_due end,
   'fullDay',r.full_day,'halfDay',r.half_day,'hourly',r.hourly,'native',adopted,
   'scheduledSeconds',sched,'paidSeconds',paid,'workedSeconds',s.worked);
end $$;

create function private.attendance_comparison_disclosure(p private.attendance_v2_mcp_permits)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases; r private.attendance_v2_published_comparisons; result jsonb;
begin
 select * into strict c from private.attendance_v2_workflow_cases
  where (ticket,organization_id,actor_id,office_version,grant_version)=
    (p.resource_id,p.organization_id,p.actor_id,p.office_version,p.grant_version)
   and purpose=case p.purpose when 'leave-plan' then 'leave_effect' when 'shift-alternative' then 'work_limit' end
  for share;
 select q.* into strict r from private.attendance_v2_published_comparisons q
 join private.attendance_v2_comparison_intakes i using(decision_id,source_version)
 join private.attendance_v2_workflow_applied a on (a.ticket,a.approval)=(i.decision_id,i.approval_basis)
 join private.attendance_v2_workflow_events e on (e.ticket,e.event_id)=(a.ticket,a.approval)
 where (q.decision_id,q.organization_id,q.actor_id,q.office_version,q.grant_version,q.purpose,
        q.worker_id,q.employer_id,q.assignment_version,q.effective_day,q.source_version)
    =(c.ticket,c.organization_id,c.actor_id,c.office_version,c.grant_version,c.purpose,
      c.worker_id,c.employer_id,c.assignment_version,c.effective_day,c.source_version)
   and (e.action,e.actor_id)=('approve',c.reviewer) and e.recorded_at<=p.recorded_at
   and q.recorded_at<=p.recorded_at and q.expires_at>clock_timestamp()
   and i.office_version=q.office_version and q.expires_at=i.expires_at
 for share of q,i;
 if private.attendance_comparison_current(c) is not true
   or exists(select from private.attendance_v2_comparison_withdrawals where decision_id=c.ticket)
   or exists(select from private.attendance_v2_comparison_cancellations where source_version=c.source_version)
   or exists(select from private.attendance_v2_workflow_events where ticket=c.ticket and action in ('cancel','reject'))
   then return null;end if;
 if c.purpose='leave_effect' and cardinality(r.measures)=4 then
   result:=private.attendance_v2_leave_plan(c,(clock_timestamp() at time zone 'Asia/Tokyo')::date);
   if result is null then return null;end if;
   result:=jsonb_build_object('remainingHalfDays',result->'remainingHalfDays',
    'requestedHalfDays',result->'requestedHalfDays','feasible',result->'feasible');
 elsif c.purpose='work_limit' and cardinality(r.measures)=5 and
   private.attendance_v2_limit_forecast(c,'{}'::int8multirange) is not null then
   select jsonb_build_object('candidateIndex',a.idx,'proposalOnly',true) into result
    from private.attendance_v2_shift_alternatives a
    where a.ticket=c.ticket and a.expires_at>clock_timestamp() and a.within_limits
     and a.qualification_needed<@a.qualification_held and a.required_coverage<@a.confirmed_coverage
     and a.required_period<@a.availability order by a.idx limit 1;
 end if;
 if least(c.expires_at,r.expires_at)<=clock_timestamp() then return null; end if;
 return result;
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_comparison_disclosure(private.attendance_v2_mcp_permits)
 from public,anon,authenticated,service_role,mcp_import;

-- Only a reviewed, non-personal workplace item. Keep the direct read
-- mandate, independent document, signer confirmation and exact setting
-- view grant. Personal wage contracts are never an implicit substitute.
alter table private.attendance_v2_setting_heads
 add column office_version bigint references private.attendance_office_settings(version),
 alter column mode_version drop not null,
 add constraint setting_disclosure_origin check (
   (office_version is null and mode_version is not null) or
   (office_version is not null and mode_version is null and axis='workplace'
     and item_key='base-hourly-yen' and target_id=organization_id));
alter table private.attendance_v2_office_grant_cases
 add column office_version bigint references private.attendance_office_settings(version),
 add column issuer_identity jsonb,
 alter column mode_version drop not null,
 alter column issuer_version drop not null,
 add constraint rate_grant_origin check (
   (office_version is null and mode_version is not null and issuer_version is not null and issuer_identity is null) or
   (office_version is not null and mode_version is null and issuer_version is null and issuer_identity is not null
     and permission='read-office-settings' and office_id=organization_id));
create function private.attendance_v2_rate_preview(d private.attendance_v2_rate_documents,p_mode bigint,p_office bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare current_yen bigint; proposal integer; observed bigint;
begin
 select h.head_version,e.value_integer into strict observed,current_yen
 from private.attendance_v2_setting_heads h
 join private.attendance_v2_setting_versions v using(organization_id,axis,target_id,item_key,version)
 join private.attendance_v2_setting_entries e using(organization_id,axis,target_id,item_key,version)
 where (h.organization_id,h.axis,h.target_id,h.item_key,h.mode_version,h.office_version) is not distinct from
       (d.organization_id,'workplace',d.office_id,'base-hourly-yen',p_mode,p_office)
   and (v.covered_from,v.covered_until,v.value_kind,v.allowed_layers,v.expected_candidates,v.expected_priorities,v.sealed)
       =(d.effective_on,d.effective_until,'integer',array['workplace'],1,0,true)
   and (e.layer,e.effective_from,e.effective_until,e.behavior)=('workplace',d.effective_on,d.effective_until,'set')
   and e.value_integer between 1 and 1000000 for share of h;
 if d.expires_at<=clock_timestamp() or d.recorded_at>clock_timestamp()
   or exists(select from private.attendance_v2_rate_withdrawals where resource_id=d.resource_id)
   or exists(select from private.attendance_v2_rate_applications where resource_id=d.resource_id)
   or exists(select from private.attendance_v2_rate_documents where
     (organization_id,office_id,document_id,clause)=(d.organization_id,d.office_id,d.document_id,d.clause)
     and sequence_no>d.sequence_no) then return null;end if;
 proposal:=private.attendance_v2_rate_yen(d.reviewed_text);
 return jsonb_build_object('status',case when proposal is null then 'clarify'
   when observed<>d.expected_head then 'reconfirm' else 'preview' end,
   'clause',d.clause,'documentRevision',d.revision,'settingsVersion',observed,
   'effectiveOn',d.effective_on,'currentYen',current_yen,'proposedYen',proposal,
   'trialYen',proposal*d.sample_hours);
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_rate_preview(private.attendance_v2_rate_documents,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_rate_preview(d private.attendance_v2_rate_documents,p_mode bigint)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.attendance_v2_rate_preview(d,p_mode,null)
$$;

create function private.attendance_rate_disclosure(p private.attendance_v2_mcp_permits)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_rate_documents; c private.attendance_v2_office_grant_cases;
 today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date; result jsonb;
begin
 select * into strict d from private.attendance_v2_rate_documents
  where (organization_id,office_id,resource_id)=(p.organization_id,p.organization_id,p.resource_id)
    and recorded_at<=p.recorded_at for share;
 select x.* into strict c from private.attendance_v2_office_grant_cases x
 join private.attendance_v2_office_grant_sources s using(case_id,organization_id)
 join private.attendance_v2_office_grant_confirmations k on
    (k.case_id,k.source_id,k.source_version)=(x.case_id,s.source_id,s.version)
 join private.attendance_v2_setting_view_grants g on
    (g.organization_id,g.actor_id,g.axis,g.target_id,g.item_key,g.grant_version)
    =(x.organization_id,x.target_actor_id,'workplace',x.office_id,'base-hourly-yen',x.binding_version)
 where (x.organization_id,x.office_id,x.office_version,x.target_actor_id,x.target_record_id)
     =(p.organization_id,d.office_id,p.office_version,p.actor_id,d.resource_id)
   and (g.membership_id,g.grant_version)=(p.membership_id,p.grant_version) and g.revoked_at is null
   and (x.action,x.permission)=('issue','read-office-settings')
   and s.reviewer_person_id=x.reviewer_person_id
   and (k.reviewer_actor_id,k.reviewer_person_id)=(x.reviewer_actor_id,x.reviewer_person_id)
   and k.confirmed_at between greatest(x.recorded_at,s.admitted_at) and p.recorded_at
   and k.confirmed_at<least(x.expires_at,s.expires_at)
   and s.expires_at>clock_timestamp()
   and x.scope_from<=d.effective_on and x.scope_until>=d.effective_until
   and x.valid_from<=today and x.valid_until>today
   and not exists(select from private.attendance_v2_office_grant_source_withdrawals w where w.source_id=s.source_id)
   and not exists(select from private.attendance_v2_office_grant_cases v
     where v.organization_id=x.organization_id and v.office_version=x.office_version
       and v.replaces_version=x.binding_version and v.action='revoke-grant')
 for share of x,s,g;
 if (c.target_identity,c.reviewer_identity,c.issuer_identity) is distinct from (
    private.attendance_disclosure_identity(c.organization_id,c.target_actor_id,c.target_staff_id,today,p.office_version),
    private.attendance_disclosure_identity(c.organization_id,c.reviewer_actor_id,c.reviewer_staff_id,today,p.office_version),
    private.attendance_disclosure_identity(c.organization_id,c.issuer_actor_id,
      (c.issuer_identity->>'staffId')::uuid,today,p.office_version))
   or (c.target_identity->>'personId',c.reviewer_identity->>'personId',c.issuer_identity->>'personId',
       c.issuer_identity->>'role',c.issuer_identity->>'employment') is distinct from
      (c.target_person_id::text,c.reviewer_person_id::text,c.issuer_person_id::text,'owner',c.issuer_assignment_version::text)
   or (c.target_identity->>'employerId')::uuid is distinct from c.employer_id
   or (c.reviewer_identity->>'employerId')::uuid is distinct from c.employer_id
   or (c.issuer_identity->>'employerId')::uuid is distinct from c.employer_id
   then return null; end if;
 result:=private.attendance_v2_rate_preview(d,null,p.office_version);
 if d.expires_at<=clock_timestamp()
  or exists(select from private.attendance_v2_office_grant_sources s where s.case_id=c.case_id
    and (s.expires_at<=clock_timestamp() or exists(select from private.attendance_v2_office_grant_source_withdrawals w
      where w.source_id=s.source_id))) then return null;end if;
 return result;
exception when no_data_found or too_many_rows or invalid_text_representation then return null;
end$$;
revoke all on function private.attendance_rate_disclosure(private.attendance_v2_mcp_permits)
 from public,anon,authenticated,service_role,mcp_import;

-- One fixed release, one holder and a separately reviewed decision per
-- channel. A single-office employer is the explicitly confirmed office,
-- not a synthetic entry in the historical employer register.
alter table private.attendance_v2_total_releases
 add column office_version bigint references private.attendance_office_settings(version),
 alter column mode_version drop not null, alter column employer_id drop not null,
 add constraint total_release_origin check (
  (mode_version is not null and office_version is null and employer_id is not null) or
  (mode_version is null and office_version is not null and office_id=organization_id));
alter table private.attendance_v2_total_authorities
 add column holder_identity jsonb, add column issuer_identity jsonb, add column issuer_id uuid references auth.users,
 alter column issuer_version drop not null,
 add constraint total_authority_origin check (
  (issuer_version is not null and holder_identity is null and issuer_identity is null and issuer_id is null) or
  (issuer_version is null and holder_identity is not null and issuer_identity is not null and issuer_id is not null
   and issuer_id<>holder_id));
alter table private.attendance_v2_aggregate_attempts
 add column local_office uuid references public.organizations, alter column employer_id drop not null,
 add constraint aggregate_origin check (
  (employer_id is not null and local_office is null) or
  (employer_id is null and local_office is not null and local_office=organization_id));
create index attendance_local_aggregate_history on private.attendance_v2_aggregate_attempts(local_office)
 where allowed and local_office is not null;

-- Keep the original signed reader intact. It still checks the issuer and
-- assignment sources under the original permission and control versions.
alter function private.attendance_v2_total_authority(private.attendance_v2_total_releases,uuid,text,bigint)
 rename to attendance_signed_total_authority;
create function private.attendance_v2_total_authority(
 r private.attendance_v2_total_releases,p_actor uuid,p_channel text,p_version bigint)
returns private.attendance_v2_total_authorities language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_total_authorities; holder jsonb; issuer jsonb;
 today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
begin
 if private.attendance_enabled(r.organization_id) is not true
   or private.attendance_active_member(r.organization_id,p_actor) is not true then return null;end if;
 if r.office_version is null then return private.attendance_signed_total_authority(r,p_actor,p_channel,p_version);end if;
 select * into strict a from private.attendance_v2_total_authorities g
  where (holder_id,release_id,channel)=(p_actor,r.release_id,p_channel)
   and g.created_at<=clock_timestamp() and g.expires_at>clock_timestamp()
   and not exists(select from private.attendance_v2_total_stops where grant_version=g.grant_version)
  for share of g;
 if a.issuer_id is null or (p_version is not null and p_version<>a.grant_version)
   or a.created_at<r.created_at or exists(select from private.attendance_v2_total_stops where grant_version=a.grant_version)
   or not exists(select from private.attendance_office_settings where version=r.office_version
       and organization_id=r.organization_id and recorded_at<=r.created_at)
    then return null; end if;
 holder:=private.attendance_disclosure_identity(r.organization_id,a.holder_id,a.staff_id,today,r.office_version);
 issuer:=private.attendance_disclosure_identity(r.organization_id,a.issuer_id,
   (a.issuer_identity->>'staffId')::uuid,today,r.office_version);
 if (holder,issuer) is distinct from (a.holder_identity,a.issuer_identity)
    or (holder->>'role',holder->>'membership',holder->>'binding',holder->>'access',issuer->>'role') is distinct from
       (a.role_name,a.membership_id::text,a.account_version::text,a.authority_version::text,'owner')
    or holder->>'personId'=issuer->>'personId'
    or (holder->>'employerId')::uuid is distinct from coalesce(r.employer_id,r.organization_id)
    or (issuer->>'employerId')::uuid is distinct from coalesce(r.employer_id,r.organization_id)
    or least(a.expires_at,r.expires_at)<=clock_timestamp()
    or exists(select from private.attendance_staff_settings e join public.staffs s on s.id=e.staff_id
       where e.version=any(r.bindings) and (s.user_id=a.holder_id or e.staff_id=a.staff_id
        or e.recipient_id=a.holder_id
        or (r.employer_id is not null and exists(select from private.attendance_v2_identity_staff person
           where person.employer_id=r.employer_id and person.person_id=(holder->>'personId')::uuid
            and person.staff_id=(private.attendance_staff_scope(r.organization_id,e.staff_id,
               greatest(e.starts_on,r.period_start))->>'workerId')::uuid))))
   then return null; end if;
 return a;
exception when no_data_found or too_many_rows or invalid_text_representation then return null;
end$$;
revoke all on function private.attendance_v2_total_authority(private.attendance_v2_total_releases,uuid,text,bigint),
 private.attendance_signed_total_authority(private.attendance_v2_total_releases,uuid,text,bigint)
 from public,anon,authenticated,service_role,mcp_import;

-- Revalidate each of the actual closed periods and its full group scope.
-- No active head, a changed member, stale work or a later correction holds
-- the complete metric. Neither a subset nor a member count is returned.
alter function private.attendance_v2_total_snapshot(private.attendance_v2_total_releases)
 rename to attendance_signed_total_snapshot;
create function private.attendance_v2_total_snapshot(
 r private.attendance_v2_total_releases,out people uuid[],out worked bigint)
returns record language plpgsql volatile security invoker set search_path='' as $$
declare month_end date:=(r.period_start+interval '1 month')::date;
 b record; subject jsonb; basis jsonb; who uuid; account uuid; lo date; hi date;
begin
 if r.office_version is null then
   select x.people,x.worked into people,worked from private.attendance_signed_total_snapshot(r) x;
   return;
 end if;
 if private.attendance_enabled(r.organization_id) is not true or r.office_version is distinct from
     (select version from private.attendance_office_settings where organization_id=r.organization_id order by version desc limit 1)
   then return;end if;
 people:='{}';worked:=0;
 for b in select w.*,u.result from unnest(r.bindings,r.results) u(binding,result)
  join private.attendance_staff_settings w on w.version=u.binding
  where (w.organization_id,w.group_id)=(r.organization_id,r.group_id)
    and not w.excluded and w.recorded_at<=r.created_at order by w.staff_id
 loop
   perform private.attendance_lock_period(r.organization_id,b.staff_id);
   lo:=greatest(b.starts_on,r.period_start);hi:=least(b.ends_before,month_end);
   if lo>=hi or not exists(select from private.attendance_employments(r.organization_id,b.staff_id) e
       where e.version=b.version) then raise no_data_found;end if;
   subject:=private.attendance_staff_scope(r.organization_id,b.staff_id,lo);
   if (subject->>'eligible')::boolean is not true or (subject->>'groupId')::uuid is distinct from r.group_id
    or (subject->>'employerId')::uuid is distinct from coalesce(r.employer_id,r.organization_id)
    or subject is distinct from private.attendance_staff_scope(r.organization_id,b.staff_id,hi-1)
    or (subject->>'until')::date<hi
    then raise no_data_found;end if;
   if r.employer_id is null then
     account:=private.attendance_payee(r.organization_id,b.staff_id,lo,hi);
     if account is null or subject->>'assignmentVersion' is not null
        or exists(select from private.attendance_account_bindings
          where (organization_id,staff_id)=(r.organization_id,b.staff_id) and recorded_at>r.created_at)
        then raise no_data_found;end if;
     who:=account;
   else
     select person_id into strict who from private.attendance_v2_identity_staff where
      (employer_id,staff_id)=(r.employer_id,(subject->>'workerId')::uuid);
     -- A release for a single office must not reveal time from another.
     if exists(select from private.attendance_v2_identity_live_revisions(
         r.employer_id,(subject->>'workerId')::uuid,clock_timestamp())
        where kind='assignment' and organization_id<>r.organization_id
         and daterange(effective_from,effective_until,'[)') && daterange(lo,hi,'[)'))
        then raise no_data_found;end if;
   end if;
   basis:=private.attendance_period_basis(r.organization_id,b.staff_id,lo,hi);
   if (basis->>'status',basis->>'resultVersion') is distinct from ('ready',b.result::text)
    or not exists(select from private.attendance_period_closes where result_version=b.result and sealed_at<=r.created_at)
    then raise no_data_found;end if;
   people:=array_append(people,who);
   worked:=worked+(basis->>'workedSeconds')::bigint;
 end loop;
 if worked is null or worked>9007199254740991 or cardinality(people)<>cardinality(r.bindings)
    then raise no_data_found;end if;
exception when no_data_found or too_many_rows or numeric_value_out_of_range then
 people:=null;worked:=null;
end$$;
revoke all on function private.attendance_v2_total_snapshot(private.attendance_v2_total_releases),
 private.attendance_signed_total_snapshot(private.attendance_v2_total_releases)
 from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_reserve_total(
 r private.attendance_v2_total_releases,p_channel text,p_people uuid[])
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare canonical uuid[]; permitted boolean; attempt uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('attendance-aggregate:'||r.organization_id::text,0));
 if r.office_version is null then
   if exists(select from private.attendance_v2_aggregate_attempts a where a.allowed and a.local_office=r.organization_id)
     then return false;end if;
   return private.attendance_v2_reserve_aggregate(r.employer_id,r.organization_id,p_channel,r.release_id,
      r.version,p_people,r.minimum_people);
 end if;
 select array_agg(distinct u order by u) into canonical from unnest(p_people) u where u is not null;
 permitted:=coalesce(cardinality(canonical)=cardinality(p_people) and cardinality(canonical)>=r.minimum_people
  and not exists(select from private.attendance_v2_aggregate_attempts a
    where a.allowed and (a.employer_id=r.employer_id or a.organization_id=r.organization_id) and
     case when a.release_id=r.release_id then a.people<>canonical or a.result_version<>r.version
       -- Do not reset the difference guard by changing identity systems,
       -- releasing a second dataset or assigning a new user to the roster.
       else a.employer_id is distinct from r.employer_id or a.people && canonical
        or exists(select from private.attendance_v2_total_releases prior
           join private.attendance_staff_settings old_binding on old_binding.version=any(prior.bindings)
           join private.attendance_staff_settings new_binding using(staff_id)
           where prior.release_id=a.release_id and prior.office_version is not null and new_binding.version=any(r.bindings))
     end),false);
 insert into private.attendance_v2_aggregate_attempts
  (employer_id,local_office,organization_id,actor_id,channel,release_id,result_version,allowed,people)
 values(r.employer_id,case when r.employer_id is null then r.organization_id end,r.organization_id,auth.uid(),p_channel,
   r.release_id,r.version,permitted,case when permitted then canonical else '{}'::uuid[] end)
 returning attempt_id into attempt;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(r.organization_id,auth.uid(),'attendance_v2.aggregate.reserve','attendance_v2_aggregate',attempt::text,
   case when permitted then 'success' else 'failure' end);
 return permitted;
end$$;
revoke all on function private.attendance_reserve_total(private.attendance_v2_total_releases,text,uuid[])
 from public,anon,authenticated,service_role,mcp_import;
create or replace function private.attendance_v2_publish_total(
 p_org uuid,p_release uuid,p_channel text,p_mode bigint,p_grant bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_total_releases%rowtype;
 g private.attendance_v2_total_authorities%rowtype; actor uuid:=auth.uid(); snap record;
 artifact private.attendance_v2_total_artifacts%rowtype; producer uuid;
begin
 if actor is null or current_setting('transaction_isolation')<>'read committed' or p_channel is null
   or p_channel not in ('web','api','mcp','cache','export') then return null;end if;
 if p_channel='mcp' then
   if auth.role() is distinct from 'mcp_import' or p_grant is null
     or private.is_mcp_oauth_active() is not true then return null;end if;
 elsif auth.role() is distinct from 'authenticated' or auth.jwt() ? 'client_id'
   or private.attendance_v2_privilege_lock_session() is not true
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 select * into strict r from private.attendance_v2_total_releases
   where (release_id,organization_id)=(p_release,p_org) and (p_mode is null or mode_version=p_mode)
    and (p_channel<>'mcp' or (p_mode is null)=(office_version is not null));
 if private.attendance_enabled(p_org) is not true then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=r.employer_id for update;
 g:=private.attendance_v2_total_authority(r,actor,p_channel,p_grant);
 if g.grant_version is null then return null;end if;
 select * into snap from private.attendance_v2_total_snapshot(r);
 if snap.worked is null then return null;end if;
 if p_channel in ('cache','export') then
   select * into strict artifact from private.attendance_v2_total_artifacts
     where release_id=r.release_id and kind=p_channel and total_seconds=snap.worked;
   select holder_id into strict producer from private.attendance_v2_total_authorities
     where grant_version=artifact.producer_version;
   if (private.attendance_v2_total_authority(r,producer,'job',artifact.producer_version)).grant_version is null then return null;end if;
 end if;
 if private.attendance_reserve_total(r,p_channel,snap.people)
    is not true then return null;end if;
 if (private.attendance_v2_total_authority(r,actor,p_channel,g.grant_version)).grant_version is null
   or (p_channel in ('cache','export') and (private.attendance_v2_total_authority(r,producer,'job',artifact.producer_version)).grant_version is null)
   or (case when p_channel='mcp' then private.is_mcp_oauth_active()
     else private.attendance_v2_privilege_session_at(clock_timestamp()) end) is not true
   then raise no_data_found;end if;
 return jsonb_build_object('totalSeconds',coalesce(artifact.total_seconds,snap.worked));
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_publish_total(uuid,uuid,text,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;

-- Only the already-authorized MCP reader can request a result. The consent
-- screen receives eligibility, never the source values or an aggregate
-- attempt. Publication is checked again for each actual disclosure.
create function private.attendance_disclosure(p private.attendance_v2_mcp_permits,p_release boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_total_releases; a private.attendance_v2_total_authorities; result jsonb;
begin
 if p.office_version is null or p.mode_version is not null or p.actor_id is distinct from auth.uid()
  or p_release is null or (p_release and (auth.role() is distinct from 'mcp_import' or private.is_mcp_oauth_active() is not true))
  then return null;end if;
 case p.purpose
  when 'aggregate' then
   select * into strict r from private.attendance_v2_total_releases where
      (organization_id,release_id,office_version)=(p.organization_id,p.resource_id,p.office_version);
   a:=private.attendance_v2_total_authority(r,p.actor_id,'mcp',p.grant_version);
   if a.grant_version is null or a.created_at>p.recorded_at then return null;end if;
   if not p_release then return '{}'::jsonb;end if;
   result:=private.attendance_v2_publish_total(p.organization_id,p.resource_id,'mcp',null,p.grant_version);
  when 'rate-proposal' then result:=private.attendance_rate_disclosure(p);
  when 'leave-plan','shift-alternative' then result:=private.attendance_comparison_disclosure(p);
  else return null;
 end case;
 if result is not null then return case when p_release then result else '{}'::jsonb end; end if;
 return null;
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_disclosure(private.attendance_v2_mcp_permits,boolean)
 from public,anon,authenticated,service_role,mcp_import;
